import { sha256Hex } from './cryptoBox.js';

// Append-only, hash-chained audit log. Each entry stores the hash of the
// previous entry, so any edit or deletion in the middle is detectable.
// "Tamper-evident", not "immutable": the store is still a file on disk.

const GENESIS = '0'.repeat(64);

export class AuditLog {
  constructor(store) {
    this.store = store;
  }

  async last() {
    const entries = await this.store.all('audit');
    return entries.length ? entries[entries.length - 1] : null;
  }

  async append(userId, type, details = {}) {
    return this.store.mutate(tx => new AuditLog(tx)._append(userId, type, details));
  }

  async _append(userId, type, details = {}) {
    const prev = await this.last();
    const seq = prev ? prev.seq + 1 : 1;
    const prevHash = prev ? prev.hash : GENESIS;
    const body = {
      seq,
      userId: userId || 'system',
      type,
      details: redact(details),
      at: new Date().toISOString(),
      prevHash
    };
    const unsigned = { id: `audit-${seq}`, ...body };
    const hash = sha256Hex(canonical(unsigned));
    const entry = { ...unsigned, hash };
    await this.store.insert('audit', entry);
    return entry;
  }

  async verify() {
    const entries = await this.store.all('audit');
    let prevHash = GENESIS;
    for (const entry of entries) {
      const { hash, ...unsigned } = entry;
      if (unsigned.prevHash !== prevHash) {
        return { ok: false, brokenAt: entry.seq, reason: 'prev_hash_mismatch' };
      }
      if (sha256Hex(canonical(unsigned)) !== hash) {
        return { ok: false, brokenAt: entry.seq, reason: 'hash_mismatch' };
      }
      prevHash = hash;
    }
    return { ok: true, count: entries.length };
  }
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

// Never write secrets or full message bodies into the audit trail.
function redact(details,depth=0) {
  if(depth>5)return '[depth-limited]';
  if(typeof details==='string')return details.slice(0,500);
  if(details===null||typeof details==='boolean'||typeof details==='number')return details;
  if(Array.isArray(details))return details.slice(0,30).map(v=>redact(v,depth+1));
  if(!details||typeof details!=='object')return null;
  const out={};
  for(const[k,v]of Object.entries(details).slice(0,50)){
    if(/token|secret|password|key$|authorization|cookie|credential|passcode|private.?key|recovery.?code/i.test(k)){out[k]='[redacted]';continue;}
    out[k]=redact(v,depth+1);
  }
  return out;
}
