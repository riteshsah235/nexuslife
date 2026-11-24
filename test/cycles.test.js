import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Store } from '../src/store.js';
import { CryptoBox } from '../src/cryptoBox.js';
import { normalizeSettings, dueCycles, Notifier, runDueForUser, runDueForAll, listNotifications, markRead } from '../src/cycles.js';

const IST = 330;
const at = (iso) => new Date(iso);                       // instants in UTC
const S = (o = {}) => normalizeSettings({ enabled: true, tzOffsetMin: IST, ...o });

function world() {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'nl-cyc-')));
  const box = new CryptoBox(crypto.randomBytes(32).toString('hex'));
  const add = (id) => store.insert('users', { id, email: id + '@x.test', wrappedDek: box.wrapDek(box.generateDek()) });
  add('u1'); add('u2');
  return { store, box };
}
const enable = (store, userId, extra = {}) => store.insert('cycleSettings', { id: 's-' + userId, userId, ...S(extra) });
const build = async ({ cycle }) => ({ title: cycle + ' brief', secretSubject: 'Quarterly invoice' });

test('settings are validated and defaults are off', () => {
  assert.equal(normalizeSettings().enabled, false);
  assert.throws(() => normalizeSettings({ morning: '7:30' }));
  assert.throws(() => normalizeSettings({ morning: '24:00' }));
  assert.throws(() => normalizeSettings({ tzOffsetMin: 2000 }));
  assert.throws(() => normalizeSettings({ enabled: 'yes' }));
  assert.throws(() => normalizeSettings({ channels: ['Bad Name'] }));
  assert.deepEqual(normalizeSettings({ channels: ['email'] }).channels, ['inapp', 'email']);
});

test('nothing is due when disabled, before the time, or after the catch-up window', () => {
  assert.deepEqual(dueCycles({ settings: { ...S(), enabled: false }, now: at('2026-11-24T05:00:00Z') }), []);
  // 07:00 IST is 01:30 UTC: before 07:30 IST
  assert.deepEqual(dueCycles({ settings: S(), now: at('2026-11-24T01:30:00Z') }).map(d => d.key), ['evening:2026-11-23'], 'only last evening is still inside the catch-up window');
  // 07:30 IST exactly = 02:00 UTC
  assert.deepEqual(dueCycles({ settings: S(), now: at('2026-11-24T02:00:00Z') }).map(d => d.key), ['morning:2026-11-24']);
  // 13 hours after 07:30 IST morning: too late to catch up; evening 19:00 IST not yet
  assert.deepEqual(dueCycles({ settings: S(), now: at('2026-11-24T15:00:00Z') }).map(d => d.cycle), ['evening']);
});

test('a missed morning is caught up later the same day, once, and the old day is dropped', () => {
  const d = dueCycles({ settings: S(), now: at('2026-11-24T08:00:00Z') });       // 13:30 IST
  assert.deepEqual(d.map(x => x.key), ['morning:2026-11-24']);
  assert.deepEqual(dueCycles({ settings: S(), now: at('2026-11-24T08:00:00Z'), doneKeys: new Set(['morning:2026-11-24']) }), []);
});

test('the local date follows the owner timezone across midnight', () => {
  // 20:30 UTC on the 24th is 02:00 IST on the 25th: yesterday evening (19:00 IST 24th) is still inside 12h
  const d = dueCycles({ settings: S(), now: at('2026-11-24T20:30:00Z') });
  assert.deepEqual(d.map(x => x.key), ['evening:2026-11-24']);
  const west = dueCycles({ settings: S({ tzOffsetMin: -300 }), now: at('2026-11-24T12:30:00Z') }); // 07:30 at UTC-5
  assert.deepEqual(west.map(x => x.key), ['morning:2026-11-24']);
});

test('running delivers an encrypted in-app notification once per cycle per day', async () => {
  const { store, box } = world(); await enable(store, 'u1');
  const now = at('2026-11-24T02:05:00Z');
  const r1 = await runDueForUser({ store, box, userId: 'u1', now, build });
  assert.equal(r1.ran.length, 1); assert.equal(r1.ran[0].channels.inapp, 'delivered');
  const raw = JSON.stringify(await store.findBy('notifications', { userId: 'u1' }));
  assert.ok(!raw.includes('Quarterly invoice'), 'payload must be encrypted at rest');
  const r2 = await runDueForUser({ store, box, userId: 'u1', now: at('2026-11-24T02:10:00Z'), build });
  assert.equal(r2.ran.length, 0);
  assert.equal((await store.findBy('notifications', { userId: 'u1' })).length, 1);
  const list = await listNotifications({ store, box, userId: 'u1' });
  assert.equal(list[0].payload.content.secretSubject, 'Quarterly invoice'); assert.equal(list[0].read, false);
});

test('users are isolated and a disabled user gets nothing', async () => {
  const { store, box } = world(); await enable(store, 'u1');
  const all = await runDueForAll({ store, box, now: at('2026-11-24T02:05:00Z'), build });
  assert.deepEqual(all.map(a => a.userId), ['u1']);
  assert.deepEqual(await listNotifications({ store, box, userId: 'u2' }), []);
  const n = (await store.findBy('notifications', { userId: 'u1' }))[0];
  assert.equal(await markRead({ store, userId: 'u2', id: n.id }), null);
  assert.equal((await markRead({ store, userId: 'u1', id: n.id })).read, true);
  assert.equal((await runDueForUser({ store, box, userId: 'u2', now: at('2026-11-24T02:05:00Z'), build })).skipped, 'disabled');
});

test('a failing build is retried after a delay, at most 3 attempts, and records no content', async () => {
  const { store, box } = world(); await enable(store, 'u1');
  let calls = 0; const bad = async () => { calls++; throw new Error('boom with secret'); };
  const t0 = at('2026-11-24T02:05:00Z');
  let r = await runDueForUser({ store, box, userId: 'u1', now: t0, build: bad }); assert.equal(r.ran[0].failed, true);
  r = await runDueForUser({ store, box, userId: 'u1', now: at('2026-11-24T02:08:00Z'), build: bad }); assert.equal(r.ran.length, 0, 'too early to retry');
  r = await runDueForUser({ store, box, userId: 'u1', now: at('2026-11-24T02:16:00Z'), build: bad }); assert.equal(r.ran[0].attempts, 2);
  r = await runDueForUser({ store, box, userId: 'u1', now: at('2026-11-24T02:30:00Z'), build: bad }); assert.equal(r.ran[0].attempts, 3);
  r = await runDueForUser({ store, box, userId: 'u1', now: at('2026-11-24T03:00:00Z'), build: bad }); assert.equal(r.ran.length, 0, 'gave up');
  assert.equal(calls, 3);
  assert.ok(!JSON.stringify(await store.findBy('cycleRuns', { userId: 'u1' })).includes('secret'));
  r = await runDueForUser({ store, box, userId: 'u1', now: at('2026-11-24T08:00:00Z'), build });   // evening not yet; morning gave up
  assert.equal(r.ran.length, 0);
});

test('a stale running claim is retried, a fresh one is left alone', async () => {
  const { store, box } = world(); await enable(store, 'u1');
  await store.insert('cycleRuns', { id: 'r1', userId: 'u1', key: 'morning:2026-11-24', cycle: 'morning', status: 'running', attempts: 1, startedAt: '2026-11-24T02:04:00.000Z' });
  assert.equal((await runDueForUser({ store, box, userId: 'u1', now: at('2026-11-24T02:06:00Z'), build })).ran.length, 0);
  const r = await runDueForUser({ store, box, userId: 'u1', now: at('2026-11-24T02:20:00Z'), build });
  assert.equal(r.ran.length, 1);
});

test('channels without an adapter are skipped, never reported as sent', async () => {
  const { store, box } = world(); await enable(store, 'u1', { channels: ['email', 'push'] });
  const sent = []; const notifier = new Notifier({ push: { deliver: async (n, p) => { sent.push(p.cycle); return { ok: true }; } } });
  const r = await runDueForUser({ store, box, userId: 'u1', now: at('2026-11-24T02:05:00Z'), notifier, build });
  assert.deepEqual(r.ran[0].channels, { inapp: 'delivered', email: 'skipped:no-adapter', push: 'delivered' });
  assert.deepEqual(sent, ['morning']);
  const bad = new Notifier({ push: { deliver: async () => { throw new Error('x'); } } });
  const { store: s2, box: b2 } = world(); await enable(s2, 'u1', { channels: ['push'] });
  const r2 = await runDueForUser({ store: s2, box: b2, userId: 'u1', now: at('2026-11-24T02:05:00Z'), notifier: bad, build });
  assert.equal(r2.ran[0].channels.push, 'failed'); assert.equal((await listNotifications({ store: s2, box: b2, userId: 'u1' })).length, 1);
});

test('morning and evening both run on a day when the app is opened late', async () => {
  const { store, box } = world(); await enable(store, 'u1');
  const r = await runDueForUser({ store, box, userId: 'u1', now: at('2026-11-24T14:30:00Z'), build });   // 20:00 IST
  assert.deepEqual(r.ran.map(x => x.cycle).sort(), ['evening']);                                          // morning is 12h+ old
  const r2 = await runDueForUser({ store, box, userId: 'u1', now: at('2026-11-25T02:30:00Z'), build });  // next morning
  assert.deepEqual(r2.ran.map(x => x.key), ['morning:2026-11-25']);
});
