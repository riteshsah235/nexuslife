import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CryptoBox, hmacSign } from '../src/cryptoBox.js';
// Synthetic route tests only. No external OAuth provider or real inbox is used.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-api-tasks-'));
process.env.SESSION_SECRET = 'synthetic-session-secret-for-task-tests';
process.env.MASTER_KEY = 'b'.repeat(64);
process.env.GOOGLE_CLIENT_ID = '';
process.env.GOOGLE_CLIENT_SECRET = '';
const { server, store, config } = await import('../src/server.js');
let base;
const cookies = {};
const box = new CryptoBox(process.env.MASTER_KEY);

function taskEvent(userId, id, request) {
  return {
    id, userId, subject: 'Mail ' + id, from: userId + '-sender@example.invalid', fromName: 'Sender',
    date: '2026-11-22T09:00:00Z', receivedAt: '2026-11-22T09:05:00Z', status: 'processed',
    extraction: { summary: 's', request, requestedAction: 'reply', deadline: '2026-11-25T09:00:00Z', proposedTimes: [], injectionSuspected: false }
  };
}

test.before(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  config.baseUrl = base;
  for (const id of ['alice', 'bob']) {
    const dek = box.generateDek();
    await store.insert('users', { id, email: id + '@example.invalid', wrappedDek: box.wrapDek(dek) });
    const sid = 'synthetic_tasks_' + id;
    await store.insert('sessions', { id: sid, userId: id, createdAt: new Date().toISOString() });
    cookies[id] = `nl_session=${sid}.${hmacSign(config.sessionSecret, sid)}`;
    await store.insert('events', taskEvent(id, `evt-${id}-1`, `Confirm the ${id} slot`));
  }
  const demoSid = 'synthetic_tasks_demo';
  await store.insert('sessions', { id: demoSid, userId: 'demo-user', createdAt: new Date().toISOString() });
  cookies.demo = `nl_session=${demoSid}.${hmacSign(config.sessionSecret, demoSid)}`;
});
test.after(async () => { await new Promise(r => server.close(r)); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

function request(route, who, options = {}) {
  return fetch(base + route, { ...options, redirect: 'manual', headers: { 'x-nexuslife-request': '1', ...(who ? { cookie: cookies[who] } : {}), ...options.headers } });
}

for (const route of ['/api/tasks', '/api/brief', '/api/triage']) {
  test(`unauthenticated ${route} is denied`, async () => assert.equal((await request(route)).status, 401));
}
test('task state writes require authentication', async () => {
  assert.equal((await request('/api/tasks/task-evt-alice-1/state', null, { method: 'POST', body: '{"state":"done"}' })).status, 401);
});

test('tasks are derived per workspace and never leak across tenants', async () => {
  const res = await request('/api/tasks', 'alice');
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.openCount, 1);
  assert.equal(data.tasks[0].title, 'Confirm the alice slot');
  assert.equal(data.tasks[0].deadlineUnconfirmed, true);
  assert.ok(!JSON.stringify(data).includes('bob'), 'no other tenant content');
});

test('task state transitions persist and stay owner-scoped', async () => {
  const done = await request('/api/tasks/task-evt-alice-1/state', 'alice', { method: 'POST', body: '{"state":"done"}' });
  assert.equal(done.status, 200);
  const mine = await (await request('/api/tasks', 'alice')).json();
  assert.equal(mine.tasks[0].status, 'done');
  assert.equal(mine.openCount, 0);
  const other = await (await request('/api/tasks', 'bob')).json();
  assert.equal(other.openCount, 1, 'bob unaffected');
  const foreign = await request('/api/tasks/task-evt-bob-1/state', 'alice', { method: 'POST', body: '{"state":"done"}' });
  assert.equal(foreign.status, 404);
  const reopen = await request('/api/tasks/task-evt-alice-1/state', 'alice', { method: 'POST', body: '{"state":"open"}' });
  assert.equal(reopen.status, 200);
  const bad = await request('/api/tasks/task-evt-alice-1/state', 'alice', { method: 'POST', body: '{"state":"archived"}' });
  assert.equal(bad.status, 400);
});

test('the shared sample workspace cannot keep personal task states', async () => {
  const res = await request('/api/tasks/task-evt-alice-1/state', 'demo', { method: 'POST', body: '{"state":"done"}' });
  assert.equal(res.status, 403);
});

test('brief aggregates only the caller workspace with an honest note', async () => {
  const res = await request('/api/brief', 'alice');
  assert.equal(res.status, 200);
  const brief = await res.json();
  assert.ok(brief.generatedAt);
  assert.match(brief.note, /not a scheduled/);
  assert.equal(brief.deadlines.openCount >= 1, true);
  assert.ok(!JSON.stringify(brief).includes('bob'), 'no other tenant content');
  assert.ok(['checked', 'incomplete', 'not_checked'].includes(brief.availability.status));
});

test('triage endpoint is owner scoped and never creates mail actions',async()=>{
 const r=await request('/api/triage','alice');assert.equal(r.status,200);const d=await r.json();
 assert.equal(d.items.length,1);assert.equal(d.items[0].eventId,'evt-alice-1');assert.ok(!JSON.stringify(d).includes('bob'));assert.equal((await store.all('actions')).length,0);
});
