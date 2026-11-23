// Asynchronous PostgreSQL document store. Mutations serialize through a
// transaction-scoped table lock, including audit append and action claims.
export const SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS documents (
  collection text NOT NULL,
  id text NOT NULL,
  doc jsonb NOT NULL,
  ordinal bigserial NOT NULL,
  PRIMARY KEY (collection, id)
)`;

export class PgStore {
  constructor(query, transaction, inTransaction = false) {
    this.inTransaction = inTransaction;
    this.query = query;
    this.transaction = transaction;
  }
  async ensureSchema() {
    await this.query(SCHEMA_SQL);
    await this.query(`CREATE INDEX IF NOT EXISTS documents_tenant_idx ON documents (collection, (doc->>'userId'))`);
    await this.query('CREATE INDEX IF NOT EXISTS documents_lookup_idx ON documents USING gin (doc jsonb_path_ops)');
  }
  async scanAfter(name,afterOrdinal=0,limit=25) {
    if(!Number.isSafeInteger(afterOrdinal)||afterOrdinal<0||!Number.isSafeInteger(limit)||limit<1||limit>50)throw new Error('Invalid bounded scan');
    const {rows}=await this.query('SELECT doc, ordinal::text AS cursor FROM documents WHERE collection = $1 AND ordinal > $2 ORDER BY ordinal LIMIT $3',[name,afterOrdinal,limit]);
    return rows.map(r=>({doc:r.doc,cursor:Number(r.cursor)}));
  }
  async all(name) {
    const { rows } = await this.query('SELECT doc FROM documents WHERE collection = $1 ORDER BY ordinal', [name]);
    return rows.map(r => r.doc);
  }
  async get(name, id) {
    const { rows } = await this.query('SELECT doc FROM documents WHERE collection = $1 AND id = $2', [name, id]);
    return rows[0]?.doc || null;
  }
  async findBy(name, match) {
    const { rows } = await this.query('SELECT doc FROM documents WHERE collection = $1 AND doc @> $2::jsonb ORDER BY ordinal', [name, JSON.stringify(match)]);
    return rows.map(r => r.doc);
  }
  async find(name, predicate) { return (await this.all(name)).filter(predicate); }
  async findOne(name, predicate) { return (await this.all(name)).find(predicate) || null; }
  async insert(name, doc) {
    if (!doc.id) throw new Error('Document id is required');
    await this.query('INSERT INTO documents (collection, id, doc) VALUES ($1, $2, $3)', [name, doc.id, JSON.stringify(doc)]);
    return doc;
  }
  async mutate(work) {
    if (this.inTransaction) return work(this);
    if (!this.transaction) throw new Error('Transactional database connection required');
    return this.transaction(async query => {
      await query('LOCK TABLE documents IN SHARE ROW EXCLUSIVE MODE');
      return work(new PgStore(query, null, true));
    });
  }
  // Exact replacement is required by offline encrypted-content migration:
  // JSON merge would leave old plaintext fields behind. Transaction only.
  async replace(name,id,doc) {
    if(!this.inTransaction)throw new Error('Transactional replacement required');
    if(doc.id!==id)throw new Error('Document identity mismatch');
    const existing=await this.get(name,id);
    if(!existing)return null;
    await this.query('UPDATE documents SET doc = $3 WHERE collection = $1 AND id = $2',[name,id,JSON.stringify(doc)]);
    return doc;
  }
  async _update(name, id, patch) {
    const existing = await this.get(name, id);
    if (!existing) return null;
    const next = { ...existing, ...(typeof patch === 'function' ? patch(existing) : patch), id };
    await this.query('UPDATE documents SET doc = $3 WHERE collection = $1 AND id = $2', [name, id, JSON.stringify(next)]);
    return next;
  }
  async update(name, id, patch) { return this.mutate(tx => tx._update(name, id, patch)); }
  async upsertBy(name, key, doc) {
    return this.mutate(async tx => {
      const existing = await tx.findOne(name, d => Object.entries(key).every(([k,v]) => d[k] === v));
      return existing ? tx._update(name, existing.id, doc) : tx.insert(name, doc);
    });
  }
  async remove(name, predicate) {
    return this.mutate(async tx => {
      const doomed = (await tx.all(name)).filter(predicate);
      for (const doc of doomed) await tx.query('DELETE FROM documents WHERE collection = $1 AND id = $2', [name, doc.id]);
      return doomed.length;
    });
  }
  async insertOnce(name, key, doc) {
    return this.mutate(async tx => {
      const existing = await tx.findOne(name, d => Object.entries(key).every(([k,v]) => d[k] === v));
      return existing ? [existing, false] : [await tx.insert(name, doc), true];
    });
  }
}

// Install pg when this adapter is wired. Connection strings are secrets and
// must arrive through host environment configuration, never source control.
export async function connectPgStore(databaseUrl) {
  if (!databaseUrl) throw new Error('DATABASE_URL required');
  const parsed = new URL(databaseUrl);
  if (parsed.searchParams.get('sslmode') !== 'verify-full') throw new Error('Database TLS verification required (sslmode=verify-full)');
  const { Pool } = await import('pg');
  const pool = new Pool({ connectionString: databaseUrl, max: 5, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000, statement_timeout: 15000 });
  const query = (sql, params) => pool.query(sql, params);
  const transaction = async work => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work((sql, params) => client.query(sql, params));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally { client.release(); }
  };
  const store = new PgStore(query, transaction);
  await store.ensureSchema();
  store.close = () => pool.end();
  return store;
}
