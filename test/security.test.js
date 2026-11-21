// Security posture tests: session isolation, cross-session denial,
// unauthenticated denial, and forged-cookie rejection (demo mode).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-sec-'));
process.env.DATA_DIR = dir;
process.env.SESSION_SECRET = 'security-test-secret';
process.env.MASTER_KEY = 'a'.repeat(64);
process.env.NODE_ENV = 'development';
process.env.PORT = '0';
delete process.env.GOOGLE_CLIENT_ID;
delete process.env.GOOGLE_CLIENT_SECRET;

const { server, store, config } = await import('../src/server.js');
const { hmacSign } = await import('../src/cryptoBox.js');

let base;
test.before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

function cookieFor(sessionId) {
  return `nl_session=${sessionId}.${hmacSign(config.sessionSecret, sessionId)}`;
}

test('unauthenticated requests are denied', async () => {
  for (const p of ['/api/approvals', '/api/events', '/api/runs', '/api/audit']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 401, p);
  }
});

test('forged session cookie is rejected', async () => {
  const res = await fetch(base + '/api/approvals', {
    headers: { 'x-nexuslife-request': '1', cookie: 'nl_session=sess_forged.deadbeef' },
  });
  assert.equal(res.status, 401);
});

test('one session cannot read or act on another user\'s data', async () => {
  // User A: the demo user, with a real approval card.
  const startA = await fetch(base + '/api/demo/start', { method: 'POST', headers: { 'x-nexuslife-request': '1' } });
  const cookieA = startA.headers.get('set-cookie').split(';')[0];
  await fetch(base + '/api/demo/ingest', { method: 'POST', headers: { 'x-nexuslife-request': '1', cookie: cookieA } });
  const cardsA = (await (await fetch(base + '/api/approvals', { headers: { 'x-nexuslife-request': '1', cookie: cookieA } })).json()).approvals;
  assert.ok(cardsA.length > 0);

  // User B: a different signed-in user with a validly signed session.
  store.insert('users', { id: 'user-b', email: 'b@example.com', name: 'B', wrappedDek: 'x', trustMode: 'A', createdAt: new Date().toISOString() });
  store.insert('sessions', { id: 'sess_b', userId: 'user-b', createdAt: new Date().toISOString() });
  const cookieB = cookieFor('sess_b');

  // B's approval list must not contain A's cards.
  const cardsB = (await (await fetch(base + '/api/approvals', { headers: { 'x-nexuslife-request': '1', cookie: cookieB } })).json()).approvals;
  assert.equal(cardsB.length, 0);

  // B cannot approve, reject, or view A's card even with the exact id.
  const approve = await fetch(`${base}/api/approvals/${cardsA[0].id}/approve`, {
    method: 'POST', headers: { 'x-nexuslife-request': '1', cookie: cookieB, 'content-type': 'application/json' }, body: '{}',
  });
  assert.equal(approve.status, 404);
  const reject = await fetch(`${base}/api/approvals/${cardsA[0].id}/reject`, {
    method: 'POST', headers: { 'x-nexuslife-request': '1', cookie: cookieB },
  });
  assert.equal(reject.status, 404);

  // B's audit view must not contain A's entries.
  const auditB = (await (await fetch(base + '/api/audit', { headers: { 'x-nexuslife-request': '1', cookie: cookieB } })).json()).entries;
  assert.ok(auditB.every((e) => e.userId !== 'demo-user'));
});

test('cross-site and missing application header writes are denied', async () => {
  const missing = await fetch(base + '/api/demo/start', { method: 'POST' });
  assert.equal(missing.status, 403);
  const foreign = await fetch(base + '/api/demo/start', { method: 'POST', headers: { 'x-nexuslife-request': '1', origin: 'https://evil.example' } });
  assert.equal(foreign.status, 403);
});
test('expired sessions are rejected on the server', async () => {
  store.insert('sessions', { id: 'sess_old', userId: 'user-b', createdAt: '2020-01-01T00:00:00Z' });
  const res = await fetch(base + '/api/approvals', { headers: { cookie: cookieFor('sess_old') } });
  assert.equal(res.status, 401);
});

test('shared demo cannot persist personal memory entries', async () => {
  const res = await fetch(base + '/api/memories', { method: 'POST', headers: { 'x-nexuslife-request': '1', 'content-type': 'application/json' }, body: JSON.stringify({ text: 'private' }) });
  assert.equal(res.status, 400);
  assert.equal(store.all('memories').length, 0);
});
test('live-mode guard rejects shared demo sessions and demo entry', async () => {
  store.insert('sessions', { id: 'sess_demo', userId: 'demo-user', createdAt: new Date().toISOString() });
  config.googleConfigured = true;
  try {
    const res = await fetch(base + '/api/approvals', { headers: { cookie: cookieFor('sess_demo') } });
    assert.equal(res.status, 401);
    const enter = await fetch(base + '/api/demo/start', { method: 'POST', headers: { 'x-nexuslife-request': '1' } });
    assert.equal(enter.status, 400);
  } finally { config.googleConfigured = false; }
});
