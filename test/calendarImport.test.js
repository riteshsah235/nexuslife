import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hmacSign } from '../src/cryptoBox.js';
import { Store } from '../src/store.js';
import { AuditLog } from '../src/audit.js';
import { loadConfig } from '../src/config.js';
import { runEvent } from '../src/orchestrator.js';
import { defaultDelegations } from '../src/policy.js';
import { draftReply } from '../src/drafter.js';
import { demoEvents } from '../src/demoData.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-calendar-'));
process.env.SESSION_SECRET = 'synthetic-calendar-route-secret-long!!';
process.env.MASTER_KEY = 'c'.repeat(64);
process.env.GOOGLE_CLIENT_ID = ''; process.env.GOOGLE_CLIENT_SECRET = '';
const { server, store: appStore, config: appConfig, services, processing } = await import('../src/server.js');
const native = globalThis.fetch;
let base; const cookies = {};
const iso = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const ics = (startMs, endMs, title = 'Private appointment') => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:x1\r\nSUMMARY:${title}\r\nDTSTART:${iso(startMs)}\r\nDTEND:${iso(endMs)}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

test.before(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`; appConfig.baseUrl = base;
  for (const userId of ['alice', 'bob']) {
    const id = 'cal-' + userId;
    const { CryptoBox } = await import('../src/cryptoBox.js');
    const cb = new CryptoBox(process.env.MASTER_KEY);
    await appStore.insert('users', { id: userId, email: userId + '@example.invalid', wrappedDek: cb.wrapDek(cb.generateDek()) });
    await appStore.insert('sessions', { id, userId, createdAt: new Date().toISOString() });
    cookies[userId] = `nl_session=${id}.${hmacSign(appConfig.sessionSecret, id)}`;
  }
});
test.after(async () => { processing.stop(); globalThis.fetch = native; await new Promise(r => server.close(r)); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
const request = (p, who, method = 'GET', body) => native(base + p, { method, headers: { 'x-nexuslife-request': '1', ...(who ? { cookie: cookies[who] } : {}) }, ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}) });

test('calendar APIs need a signed-in owner', async () => {
  for (const m of ['GET', 'PUT', 'DELETE']) assert.equal((await request('/api/calendar', null, m, {})).status, 401);
});

test('shared sample workspace refuses to store a real calendar', async () => {
  assert.equal(appConfig.mode(), 'demo');
  assert.equal((await request('/api/calendar', 'alice', 'PUT', { ics: ics(Date.now() + 3600e3, Date.now() + 7200e3) })).status, 403);
});

test('import stores encrypted busy times only, isolated per workspace, and can be removed', async () => {
  appConfig.googleConfigured = true;
  try {
    const start = Date.now() + 2 * 86400000; const end = start + 3600000;
    const bad = await request('/api/calendar', 'alice', 'PUT', { ics: 'not a calendar' }); assert.equal(bad.status, 400);
    assert.equal((await request('/api/calendar', 'alice', 'PUT', { ics: 'x'.repeat(500001) })).status, 413);
    const ok = await request('/api/calendar', 'alice', 'PUT', { ics: ics(start, end) });
    assert.equal(ok.status, 200);
    const body = await ok.json(); assert.equal(body.busyBlocks, 1); assert.equal(body.fresh, true);
    const stored = JSON.stringify(await appStore.all('calendar'));
    assert.ok(!stored.includes('Private appointment'));
    assert.ok(!stored.includes(new Date(start).toISOString().slice(0, 13)), 'busy times are encrypted at rest');
    const bobView = await (await request('/api/calendar', 'bob')).json(); assert.equal(bobView.imported, false);
    const aliceBusy = await services.getBusy({ userId: 'alice', demo: false });
    assert.equal(aliceBusy.length, 1);
    await assert.rejects(() => services.getBusy({ userId: 'bob', demo: false }), /No current calendar data/);
    assert.equal((await services.calendarStatus({ userId: 'bob', demo: false })).available, false);
    const del = await request('/api/calendar', 'alice', 'DELETE'); assert.equal(del.status, 200);
    assert.equal((await services.calendarStatus({ userId: 'alice', demo: false })).available, false);
  } finally { appConfig.googleConfigured = false; }
});

test('an imported file older than three days is not used for availability', async () => {
  appConfig.googleConfigured = true;
  try {
    await request('/api/calendar', 'alice', 'PUT', { ics: ics(Date.now() + 86400000, Date.now() + 90000000) });
    const doc = (await appStore.findBy('calendar', { userId: 'alice' }))[0];
    await appStore.update('calendar', doc.id, { importedAt: new Date(Date.now() - 4 * 86400000).toISOString() });
    assert.equal((await services.calendarStatus({ userId: 'alice', demo: false })).available, false);
    const view = await (await request('/api/calendar', 'alice')).json(); assert.equal(view.fresh, false);
  } finally { appConfig.googleConfigured = false; await request('/api/calendar', 'alice', 'DELETE'); }
});

function pipeline(calServices) {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'nl-calpipe-')));
  const config = loadConfig({ LLM_PROVIDER: 'heuristic', SEND_ENABLED: 'false', TZ_OFFSET_MINUTES: '330', PORT: '0', GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'y' });
  config.enableDrafts = false; config.enableCalendar = false;
  store.insert('delegations', { id: 'd', userId: 'u1', levels: defaultDelegations() });
  return { store, audit: new AuditLog(store), config, services: calServices };
}

test('imported calendar flags a clash and offers only free slots, labelled as a file, not live', async () => {
  const day = new Date(); day.setUTCDate(day.getUTCDate() + 2); day.setUTCHours(8, 0, 0, 0);
  const event = { ...demoEvents('u1')[0], userId: 'u1', demo: false, bodyText: `Can we meet on ${day.toISOString().slice(0, 10)} 09:00 for a call? Please reply to confirm.` };
  const busy = [{ start: day.toISOString(), end: new Date(day.getTime() + 2 * 3600000).toISOString() }];
  const f = pipeline({
    calendarStatus: async () => ({ available: true, source: 'file', complete: true, label: 'the calendar file you imported on 2026-11-22 (not live)', note: 'file imported 2026-11-22' }),
    getBusy: async () => busy
  });
  await runEvent({ ...f, event });
  const card = f.store.findOne('approvals', () => true);
  assert.ok(card.conflicts.length >= 1, 'proposed time clashes with imported busy time');
  assert.ok(card.freeSlots.length >= 1);
  const check = card.verification.checks.find(c => c.name === 'proposed_slots_free');
  assert.equal(check.ok, true); assert.match(check.detail, /imported/); assert.match(check.detail, /not live/);
  for (const s of card.freeSlots) assert.ok(!busy.some(b => Date.parse(s.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(s.end)));
});

test('an incomplete import fails the availability check instead of claiming it was verified', async () => {
  const event = { ...demoEvents('u1')[0], userId: 'u1', demo: false };
  const f = pipeline({ calendarStatus: async () => ({ available: true, source: 'file', complete: false, label: 'imported file', note: '2 calendar item(s) could not be fully read' }), getBusy: async () => [] });
  await runEvent({ ...f, event });
  const check = f.store.findOne('approvals', () => true).verification.checks.find(c => c.name === 'proposed_slots_free');
  assert.equal(check.ok, false); assert.match(check.detail, /incomplete/);
});

test('calendar-derived availability is added by code and never sent to cloud AI', async () => {
  const cfg = { llmProvider: 'groq', groqApiKey: 'synthetic-key', groqZdrConfirmed: true, groqModel: 'openai/gpt-oss-20b', inferenceApproved: true };
  let sent = '';
  globalThis.fetch = async (url, opts) => {
    if (!String(url).startsWith('https://api.groq.com/')) return native(url, opts);
    sent += opts.body;
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ subject: 'Re: viva', bodyText: 'Thanks, noted.', needsInput: false, questionForUser: null }) } }] }));
  };
  try {
    const slot = { start: '2026-11-25T05:30:00.000Z', end: '2026-11-25T06:00:00.000Z' };
    const conflict = { start: '2026-11-24T09:00:00.000Z', end: '2026-11-24T10:00:00.000Z', with: {} };
    const draft = await draftReply(cfg, { extraction: { summary: 's', request: 'r', requestedAction: 'schedule', deadline: null, proposedTimes: [] }, conflicts: [conflict], freeSlots: [slot], calendarDerived: true, senderEmail: 'a@example.invalid', senderName: 'A', subject: 'viva', userName: 'R' });
    assert.equal(draft.generator, 'groq');
    assert.ok(sent.length > 0);
    assert.ok(!sent.includes('2026-11-24T09:00') && !sent.includes('11:00 AM') && !/Nov 25/.test(sent), 'no calendar-derived time in provider request');
    assert.match(draft.bodyText, /clashes with an existing commitment/);
    assert.match(draft.bodyText, /Nov 25/);
  } finally { globalThis.fetch = native; }
});

async function grantConnection(userId, scopes) {
  const { CryptoBox } = await import('../src/cryptoBox.js');
  const cb = new CryptoBox(process.env.MASTER_KEY);
  const dek = cb.unwrapDek((await appStore.get('users', userId)).wrappedDek);
  await appStore.remove('connections', c => c.userId === userId);
  await appStore.insert('connections', { id: 'conn-' + userId, userId, provider: 'google', status: 'active', email: userId + '@example.invalid', scopes,
    encRefreshToken: cb.encrypt(dek, 'refresh'), encAccessToken: cb.encrypt(dek, 'access-token'), accessTokenExpiresAt: new Date(Date.now() + 3600e3).toISOString() });
}
const CAL = 'https://www.googleapis.com/auth/calendar.readonly';
const MAIL = 'https://www.googleapis.com/auth/gmail.readonly';

test('live Calendar is used only when the flag is on AND this workspace actually granted the scope', async () => {
  appConfig.googleConfigured = true;
  try {
    await grantConnection('alice', [MAIL]);
    appConfig.enableCalendar = true;
    assert.equal((await services.calendarStatus({ userId: 'alice', demo: false })).available, false, 'no calendar grant, no file: not available');
    await request('/api/calendar', 'alice', 'PUT', { ics: ics(Date.now() + 86400000, Date.now() + 90000000) });
    assert.equal((await services.calendarStatus({ userId: 'alice', demo: false })).source, 'file', 'falls back to the file, never claims live');
    await grantConnection('alice', [MAIL, CAL]);
    assert.equal((await services.calendarStatus({ userId: 'alice', demo: false })).source, 'google');
    appConfig.enableCalendar = false;
    assert.equal((await services.calendarStatus({ userId: 'alice', demo: false })).source, 'file', 'operator flag off wins');
  } finally { appConfig.enableCalendar = false; appConfig.googleConfigured = false; await request('/api/calendar', 'alice', 'DELETE'); await appStore.remove('connections', () => true); }
});

test('live free/busy returns busy ranges only, sends a read-only request, and errors mean unknown', async () => {
  appConfig.googleConfigured = true; appConfig.enableCalendar = true;
  const seen = [];
  try {
    await grantConnection('alice', [MAIL, CAL]);
    globalThis.fetch = async (url, opts) => {
      if (!String(url).startsWith('https://www.googleapis.com/calendar/')) return native(url, opts);
      seen.push({ url: String(url), method: opts.method, body: opts.body });
      return new Response(JSON.stringify(globalThis.__fb));
    };
    globalThis.__fb = { calendars: { primary: { busy: [{ start: '2026-11-25T09:00:00+05:30', end: '2026-11-25T10:00:00+05:30', summary: 'LEAK' }] } } };
    const busy = await services.getBusy({ userId: 'alice', demo: false });
    assert.deepEqual(busy, [{ start: '2026-11-25T03:30:00.000Z', end: '2026-11-25T04:30:00.000Z' }]);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, 'https://www.googleapis.com/calendar/v3/freeBusy');
    assert.equal(seen[0].method, 'POST');
    assert.deepEqual(JSON.parse(seen[0].body).items, [{ id: 'primary' }]);
    globalThis.__fb = { calendars: { primary: { busy: [], errors: [{ reason: 'notFound' }] } } };
    await assert.rejects(() => services.getBusy({ userId: 'alice', demo: false }), /unavailable/);
    globalThis.__fb = {};
    await assert.rejects(() => services.getBusy({ userId: 'alice', demo: false }), /unavailable/);
  } finally { globalThis.fetch = native; appConfig.enableCalendar = false; appConfig.googleConfigured = false; await appStore.remove('connections', () => true); }
});

test('live calendar check route needs a grant and returns only a count, never details', async () => {
  appConfig.googleConfigured = true;
  try {
    await grantConnection('alice', [MAIL]);
    appConfig.enableCalendar = true;
    assert.equal((await request('/api/calendar/check', null, 'POST', {})).status, 401);
    assert.equal((await request('/api/calendar/check', 'alice', 'POST', {})).status, 409);
    await grantConnection('alice', [MAIL, CAL]);
    const t = Date.now();
    globalThis.fetch = async () => new Response(JSON.stringify({ calendars: { primary: { busy: [{ start: new Date(t + 3600e3).toISOString(), end: new Date(t + 7200e3).toISOString() }] } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    const res = await request('/api/calendar/check', 'alice', 'POST', {});
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.busyBlocksNext7Days, 1);
    assert.deepEqual(Object.keys(body).sort(), ['busyBlocksNext7Days', 'checkedAt', 'ok', 'source']);
  } finally { globalThis.fetch = native; appConfig.enableCalendar = false; appConfig.googleConfigured = false; await appStore.remove('connections', () => true); }
});

test('a time inside a bill is not treated as a meeting request, so no slots are offered', async () => {
  const event = { ...demoEvents('u1').find(e => e.externalId === 'demo-msg-005'), userId: 'u1', demo: false };
  const f = pipeline({ calendarStatus: async () => ({ available: true, source: 'file', complete: true, label: 'file' }), getBusy: async () => [] });
  await runEvent({ ...f, event });
  const card = f.store.findOne('approvals', () => true);
  assert.ok(card, "a reply card is still prepared");
  assert.equal(card.freeSlots.length, 0);
});
