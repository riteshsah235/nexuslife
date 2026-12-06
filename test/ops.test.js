// Proxy-aware client address, content-free error logs, body size limit and
// per-visitor rate limiting behind a shared proxy address.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clientAddress, redactForLog, logError } from '../src/ops.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-ops-'));
process.env.SESSION_SECRET = 'synthetic-ops-test-secret';
process.env.MASTER_KEY = 'c'.repeat(64);
process.env.NODE_ENV = 'development';
process.env.TRUST_PROXY = 'true';
process.env.PORT = '0';
delete process.env.GOOGLE_CLIENT_ID;
delete process.env.GOOGLE_CLIENT_SECRET;

const { server } = await import('../src/server.js');
let base;
test.before(async () => { await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());

const req = (headers, remoteAddress = '10.0.0.1') => ({ headers, socket: { remoteAddress } });

test('client address ignores forwarding headers unless the proxy is trusted', () => {
  assert.equal(clientAddress(req({ 'x-forwarded-for': '1.2.3.4' })), '10.0.0.1');
  assert.equal(clientAddress(req({ 'x-forwarded-for': '1.2.3.4, 10.0.0.9' }), { trustProxy: true }), '1.2.3.4');
  assert.equal(clientAddress(req({ 'cf-connecting-ip': '5.6.7.8', 'x-forwarded-for': '1.2.3.4' }), { trustProxy: true }), '5.6.7.8');
  assert.equal(clientAddress(req({ 'x-forwarded-for': '<script>' }), { trustProxy: true }), '10.0.0.1');
});

test('log redaction removes emails, tokens, urls, database urls and long numbers', () => {
  const out = redactForLog('fail for student@example.edu key gsk_syntheticSYNTHETIC123 at https://x.example/a?b postgres://u:p@h/db otp 123456');
  for (const bad of ['student@', 'gsk_', 'https://', 'postgres://', '123456']) assert.ok(!out.includes(bad), out);
  assert.ok(redactForLog('x'.repeat(500)).length <= 201);
});

test('logError writes one JSON line with no raw message content', () => {
  let line;
  logError('GET /api/x', new Error('Mail from alice@example.invalid failed'), { write: (l) => { line = l; } });
  const entry = JSON.parse(line);
  assert.equal(entry.level, 'error');
  assert.equal(entry.context, 'GET /api/x');
  assert.ok(!line.includes('alice@example.invalid'));
});

test('an oversized request body gets an HTTP answer instead of a reset connection', async () => {
  const big = JSON.stringify({ text: 'x'.repeat(1_100_000) });
  const res = await fetch(base + '/api/auth/email/session', { method: 'POST', headers: { 'content-type': 'application/json', origin: base, 'x-forwarded-for': '203.0.113.50' }, body: big });
  assert.ok(res.status >= 400 && res.status < 500, String(res.status));
});

test('logged-out rate limits are per visitor behind a shared proxy address', async () => {
  const hit = (ip) => fetch(base + '/api/auth/email/session', { method: 'POST', headers: { 'content-type': 'application/json', origin: base, 'x-forwarded-for': ip }, body: '{}' });
  let last;
  for (let i = 0; i < 21; i++) last = await hit('198.51.100.7');
  assert.equal(last.status, 429);
  const other = await hit('198.51.100.8');
  assert.notEqual(other.status, 429);
});

test('health is cheap and reports readiness; db check works in demo storage', async () => {
  const h = await (await fetch(base + '/health')).json();
  assert.equal(h.ok, true); assert.equal(typeof h.ready, 'boolean'); assert.equal(typeof h.uptimeSeconds, 'number');
  const d = await fetch(base + '/health/db');
  assert.equal(d.status, 200); assert.equal((await d.json()).database, 'local-demo');
});

test('client errors are accepted, redacted in logs and need the app header', async () => {
  const lines = []; const orig = console.error; console.error = (l) => lines.push(String(l));
  try {
    const ok = await fetch(base + '/api/client-error', { method: 'POST', headers: { 'content-type': 'application/json', 'x-nexuslife-request': '1', 'x-forwarded-for': '203.0.113.90' }, body: JSON.stringify({ page: '/workspace', message: 'boom for bob@example.invalid', source: 'http://x/app.js', line: 12 }) });
    assert.equal(ok.status, 204);
    const entry = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((e) => e?.context === 'client /workspace');
    assert.ok(entry); assert.ok(!JSON.stringify(entry).includes('bob@example.invalid'));
    const blocked = await fetch(base + '/api/client-error', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(blocked.status, 403);
  } finally { console.error = orig; }
});
