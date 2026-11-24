// Security headers must match across GET and HEAD, and HSTS only applies to an https address.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-hdr-'));
process.env.SESSION_SECRET = 'header-test-secret';
process.env.MASTER_KEY = 'b'.repeat(64);
process.env.NODE_ENV = 'development';
process.env.PORT = '0';
delete process.env.GOOGLE_CLIENT_ID;
delete process.env.GOOGLE_CLIENT_SECRET;

const { server, hstsHeader } = await import('../src/server.js');
let base;
test.before(async () => { await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());

const KEYS = ['content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy'];

test('HEAD on a page returns 200 with the same security headers as GET and no body', async () => {
  for (const p of ['/', '/login', '/signup', '/about']) {
    const g = await fetch(base + p), h = await fetch(base + p, { method: 'HEAD' });
    assert.equal(h.status, 200, p); assert.equal(g.status, 200, p);
    for (const k of KEYS) { assert.ok(g.headers.get(k), `${p} GET ${k}`); assert.equal(h.headers.get(k), g.headers.get(k), `${p} HEAD ${k}`); }
    assert.equal((await h.text()).length, 0, p);
  }
});
test('HEAD on a missing path is 404 and still carries nosniff', async () => {
  const h = await fetch(base + '/nope', { method: 'HEAD' });
  assert.equal(h.status, 404); assert.equal(h.headers.get('x-content-type-options'), 'nosniff');
});
test('write methods are still refused without same-origin proof', async () => {
  const r = await fetch(base + '/api/memories', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.ok([401, 403].includes(r.status));
});
test('HSTS is sent only for an https address', () => {
  assert.deepEqual(hstsHeader('http://localhost:3000'), {});
  assert.deepEqual(hstsHeader(''), {});
  assert.equal(hstsHeader('https://nexuslife-dg8a.onrender.com')['strict-transport-security'], 'max-age=31536000');
});
test('local http run does not send HSTS', async () => {
  assert.equal((await fetch(base + '/')).headers.get('strict-transport-security'), null);
});
