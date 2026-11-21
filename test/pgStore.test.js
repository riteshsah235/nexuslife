import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { PgStore } from '../src/pgStore.js';

const db = new PGlite();
const query = (sql, params) => db.query(sql, params);
const transaction = work => db.transaction(tx => work((sql, params) => tx.query(sql, params)));
const store = new PgStore(query, transaction);
test.before(() => store.ensureSchema());
test.after(() => db.close());

test('actual Postgres engine preserves JSON payloads and insertion order', async () => {
  await store.insert('users', { id: 'u1', userId: 'owner', nested: { tags: ['one'] } });
  await store.insert('users', { id: 'u2', userId: 'other' });
  assert.deepEqual((await store.get('users', 'u1')).nested, { tags: ['one'] });
  assert.deepEqual((await store.all('users')).map(d => d.id), ['u1', 'u2']);
  assert.equal((await store.find('users', d => d.userId === 'owner')).length, 1);
});
test('transactional update, upsert and deduplication preserve existing ids', async () => {
  const first = await store.insertOnce('events', { externalId: 'mail-1', userId: 'owner' }, { id: 'e1', externalId: 'mail-1', userId: 'owner', n: 1 });
  const duplicate = await store.insertOnce('events', { externalId: 'mail-1', userId: 'owner' }, { id: 'e2', externalId: 'mail-1', userId: 'owner' });
  assert.equal(first[1], true);
  assert.equal(duplicate[1], false);
  assert.equal(duplicate[0].id, 'e1');
  await store.update('events', 'e1', d => ({ n: d.n + 1 }));
  assert.equal((await store.get('events', 'e1')).n, 2);
  await store.upsertBy('events', { externalId: 'mail-1' }, { id: 'replacement', label: 'updated' });
  assert.equal((await store.get('events', 'e1')).label, 'updated');
  assert.equal(await store.get('events', 'replacement'), null);
});
test('SQL values are parameters, not executable text', async () => {
  const odd = "x'; DROP TABLE documents; --";
  await store.insert(odd, { id: odd, value: odd });
  assert.equal((await store.get(odd, odd)).value, odd);
  assert.equal(await store.remove(odd, () => true), 1);
  assert.equal(await store.get(odd, odd), null);
  assert.ok(await store.get('users', 'u1'));
});

test('database data and wrapped user key survive closing and reopening the store', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { CryptoBox } = await import('../src/cryptoBox.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-pg-restart-'));
  const master = 'c'.repeat(64);
  const box = new CryptoBox(master);
  const dek = box.generateDek();
  let db1 = new PGlite(dir);
  let s = new PgStore((sql, params) => db1.query(sql, params));
  await s.ensureSchema();
  await s.insert('secrets', { id: 'one', wrapped: box.wrapDek(dek), encrypted: box.encrypt(dek, 'sample-refresh-token') });
  await db1.close();
  db1 = new PGlite(dir);
  s = new PgStore((sql, params) => db1.query(sql, params));
  const row = await s.get('secrets', 'one');
  const reopenedBox = new CryptoBox(master);
  assert.equal(reopenedBox.decrypt(reopenedBox.unwrapDek(row.wrapped), row.encrypted), 'sample-refresh-token');
  assert.throws(() => new CryptoBox('d'.repeat(64)).unwrapDek(row.wrapped));
  await db1.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
