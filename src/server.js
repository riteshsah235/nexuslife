// NexusLife private MVP server (Node >= 22). PostgreSQL uses the pg driver.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { loadConfig, randomId } from './config.js';
import { Store } from './store.js';
import { connectPgStore } from './pgStore.js';
import { safeEqual, readCookie, validWriteRequest, validOAuthState, validateLiveConfig, verifyGoogleIdToken } from './security.js';
import { CryptoBox, hmacSign } from './cryptoBox.js';
import { AuditLog } from './audit.js';
import { runEvent, resumeRuns, executeApproval, recoverInterruptedActions } from './orchestrator.js';
import { demoEvents, demoBusy } from './demoData.js';
import * as oauth from './google/oauth.js';
import * as gmail from './google/gmail.js';
import * as calendar from './google/calendar.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon' };

const config = loadConfig();
// PostgreSQL initialization and hosted restart acceptance are required for live mode.
const store = config.databaseUrl ? await connectPgStore(config.databaseUrl) : new Store(config.dataDir);
config.durableStoreReady = Boolean(config.databaseUrl && typeof store.close === 'function');
validateLiveConfig(config);
if (!config.sessionSecret) {
  config.sessionSecret = crypto.randomBytes(32).toString('hex');
  console.warn('[nexuslife] SESSION_SECRET not set; using an ephemeral secret (sessions reset on restart).');
}
const box = new CryptoBox(config.masterKey);
if (box.ephemeral) console.warn('[nexuslife] MASTER_KEY not set; using an ephemeral key (encrypted data will not survive restart).');
const audit = new AuditLog(store);

const DEMO_USER = 'demo-user';

// ---------- helpers ----------

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {data += c;if (data.length > 1e6) req.destroy();});
    req.on('end', () => {try {resolve(data ? JSON.parse(data) : {});} catch (e) {reject(e);}});
    req.on('error', reject);
  });
}

async function getSession(req) {
  const cookie = req.headers.cookie || '';
  const m = cookie.match(/(?:^|;\s*)nl_session=([A-Za-z0-9_\-.]+)/);
  if (!m) return null;
  const [id, sig] = m[1].split('.');
  if (!id || !sig || !safeEqual(hmacSign(config.sessionSecret, id), sig)) return null;
  const session = await store.get('sessions', id);
  const age = session ? Date.now() - Date.parse(session.createdAt) : NaN;
  if (!session || !Number.isFinite(age) || age < 0 || age > 604800000) return null;
  if (config.mode() === 'live' && session.userId === DEMO_USER) return null;
  return session;
}

async function setSession(res, userId) {
  const id = randomId('sess_').replaceAll('-', '');
  await store.insert('sessions', { id, userId, createdAt: new Date().toISOString() });
  const secure = config.nodeEnv === 'production' ? '; Secure' : '';
  res.setHeader('set-cookie', `nl_session=${id}.${hmacSign(config.sessionSecret, id)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${secure}`);
}

async function requireSession(req, res) {
  const session = await getSession(req);
  if (!session) {json(res, 401, { error: 'not signed in' });return null;}
  return session;
}

async function currentUser(req) {
  const session = await getSession(req);
  return session ? session.userId : null;
}

// ---------- Google connection (live mode) ----------

async function userDek(userId) {
  const user = await store.get('users', userId);
  if (!user) return null;
  return box.unwrapDek(user.wrappedDek);
}

async function liveAccessToken(userId) {
  const conn = await store.findOne('connections', (c) => c.userId === userId && c.provider === 'google' && c.status === 'active');
  if (!conn) return null;
  const dek = await userDek(userId);
  const refreshToken = box.decrypt(dek, conn.encRefreshToken);
  if (conn.accessTokenExpiresAt && Date.parse(conn.accessTokenExpiresAt) > Date.now() + 60000 && conn.encAccessToken) {
    return box.decrypt(dek, conn.encAccessToken);
  }
  const refreshed = await oauth.refreshAccessToken({ config, refreshToken });
  await store.update('connections', conn.id, {
    encAccessToken: box.encrypt(dek, refreshed.access_token),
    accessTokenExpiresAt: new Date(Date.now() + (refreshed.expires_in || 3600) * 1000).toISOString()
  });
  return refreshed.access_token;
}

const services = {
  async getBusy(event) {
    if (config.mode() === 'demo') return demoBusy();
    if (event.demo) throw new Error('Sample event cannot use live services');
    if (!config.enableCalendar) throw new Error('Calendar is not connected for this trial');
    const token = await liveAccessToken(event.userId);
    if (!token) throw new Error('No active Google connection for calendar verification');
    const now = Date.now();
    return calendar.listBusy(token, { timeMin: new Date(now).toISOString(), timeMax: new Date(now + 7 * 86400000).toISOString() });
  },
  async createDraft(userId, draft, event) {
    if (!config.enableDrafts) throw new Error('Gmail draft writing is not connected for this trial');
    const token = await liveAccessToken(userId);
    if (!token) throw new Error('no active Google connection');
    return gmail.createDraft(token, { to: draft.to, subject: draft.subject, bodyText: draft.bodyText, threadId: event?.threadId });
  }
};

async function syncGmail(userId) {
  const token = await liveAccessToken(userId);
  if (!token) return { synced: 0, reason: 'no connection' };
  const ids = await gmail.listMessageIds(token, { maxResults: 10 });
  let synced = 0;
  for (const id of ids) {
    const existing = await store.findOne('events', (e) => e.userId === userId && e.externalId === id);
    if (existing) continue; // idempotent: one run per message id
    const msg = await gmail.getMessage(token, id);
    const fromMatch = msg.from.match(/^(.*?)\s*<([^>]+)>$/);
    const [event, created] = await store.insertOnce('events', { userId, externalId: msg.id }, {
      id: randomId('evt-'),
      userId,
      source: 'gmail',
      externalId: msg.id,
      threadId: msg.threadId,
      from: fromMatch ? fromMatch[2] : msg.from,
      fromName: fromMatch ? fromMatch[1].replace(/"/g, '') : msg.from,
      participants: [fromMatch ? fromMatch[2] : msg.from],
      subject: msg.subject,
      date: msg.date,
      snippet: msg.snippet,
      bodyText: msg.bodyText,
      attachments: msg.attachments,
      receivedAt: new Date().toISOString(),
      status: 'new'
    });
    if (!created) continue;
    await audit.append(userId, 'gmail.message.ingested', { externalId: msg.id, subject: (msg.subject || '').slice(0, 120) });
    await runEvent({ store, audit, config, services, event });
    synced += 1;
  }
  return { synced };
}

// ---------- routes ----------

const routes = [];
function route(method, pattern, handler) {
  const keys = [];
  const rx = new RegExp('^' + pattern.replace(/:[^/]+/g, (m) => {keys.push(m.slice(1));return '([^/]+)';}) + '$');
  routes.push({ method, rx, keys, handler });
}

route('GET', '/health', (req, res) => json(res, 200, { ok: true, mode: config.mode() }));

route('GET', '/api/status', async (req, res) => {
  const userId = await currentUser(req);
  const conn = userId ? await store.findOne('connections', (c) => c.userId === userId && c.status === 'active') : null;
  json(res, 200, {
    mode: config.mode(),
    signedIn: Boolean(userId),
    demo: config.mode() === 'demo',
    googleConfigured: config.googleConfigured,
    connection: conn ? { provider: conn.provider, email: conn.email, scopes: conn.scopes } : null,
    sendEnabled: config.sendEnabled,
    draftsEnabled: config.enableDrafts,
    calendarEnabled: config.enableCalendar,
    llmProvider: config.anthropicApiKey || config.openaiApiKey ? config.llmProvider : 'heuristic',
    undoWindowMinutes: config.undoWindowMinutes,
    audit: await audit.verify(),
    warnings: [
    ...(box.ephemeral ? ['MASTER_KEY unset: encrypted data uses an ephemeral key'] : []),
    ...(!config.googleConfigured ? ['Google OAuth not configured: running on bundled sample mail'] : [])]

  });
});

route('GET', '/api/auth/google/start', async (req, res) => {
  if (!config.googleConfigured) return json(res, 400, { error: 'Google OAuth not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (see README).' });
  const { verifier, challenge } = oauth.newPkce();
  const state = crypto.randomBytes(16).toString('base64url');
  const browserBinding = crypto.randomBytes(32).toString('base64url');
  const nonce = crypto.randomBytes(32).toString('base64url');
  await store.insert('oauthStates', { id: state, verifier, browserBinding, nonce, createdAt: new Date().toISOString() });
  res.setHeader('set-cookie', `nl_oauth=${browserBinding}; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=600${config.nodeEnv === 'production' ? '; Secure' : ''}`);
  const redirectUri = `${config.baseUrl}/api/auth/google/callback`;
  res.writeHead(302, { location: oauth.authUrl({ config, redirectUri, state, challenge, nonce }) });
  res.end();
});

route('GET', '/api/auth/google/callback', async (req, res, params, url) => {
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) return json(res, 400, { error: 'invalid OAuth callback' });
  const saved = await store.mutate(async tx => {
    const candidate = await tx.get('oauthStates', state);
    if (!validOAuthState(candidate, readCookie(req, 'nl_oauth'))) return null;
    await tx.remove('oauthStates', item => item.id === state);
    return candidate;
  });
  if (!saved) return json(res, 400, { error: 'invalid OAuth callback' });
  try {
    const redirectUri = `${config.baseUrl}/api/auth/google/callback`;
    const tokens = await oauth.exchangeCode({ config, code, redirectUri, verifier: saved.verifier });
    if (!tokens.refresh_token) {
      return json(res, 400, { error: 'Google did not return a refresh token. Revoke app access in your Google account and sign in again.' });
    }
    const keyRes = await fetch('https://www.googleapis.com/oauth2/v3/certs', { signal: AbortSignal.timeout(15000) });
    if (!keyRes.ok) throw new Error('Google identity keys unavailable');
    const { keys } = await keyRes.json();
    const idClaims = verifyGoogleIdToken(tokens.id_token, { clientId: config.googleClientId, nonce: saved.nonce, keys });
    if (idClaims.email.toLowerCase() !== config.allowedGoogleEmail) return json(res, 403, { error: 'This Google account is not allowed' });
    const userId = 'user-' + idClaims.sub;
    await store.mutate(async tx => {
      const existingUser = await tx.get('users', userId);
      const dek = existingUser ? box.unwrapDek(existingUser.wrappedDek) : box.generateDek();
      await tx.upsertBy('users', { id: userId }, {
        id: userId, email: idClaims.email || '', name: idClaims.name || '',
        wrappedDek: box.wrapDek(dek), trustMode: 'A',
        createdAt: existingUser?.createdAt || new Date().toISOString()
      });
      await tx.upsertBy('connections', { userId, provider: 'google' }, {
        id: randomId('conn-'), userId, provider: 'google', email: idClaims.email || '',
        scopes: (tokens.scope || '').split(' ').filter(Boolean),
        encRefreshToken: box.encrypt(dek, tokens.refresh_token),
        encAccessToken: box.encrypt(dek, tokens.access_token),
        accessTokenExpiresAt: new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString(),
        status: 'active', createdAt: new Date().toISOString()
      });
      const { defaultDelegations } = await import('./policy.js');
      await tx.insertOnce('delegations', { userId }, { id: randomId('del-'), userId, levels: defaultDelegations() });
      await new AuditLog(tx)._append(userId, 'google.connected', { email: idClaims.email || '', scopes: tokens.scope || '' });
    });
    await setSession(res, userId);
    res.writeHead(302, { location: '/' });
    res.end();
  } catch (err) {
    json(res, 500, { error: String(err.message || err) });
  }
});

route('POST', '/api/demo/start', async (req, res) => {
  if (config.mode() !== 'demo') return json(res, 400, { error: 'demo ingest is only available without Google credentials' });
  await setSession(res, DEMO_USER);
  const { defaultDelegations } = await import('./policy.js');
  await store.insertOnce('users', { id: DEMO_USER }, { id: DEMO_USER, email: 'demo@nexuslife.local', name: 'Demo User', wrappedDek: box.wrapDek(box.generateDek()), trustMode: 'A', createdAt: new Date().toISOString() });
  await store.insertOnce('delegations', { userId: DEMO_USER }, { id: randomId('del-'), userId: DEMO_USER, levels: defaultDelegations() });
  json(res, 200, { ok: true, userId: DEMO_USER });
});

route('POST', '/api/demo/ingest', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  if (config.mode() !== 'demo') return json(res, 400, { error: 'demo ingest is only available without Google credentials' });
  let added = 0;
  for (const evt of demoEvents(session.userId)) {
    const [, created] = await store.insertOnce('events', { userId: session.userId, externalId: evt.externalId }, { ...evt, userId: session.userId });
    if (created) {
      await audit.append(session.userId, 'demo.message.ingested', { externalId: evt.externalId, subject: evt.subject.slice(0, 120) });
      await runEvent({ store, audit, config, services, event: await store.findOne('events', (e) => e.externalId === evt.externalId && e.userId === session.userId) });
      added += 1;
    }
  }
  json(res, 200, { ok: true, ingested: added });
});

route('POST', '/api/sync', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  if (config.mode() !== 'live') return json(res, 400, { error: 'live sync needs Google OAuth; use /api/demo/ingest in demo mode' });
  try {
    json(res, 200, { ok: true, ...(await syncGmail(session.userId)) });
  } catch (err) {
    json(res, 502, { error: String(err.message || err) });
  }
});

route('GET', '/api/approvals', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const cards = (await store.find('approvals', (a) => a.userId === session.userId)).
  sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  json(res, 200, { approvals: cards });
});

route('POST', '/api/approvals/:id/approve', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const card = await store.get('approvals', req.params.id);
  if (!card || card.userId !== session.userId) return json(res, 404, { error: 'not found' });
  const body = await readBody(req).catch(() => ({}));
  const editedDraft = body.draft && typeof body.draft.bodyText === 'string' ?
  { ...card.draft, subject: String(body.draft.subject || card.draft.subject).slice(0, 200), bodyText: body.draft.bodyText.slice(0, 4000) } :
  undefined;
  try {
    const updated = await executeApproval({ store, audit, config, services, cardId: card.id, approvedBy: session.userId, editedDraft });
    await audit.append(session.userId, 'approval.approved', { approvalId: card.id, edited: Boolean(editedDraft) });
    json(res, 200, { ok: true, approval: updated });
  } catch (err) {
    json(res, 500, { error: String(err.message || err) });
  }
});

route('POST', '/api/approvals/:id/reject', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const card = await store.get('approvals', req.params.id);
  if (!card || card.userId !== session.userId) return json(res, 404, { error: 'not found' });
  const updated = await store.mutate(async tx => {
    const fresh = await tx.get('approvals', card.id);
    if (fresh.status !== 'pending') throw new Error('Only pending approvals can be rejected');
    const result = await tx.update('approvals', card.id, { status: 'rejected', rejectedAt: new Date().toISOString() });
    await tx.update('runs', card.runId, { state: 'done' });
    await new AuditLog(tx)._append(session.userId, 'approval.rejected', { approvalId: card.id });
    return result;
  });
  json(res, 200, { ok: true, approval: updated });
});

route('GET', '/api/events', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const events = (await store.find('events', (e) => e.userId === session.userId)).
  map(({ bodyText, ...e }) => ({ ...e, hasBody: Boolean(bodyText) })).
  sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  json(res, 200, { events });
});

route('GET', '/api/runs', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const runs = (await store.find('runs', (r) => r.userId === session.userId)).
  sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  json(res, 200, { runs });
});

route('GET', '/api/audit', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const entries = (await store.all('audit')).filter((a) => a.userId === session.userId || a.userId === 'system');
  json(res, 200, { verification: await audit.verify(), entries: entries.slice(-200).reverse() });
});

route('GET', '/api/delegations', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const del = await store.findOne('delegations', (d) => d.userId === session.userId);
  json(res, 200, { levels: del ? del.levels : {} });
});

route('PUT', '/api/delegations', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const body = await readBody(req).catch(() => ({}));
  const { ACTION_TYPES, LEVELS } = await import('./policy.js');
  const levels = body.levels || {};
  for (const [type, level] of Object.entries(levels)) {
    const meta = ACTION_TYPES[type];
    if (!meta || !LEVELS.includes(level)) return json(res, 400, { error: `invalid delegation: ${type}=${level}` });
    if (LEVELS.indexOf(level) > LEVELS.indexOf(meta.maxLevel)) {
      return json(res, 400, { error: `${meta.label} cannot exceed ${meta.maxLevel}` });
    }
  }
  await store.upsertBy('delegations', { userId: session.userId }, { id: randomId('del-'), userId: session.userId, levels });
  await audit.append(session.userId, 'delegations.updated', { levels });
  json(res, 200, { ok: true, levels });
});

route('GET', '/api/memories', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const dek = await userDek(session.userId);
  const memories = (await store.find('memories', (m) => m.userId === session.userId)).map((m) => ({
    ...m,
    text: dek ? box.decrypt(dek, m.encText) : m.encText,
    encText: undefined
  }));
  json(res, 200, { memories });
});

route('POST', '/api/memories', async (req, res) => {
  if (config.mode() === 'demo') return json(res, 400, { error: 'Personal memory entry is disabled in the shared sample-data demo' });
  const session = await requireSession(req, res);if (!session) return;
  const body = await readBody(req).catch(() => ({}));
  const text = String(body.text || '').trim().slice(0, 1000);
  if (!text) return json(res, 400, { error: 'text required' });
  const dek = await userDek(session.userId);
  const mem = await store.insert('memories', {
    id: randomId('mem-'),
    userId: session.userId,
    encText: dek ? box.encrypt(dek, text) : text,
    source: 'user',
    editable: true,
    createdAt: new Date().toISOString()
  });
  await audit.append(session.userId, 'memory.created', { memoryId: mem.id });
  json(res, 200, { ok: true, memory: { ...mem, text, encText: undefined } });
});

route('DELETE', '/api/memories/:id', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const removed = await store.remove('memories', (m) => m.id === req.params.id && m.userId === session.userId);
  if (removed) await audit.append(session.userId, 'memory.deleted', { memoryId: req.params.id });
  json(res, 200, { ok: removed > 0 });
});

route('POST', '/api/killswitch', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const userId = session.userId;
  const conn = await store.findOne('connections', (c) => c.userId === userId && c.status === 'active');
  if (conn) {
    const dek = await userDek(userId);
    try {await oauth.revokeToken(box.decrypt(dek, conn.encRefreshToken));} catch {/* best effort */}
  }
  await store.remove('connections', (c) => c.userId === userId);
  await store.remove('actions', (a) => a.userId === userId && a.status === 'queued');
  await store.remove('oauthStates', () => true);
  await audit.append(userId, 'killswitch.activated', { revokedConnection: Boolean(conn) });
  json(res, 200, { ok: true, note: 'Google tokens revoked, connection removed, queued actions cancelled. Audit trail preserved.' });
});

route('POST', '/api/logout', async (req, res) => {
  const session = await getSession(req);
  if (session) await store.remove('sessions', (s) => s.id === session.id);
  res.setHeader('set-cookie', 'nl_session=; HttpOnly; Path=/; Max-Age=0');
  json(res, 200, { ok: true });
});

// ---------- static + boot ----------

function serveStatic(req, res, pathname) {
  let file = pathname === '/' ? 'index.html' : pathname.slice(1);
  file = path.normalize(file);
  const full = path.join(PUBLIC_DIR, file);
  if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('not found');
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, config.baseUrl);
  const pathname = url.pathname;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !validWriteRequest(req, config.baseUrl)) {
    return json(res, 403, { error: 'Same-origin application request required' });
  }
  for (const r of routes) {
    const m = r.method === req.method && pathname.match(r.rx);
    if (m) {
      req.params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      try {
        return await r.handler(req, res, req.params, url);
      } catch (err) {
        return json(res, 500, { error: String(err.message || err) });
      }
    }
  }
  if (req.method === 'GET') return serveStatic(req, res, pathname);
  json(res, 404, { error: 'not found' });
});

async function boot() {
  await recoverInterruptedActions({ store });
  const resumed = await resumeRuns({ store, audit, config, services });
  if (resumed) console.log(`[nexuslife] resumed ${resumed} interrupted run(s)`);
  server.listen(config.port, () => {
    console.log(`[nexuslife] ${config.mode()} mode on http://localhost:${config.port}`);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  boot();
}

export { server, store, audit, config, services, boot };
