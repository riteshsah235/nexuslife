// Production-store path: real PostgreSQL, real concurrent connections (pool of 5).
// Skipped unless CYCLES_PG_URL points at a THROWAWAY database (sslmode=verify-full). Never use production.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { connectPgStore } from '../src/pgStore.js';
import { CryptoBox } from '../src/cryptoBox.js';
import { runDueForUser, runDueForAll, listNotifications } from '../src/cycles.js';

const url = process.env.CYCLES_PG_URL;
test('concurrent claims on PostgreSQL create one run and one notification per owner and day', { skip: !url && 'set CYCLES_PG_URL to a scratch database' }, async () => {
  const store = await connectPgStore(url); await store.ensureSchema();
  const box = new CryptoBox(crypto.randomBytes(32).toString('hex'));
  for (const id of ['pa', 'pb']) {
    await store.insert('users', { id, email: id + '@example.invalid', wrappedDek: box.wrapDek(box.generateDek()) });
    await store.insert('cycleSettings', { id: 's-' + id, userId: id, enabled: true, morning: '07:30', evening: '19:00', tzOffsetMin: 330, channels: ['inapp'] });
  }
  const now = new Date('2026-11-24T02:05:00Z'); let built = 0;
  const build = async () => { built++; await new Promise(r => setTimeout(r, 20)); return { n: 1 }; };
  await Promise.all([
    ...Array.from({ length: 8 }, () => runDueForUser({ store, box, userId: 'pa', now, build })),
    ...Array.from({ length: 4 }, () => runDueForAll({ store, box, now, build }))
  ]);
  for (const id of ['pa', 'pb']) {
    assert.equal((await store.findBy('notifications', { userId: id })).length, 1, id + ' notifications');
    assert.equal((await store.findBy('cycleRuns', { userId: id })).length, 1, id + ' runs');
    assert.equal((await listNotifications({ store, box, userId: id }))[0].payload.content.n, 1);
  }
  console.log('builds started:', built);
});
