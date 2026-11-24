import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import os from 'node:os';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
async function boot(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-capi-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ['src/server.js'], { cwd: root, env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: dir, BASE_URL: `http://127.0.0.1:${port}`, ...env }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/health')).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  return { base, stop: () => child.kill() };
}
const post = (base, p, h = {}) => fetch(base + p, { method: 'POST', headers: { 'x-nexuslife-request': '1', ...h } });

test('favicon and robots are served; robots hides the API and the footer is unchanged', async () => {
  const s = await boot({});
  try {
    const f = await fetch(s.base + '/favicon.svg'); assert.equal(f.status, 200); assert.match(f.headers.get('content-type'), /svg/);
    const i = await fetch(s.base + '/favicon.ico'); assert.equal(i.status, 200); assert.match(await i.text(), /<svg/);
    const r = await fetch(s.base + '/robots.txt'); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/plain/);
    assert.match(await r.text(), /Disallow: \/api\//);
    for (const p of ['/', '/login', '/about']) { const h = await (await fetch(s.base + p)).text(); assert.ok(h.includes('@2026 NexusLife, All Right Reserved'), p); assert.ok(h.includes('/favicon.svg'), p); }
  } finally { s.stop(); }
});

test('cycle endpoints are closed by default and need a signed-in session', async () => {
  const s = await boot({});
  try {
    assert.equal((await post(s.base, '/api/internal/cycles/tick')).status, 404);
    assert.equal((await post(s.base, '/api/internal/cycles/tick', { authorization: 'Bearer ' + 'x'.repeat(40) })).status, 404);
    assert.equal((await fetch(s.base + '/api/notifications')).status, 401);
    assert.equal((await fetch(s.base + '/api/cycles/settings')).status, 401);
    assert.equal((await post(s.base, '/api/notifications/abc/read')).status, 401);
  } finally { s.stop(); }
});

test('tick stays closed with a short or wrong secret even when switched on', async () => {
  const good = 'a'.repeat(40);
  const short = await boot({ ENABLE_CYCLES: 'true', CYCLE_TICK_SECRET: 'short' });
  try { assert.equal((await post(short.base, '/api/internal/cycles/tick', { authorization: 'Bearer short' })).status, 404); } finally { short.stop(); }
  const on = await boot({ ENABLE_CYCLES: 'true', CYCLE_TICK_SECRET: good });
  try {
    assert.equal((await post(on.base, '/api/internal/cycles/tick', { authorization: 'Bearer ' + 'b'.repeat(40) })).status, 404);
    const ok = await post(on.base, '/api/internal/cycles/tick', { authorization: 'Bearer ' + good });
    assert.equal(ok.status, 200); const j = await ok.json(); assert.equal(j.ran, 0); assert.equal(j.users, 0);
  } finally { on.stop(); }
});
