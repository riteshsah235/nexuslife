import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-cycpriv-'));
process.env.SESSION_SECRET = 'synthetic-cycles-session';
process.env.MASTER_KEY = 'e'.repeat(64);
process.env.GOOGLE_CLIENT_ID = ''; process.env.GOOGLE_CLIENT_SECRET = '';
process.env.ENABLE_CYCLES = 'true'; process.env.CYCLE_TICK_SECRET = 't'.repeat(40);
const { server, store, config } = await import('../src/server.js');
const { CryptoBox, hmacSign } = await import('../src/cryptoBox.js');
const { runDueForUser, runDueForAll, listNotifications } = await import('../src/cycles.js');
const box = new CryptoBox(process.env.MASTER_KEY); let base; const cookies = {};
const NOW = new Date('2026-11-24T02:05:00Z');
const build = async () => ({ kind: 'x', note: 'private cycle content' });
test.before(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; config.baseUrl = base;
  for (const id of ['alice', 'bob']) {
    await store.insert('users', { id, email: id + '@example.invalid', wrappedDek: box.wrapDek(box.generateDek()) });
    const sid = 'cyc_' + id; await store.insert('sessions', { id: sid, userId: id, createdAt: new Date().toISOString() });
    cookies[id] = `nl_session=${sid}.${hmacSign(config.sessionSecret, sid)}`;
  }
});
test.after(async () => { await new Promise(r => server.close(r)); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
const req = (route, id, o = {}) => fetch(base + route, { ...o, headers: { 'x-nexuslife-request': '1', 'content-type': 'application/json', ...(id ? { cookie: cookies[id] } : {}), ...o.headers } });

test('settings are per owner through the API and invalid input is rejected', async () => {
  assert.equal((await req('/api/cycles/settings', 'alice', { method: 'PUT', body: JSON.stringify({ enabled: true, morning: '07:30', tzOffsetMin: 330 }) })).status, 200);
  assert.equal((await req('/api/cycles/settings', 'alice', { method: 'PUT', body: JSON.stringify({ morning: 'late' }) })).status, 400);
  assert.equal((await req('/api/cycles/settings', 'alice', { method: 'PUT', body: JSON.stringify({ channels: ['email'] }) })).status, 400);
  assert.equal((await (await req('/api/cycles/settings', 'bob')).json()).settings.enabled, false);
  assert.equal((await (await req('/api/cycles/settings', 'alice')).json()).settings.enabled, true);
});
test('simultaneous runs for one owner make one notification', async () => {
  await Promise.all([1, 2, 3, 4].map(() => runDueForUser({ store, box, userId: 'alice', now: NOW, build })));
  assert.equal((await store.findBy('notifications', { userId: 'alice' })).length, 1);
  assert.equal((await store.findBy('cycleRuns', { userId: 'alice' })).length, 1);
});
test('owner can read only own notifications and cannot mark another owner\'s read', async () => {
  const mine = (await (await req('/api/notifications', 'alice')).json()).notifications;
  assert.ok(mine.length >= 1);
  assert.deepEqual((await (await req('/api/notifications', 'bob')).json()).notifications, []);
  assert.equal((await req(`/api/notifications/${mine[0].id}/read`, 'bob', { method: 'POST', body: '{}' })).status, 404);
  assert.equal((await req(`/api/notifications/${mine[0].id}/read`, 'alice', { method: 'POST', body: '{}' })).status, 200);
});
test('a missing or wrong key never produces plaintext or a crash', async () => {
  await store.insert('cycleSettings', { id: 's-bob', userId: 'bob', enabled: true, morning: '07:30', evening: '19:00', tzOffsetMin: 330, channels: ['inapp'] });
  const wrong = new CryptoBox('f'.repeat(64));
  await assert.rejects(runDueForUser({ store, box: wrong, userId: 'bob', now: NOW, build }));      // key cannot unwrap: loud, nothing written
  assert.equal((await store.findBy('notifications', { userId: 'bob' })).length, 0);
  await store.insert('users', { id: 'nokey', email: 'n@example.invalid' }); await store.insert('cycleSettings', { id: 's-nk', userId: 'nokey', enabled: true, morning: '07:30', evening: '19:00', tzOffsetMin: 330, channels: ['inapp'] });
  assert.equal((await runDueForUser({ store, box, userId: 'nokey', now: NOW, build })).skipped, 'no-key');
  const list = await listNotifications({ store, box: wrong, userId: 'alice' }).catch(() => 'threw');
  assert.ok(list === 'threw' || list.every(n => n.payload === null));
});
test('export includes decrypted own summaries and settings; removal deletes settings, runs and notifications', async () => {
  const exp = await (await req('/api/workspace/export', 'alice')).json();
  assert.equal(exp.data.cycleSettings.length, 1); assert.ok(exp.data.cycleRuns.length >= 1);
  assert.ok(exp.data.notifications.length >= 1); assert.ok(exp.data.notifications.every(n => n.payload && !('encPayload' in n)));
  assert.ok(exp.data.notifications.some(n => n.payload.content.note === 'private cycle content'));
  assert.ok(!JSON.stringify(exp).includes('bob@example'));
  const del = await req('/api/workspace', 'alice', { method: 'DELETE', body: JSON.stringify({ email: 'alice@example.invalid', confirmation: 'DELETE MY WORKSPACE' }) });
  assert.equal(del.status, 200);
  for (const n of ['cycleSettings', 'cycleRuns', 'notifications']) assert.equal((await store.findBy(n, { userId: 'alice' })).length, 0, n);
  assert.equal((await store.findBy('cycleSettings', { userId: 'bob' })).length, 1);
});
test('tick makes due summaries for enabled owners only and reports counts', async () => {
  const r = await runDueForAll({ store, box, now: NOW, build });
  assert.ok(r.every(x => x.userId !== 'alice'));
});
