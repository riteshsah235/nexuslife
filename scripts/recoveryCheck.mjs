// Checks that a restored copy of the data can be read with a given master key.
// Input: rows of the "users" and "connections" collections from a RESTORED SCRATCH database.
// Output: counts and pass/fail only. It never prints keys, tokens or ids.
// Usage (scratch only):  MASTER_KEY=... node scripts/recoveryCheck.mjs rows.json
// rows.json = [{"c":"users","id":"..","d":{..doc..}},{"c":"connections",...}]
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {CryptoBox} from '../src/cryptoBox.js';

export function verifyKeyRecovery(rows, masterKey) {
  if (!/^[0-9a-fA-F]{64}$/.test(String(masterKey || ''))) throw new Error('A 64-hex MASTER_KEY is required');
  const box = new CryptoBox(masterKey), deks = new Map();
  const result = {users: {total: 0, unwrapped: 0}, connections: {total: 0, readable: 0}, unreadable: 0};
  for (const r of rows.filter(r => r.c === 'users')) {
    result.users.total++;
    try { const dek = box.unwrapDek(r.d.wrappedDek); if (dek.length !== 32) throw new Error('length'); deks.set(r.id, dek); result.users.unwrapped++; }
    catch { result.unreadable++; }
  }
  for (const r of rows.filter(r => r.c === 'connections')) {
    result.connections.total++;
    try {
      const dek = deks.get(r.d.userId); if (!dek) throw new Error('no key');
      for (const f of ['encAccessToken', 'encRefreshToken']) if (r.d[f] != null && !box.decrypt(dek, r.d[f]).length) throw new Error('empty');
      result.connections.readable++;
    } catch { result.unreadable++; }
  }
  result.ok = result.users.total > 0 && result.unreadable === 0;
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const r = verifyKeyRecovery(rows, process.env.MASTER_KEY);
  console.log(JSON.stringify(r)); process.exit(r.ok ? 0 : 1);
}
