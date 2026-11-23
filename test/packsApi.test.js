import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CryptoBox, hmacSign } from '../src/cryptoBox.js';
// Synthetic route tests only. No external provider or real inbox is used.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-api-packs-'));
process.env.SESSION_SECRET = 'synthetic-session-secret-for-pack-tests';
process.env.MASTER_KEY = 'c'.repeat(64);
process.env.GOOGLE_CLIENT_ID = '';
process.env.GOOGLE_CLIENT_SECRET = '';
const { server, store, config } = await import('../src/server.js');
let base;
const cookies = {};
const box = new CryptoBox(process.env.MASTER_KEY);

test.before(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  config.baseUrl = base;
  for (const id of ['alice', 'bob']) {
    const dek = box.generateDek();
    await store.insert('users', { id, email: id + '@example.invalid', wrappedDek: box.wrapDek(dek) });
    const sid = 'synthetic_packs_' + id;
    await store.insert('sessions', { id: sid, userId: id, createdAt: new Date().toISOString() });
    cookies[id] = `nl_session=${sid}.${hmacSign(config.sessionSecret, sid)}`;
  }
  const demoSid = 'synthetic_packs_demo';
  await store.insert('sessions', { id: demoSid, userId: 'demo-user', createdAt: new Date().toISOString() });
  cookies.demo = `nl_session=${demoSid}.${hmacSign(config.sessionSecret, demoSid)}`;
});
test.after(async () => { await new Promise(r => server.close(r)); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

function request(route, who, options = {}) {
  return fetch(base + route, { ...options, redirect: 'manual', headers: { 'x-nexuslife-request': '1', ...(who ? { cookie: cookies[who] } : {}), ...options.headers } });
}

test('pack routes require authentication', async () => {
  assert.equal((await request('/api/packs')).status, 401);
  assert.equal((await request('/api/packs/output')).status, 401);
  assert.equal((await request('/api/packs', null, { method: 'PUT', body: '{"enabled":[]}' })).status, 401);
});

test('unknown pack ids are rejected', async () => {
  const res = await request('/api/packs', 'alice', { method: 'PUT', body: '{"enabled":["nonsense"]}' });
  assert.equal(res.status, 400);
});

test('pack toggles save per workspace and drive the output endpoint', async () => {
  let res = await request('/api/packs', 'alice', { method: 'PUT', body: '{"enabled":["study-planner"]}' });
  assert.equal(res.status, 200);
  const meta = await (await request('/api/packs', 'alice')).json();
  assert.equal(meta.packs.find((p) => p.id === 'study-planner').enabled, true);
  assert.equal(meta.packs.find((p) => p.id === 'travel-parser').enabled, false);
  const out = await (await request('/api/packs/output', 'alice')).json();
  assert.deepEqual(out.outputs.map((o) => o.id), ['study-planner']);
  // Bob's workspace is unaffected.
  const bobMeta = await (await request('/api/packs', 'bob')).json();
  assert.equal(bobMeta.packs.every((p) => !p.enabled), true);
  const bobOut = await (await request('/api/packs/output', 'bob')).json();
  assert.equal(bobOut.outputs.length, 0);
});

test('the shared demo previews packs but cannot save toggles', async () => {
  const res = await request('/api/packs', 'demo', { method: 'PUT', body: '{"enabled":["study-planner"]}' });
  assert.equal(res.status, 403);
  const meta = await (await request('/api/packs', 'demo')).json();
  assert.equal(meta.demo, true);
  assert.equal(meta.packs.every((p) => p.enabled), true);
});

test('brief carries the honest evening review', async () => {
  const res = await request('/api/brief', 'alice');
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.dayReview);
  assert.equal(typeof data.dayReview.processedToday, 'number');
  assert.match(data.dayReview.note, /Not a scheduled delivery/);
});
