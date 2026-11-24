// Scheduled morning and evening cycles, provider-neutral and off unless configured.
// Blueprint v2.0: L0 "Observe" read-only briefs, "morning brief and evening cycle" in the Breadth phase.
//
// This module only decides WHAT is due, builds the content through an injected function, stores an
// encrypted in-app notification and hands it to registered delivery channels. It never sends mail,
// never calls a network service and never invents a timer: something else (a visit to the app, or an
// outside timer that calls the tick endpoint) has to ask. Each cycle runs at most once per local day.
import crypto from 'node:crypto';

export const CYCLE_NAMES = Object.freeze(['morning', 'evening']);
export const DEFAULT_SETTINGS = Object.freeze({ enabled: false, morning: '07:30', evening: '19:00', tzOffsetMin: 330, channels: ['inapp'] });
const CATCH_UP_MINUTES = 12 * 60;      // a missed cycle is still delivered for 12 hours, never later
const MAX_ATTEMPTS = 3;
const RETRY_MINUTES = 10;
const STALE_RUNNING_MS = 10 * 60000;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function normalizeSettings(input = {}) {
  const out = { ...DEFAULT_SETTINGS, channels: [...DEFAULT_SETTINGS.channels] };
  if (input.enabled !== undefined) { if (typeof input.enabled !== 'boolean') throw new Error('enabled must be true or false'); out.enabled = input.enabled; }
  for (const name of CYCLE_NAMES) if (input[name] !== undefined) { if (!TIME.test(String(input[name]))) throw new Error(`${name} must be a time like 07:30`); out[name] = input[name]; }
  if (input.tzOffsetMin !== undefined) {
    if (!Number.isInteger(input.tzOffsetMin) || input.tzOffsetMin < -720 || input.tzOffsetMin > 840) throw new Error('tzOffsetMin must be whole minutes from -720 to 840');
    out.tzOffsetMin = input.tzOffsetMin;
  }
  if (input.channels !== undefined) {
    if (!Array.isArray(input.channels) || input.channels.length > 5 || input.channels.some(c => !/^[a-z][a-z0-9-]{0,19}$/.test(String(c)))) throw new Error('channels must be a short list of names');
    out.channels = [...new Set(['inapp', ...input.channels])];
  }
  return out;
}

const pad = n => String(n).padStart(2, '0');
function localDate(ms, tzOffsetMin) { return new Date(ms + tzOffsetMin * 60000).toISOString().slice(0, 10); }
function scheduledMs(date, hhmm, tzOffsetMin) { const [h, m] = hhmm.split(':').map(Number); return Date.parse(`${date}T${pad(h)}:${pad(m)}:00Z`) - tzOffsetMin * 60000; }

// Which cycles are due now. Pure: no clock, no storage. `doneKeys` is the set of keys already delivered.
export function dueCycles({ settings, now, doneKeys = new Set() }) {
  const s = normalizeSettings(settings); if (!s.enabled) return [];
  const nowMs = now instanceof Date ? now.getTime() : Number(now), due = [];
  for (const cycle of CYCLE_NAMES) {
    const candidates = [localDate(nowMs, s.tzOffsetMin), localDate(nowMs - 86400000, s.tzOffsetMin)]
      .map(date => ({ cycle, date, key: `${cycle}:${date}`, scheduledAt: scheduledMs(date, s[cycle], s.tzOffsetMin) }))
      .filter(c => c.scheduledAt <= nowMs && nowMs - c.scheduledAt <= CATCH_UP_MINUTES * 60000 && !doneKeys.has(c.key))
      .sort((a, b) => b.scheduledAt - a.scheduledAt);
    if (candidates[0]) due.push({ ...candidates[0], scheduledAt: new Date(candidates[0].scheduledAt).toISOString() });
  }
  return due;
}

// Delivery channels. Only 'inapp' exists. A channel name in settings with no registered adapter is
// recorded as skipped, never treated as sent. Adapters get the notification and its decrypted payload.
export class Notifier {
  constructor(adapters = {}) { this.adapters = { inapp: { deliver: async () => ({ ok: true }) }, ...adapters }; }
  async deliver(channels, notification, payload) {
    const results = {};
    for (const name of channels) {
      const a = this.adapters[name];
      if (!a) { results[name] = 'skipped:no-adapter'; continue; }
      try { const r = await a.deliver(notification, payload); results[name] = r && r.ok ? 'delivered' : 'failed'; }
      catch { results[name] = 'failed'; }
    }
    return results;
  }
}

const seal = (box, dek, payload) => box.encrypt(dek, JSON.stringify(payload));
const open = (box, dek, enc) => JSON.parse(box.decrypt(dek, enc));

// Run whatever is due for ONE user. Safe to call on every visit: runs are claimed per (user, key).
export async function runDueForUser({ store, box, userId, now = new Date(), notifier = new Notifier(), build }) {
  const [settingsDoc] = await store.findBy('cycleSettings', { userId });
  if (!settingsDoc || !settingsDoc.enabled) return { ran: [], skipped: 'disabled' };
  const user = await store.get('users', userId); if (!user?.wrappedDek) return { ran: [], skipped: 'no-key' };
  const dek = box.unwrapDek(user.wrappedDek);
  const prior = await store.findBy('cycleRuns', { userId });
  const doneKeys = new Set(prior.filter(r => r.status === 'done' || (r.status === 'failed' && r.attempts >= MAX_ATTEMPTS)).map(r => r.key));
  const ran = [], nowMs = now.getTime();
  for (const due of dueCycles({ settings: settingsDoc, now, doneKeys })) {
    const old = prior.find(r => r.key === due.key);
    if (old) {
      const waiting = old.status === 'failed' && Date.parse(old.nextRetryAt || 0) > nowMs;
      const live = old.status === 'running' && nowMs - Date.parse(old.startedAt) < STALE_RUNNING_MS;
      if (waiting || live) continue;
    }
    const attempts = (old?.attempts || 0) + 1;
    const startedAt = now.toISOString();
    let run;
    if (old) run = await store.update('cycleRuns', old.id, { status: 'running', attempts, startedAt });
    else {
      const [doc, created] = await store.insertOnce('cycleRuns', { userId, key: due.key }, { id: crypto.randomUUID(), userId, key: due.key, cycle: due.cycle, status: 'running', attempts, startedAt });
      if (!created) continue;            // another request claimed it first
      run = doc;
    }
    try {
      const content = await build({ userId, cycle: due.cycle, now, scheduledAt: due.scheduledAt });
      const payload = { cycle: due.cycle, scheduledAt: due.scheduledAt, preparedAt: now.toISOString(), content };
      const note = { id: crypto.randomUUID(), userId, cycle: due.cycle, key: due.key, createdAt: now.toISOString(), read: false, encPayload: seal(box, dek, payload) };
      const [saved, created] = await store.insertOnce('notifications', { userId, key: due.key }, note);
      const channels = await notifier.deliver(settingsDoc.channels || ['inapp'], saved, payload);
      await store.update('cycleRuns', run.id, { status: 'done', finishedAt: new Date().toISOString(), channels, notificationId: saved.id });
      ran.push({ cycle: due.cycle, key: due.key, created, channels });
    } catch (err) {
      await store.update('cycleRuns', run.id, { status: 'failed', finishedAt: new Date().toISOString(), nextRetryAt: new Date(nowMs + RETRY_MINUTES * 60000).toISOString(), error: 'build or delivery failed' });
      ran.push({ cycle: due.cycle, key: due.key, failed: true, attempts });
    }
  }
  return { ran };
}

export async function runDueForAll({ store, box, now = new Date(), notifier, build }) {
  const out = [];
  for (const s of await store.findBy('cycleSettings', { enabled: true })) out.push({ userId: s.userId, ...(await runDueForUser({ store, box, userId: s.userId, now, notifier, build })) });
  return out;
}

export async function listNotifications({ store, box, userId, limit = 50 }) {
  const user = await store.get('users', userId); if (!user?.wrappedDek) return [];
  const dek = box.unwrapDek(user.wrappedDek);
  const rows = (await store.findBy('notifications', { userId })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  return rows.map(n => { let payload = null; try { payload = open(box, dek, n.encPayload); } catch {} return { id: n.id, cycle: n.cycle, createdAt: n.createdAt, read: n.read, payload }; });
}

export async function markRead({ store, userId, id }) {
  const n = await store.get('notifications', id);
  if (!n || n.userId !== userId) return null;
  return store.update('notifications', id, { read: true });
}
