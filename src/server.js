// NexusLife private MVP server (Node >= 22). PostgreSQL uses the pg driver.

import http from 'node:http';
import {createMaintenanceRuntime} from './maintenanceRuntime.js';
import {MaintenanceFenced} from './maintenanceGate.js';
import {createStartupRecovery} from './startupRecovery.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {persistIngress,reconcileIngress} from './ingress.js';
import { loadConfig, randomId } from './config.js';
import { Store } from './store.js';
import { connectPgStore } from './pgStore.js';
import {delegationChange,hasFreshStepUp} from './delegationChange.js';
import { safeEqual, readCookie, validWriteRequest, validOAuthState, validateLiveConfig, verifyGoogleIdToken } from './security.js';
import { CryptoBox, hmacSign } from './cryptoBox.js';
import { AuditLog } from './audit.js';
import { runEvent, executeApproval, recoverInterruptedActions } from './orchestrator.js';
import { demoEvents, demoBusy } from './demoData.js';
import * as oauth from './google/oauth.js';
import * as gmail from './google/gmail.js';
import * as calendar from './google/calendar.js';
import { authenticateFirebase } from './firebaseAuth.js';
import { clientAddress, logError, BodyTooLarge } from './ops.js';

import{traceService,workflowServiceStatus}from'./networkTrace.js';
import {createInferenceMeter,tokenAllowanceStatus,workflowInferenceStatus,quotaAlerts} from './inferenceMeter.js';
import { inferenceBudgetStatus } from './inferenceBudget.js';
import { Notifier, normalizeSettings, runDueForUser, runDueForAll, listNotifications, markRead } from './cycles.js';
import { createProcessing } from './processing.js';
import { inferenceReady } from './llm/provider.js';

import { extractStructured, setLocalTimezone } from './reader.js';
import { parseIcsBusy, MAX_ICS_CHARS } from './ics.js';
import { draftReply } from './drafter.js';
import {messageChecklist} from './messageChecklist.js';
import { searchKnowledge } from './knowledge.js';
import {synthesizeKnowledge} from './knowledgeSynthesis.js';
import { triageInbox } from './triage.js';
import { deriveTasks, briefAvailability, buildBrief } from './tasks.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest':'application/manifest+json', '.json': 'application/json', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };

const config = loadConfig();
setLocalTimezone(config.userTimezone);
// PostgreSQL initialization and hosted restart acceptance are required for live mode.
const rawStore = config.databaseUrl ? await connectPgStore(config.databaseUrl) : new Store(config.dataDir);
config.durableStoreReady = Boolean(config.databaseUrl && typeof rawStore.close === 'function');
validateLiveConfig(config);
const maintenanceRuntime=createMaintenanceRuntime(rawStore);
const store=maintenanceRuntime.store;
if (!config.sessionSecret) {
  config.sessionSecret = crypto.randomBytes(32).toString('hex');
  console.warn('[nexuslife] SESSION_SECRET not set; using an ephemeral secret (sessions reset on restart).');
}
const box = new CryptoBox(config.masterKey);
if (box.ephemeral) console.warn('[nexuslife] MASTER_KEY not set; using an ephemeral key (encrypted data will not survive restart).');
const audit = new AuditLog(store);
const{createRetrievalCache}=await import('./retrievalCache.js');
const retrievalCache=createRetrievalCache({box});

const DEMO_USER = 'demo-user';

// ---------- helpers ----------

// Only sent when the app's public address is https, so local http runs are unaffected.
export function hstsHeader(baseUrl) {
  return /^https:\/\//i.test(String(baseUrl || '')) ? { 'strict-transport-security': 'max-age=31536000' } : {};
}

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    ...hstsHeader(config.baseUrl)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let tooLarge = false;
    req.on('data', (c) => {if (tooLarge) return;data += c;if (data.length > 1e6) {tooLarge = true;data = '';reject(new BodyTooLarge());}});
    req.on('end', () => {if (tooLarge) return;try {resolve(data ? JSON.parse(data) : {});} catch (e) {reject(e);}});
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
  if (session?.expiresAt && Date.parse(session.expiresAt) <= Date.now()) return null;
  if (!session || !Number.isFinite(age) || age < 0 || age > 604800000) return null;
  if (config.mode() === 'live' && session.userId === DEMO_USER) return null;
  return session;
}

async function setSession(res, userId, lifetime = 604800000, stepUpAt=null) {
  const id = randomId('sess_').replaceAll('-', '');
  await store.insert('sessions', { id, userId, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + lifetime).toISOString(),...(stepUpAt?{stepUpAt}:{}) });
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
  const conn = (await store.findBy('connections', { userId, provider: 'google', status: 'active' }))[0];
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

const CALENDAR_FILE_MAX_AGE_MS = 3 * 86400000;

// Busy ranges the user imported from an .ics file. Stored encrypted per workspace.
async function importedCalendar(userId, nowMs = Date.now()) {
  const doc = (await store.findBy('calendar', { userId }))[0];
  if (!doc) return null;
  const dek = await userDek(userId);
  if (!dek) return null;
  let busy;
  try { busy = JSON.parse(box.decrypt(dek, doc.encBusy)); } catch { return null; }
  const age = nowMs - Date.parse(doc.importedAt);
  const fresh = age >= 0 && age <= CALENDAR_FILE_MAX_AGE_MS && nowMs + 7 * 86400000 <= Date.parse(doc.windowEnd);
  return { doc, busy, fresh };
}

// Live Calendar needs the operator flag AND the owner's actual Google grant.
async function liveCalendarGranted(userId) {
  if (!config.enableCalendar) return false;
  const conn = (await store.findBy('connections', { userId, provider: 'google', status: 'active' }))[0];
  return Boolean(conn?.scopes?.includes(calendar.CALENDAR_SCOPE));
}

const services = {
  async calendarStatus(event) {
    if (config.mode() === 'demo') return { available: true, label: 'sample busy data', source: 'sample', complete: true };
    if (event.demo) return { available: false, source: 'none', complete: true };
    if (await liveCalendarGranted(event.userId)) return { available: true, label: 'your live Google Calendar (free/busy only)', source: 'google', complete: true };
    const imported = await importedCalendar(event.userId);
    if (!imported || !imported.fresh) return { available: false, source: 'none', complete: true };
    const when = imported.doc.importedAt.slice(0, 10);
    return {
      available: true, source: 'file', complete: imported.doc.complete,
      label: `the calendar file you imported on ${when} (not live)`,
      note: imported.doc.complete ? `file imported ${when}` : `${imported.doc.stats.unsupportedRecurring + imported.doc.stats.unreadable} calendar item(s) could not be fully read`
    };
  },
  async getBusy(event) {
    if (config.mode() === 'demo') return demoBusy();
    if (event.demo) throw new Error('Sample event cannot use live services');
    if (!(await liveCalendarGranted(event.userId))) {
      const imported = await importedCalendar(event.userId);
      if (imported?.fresh) return imported.busy;
      throw new Error('No current calendar data for this workspace');
    }
    const token = await liveAccessToken(event.userId);
    if (!token) throw new Error('No active Google connection for calendar verification');
    const now = Date.now();
    return traceService({store,userId:event.userId,service:'calendar-freebusy',work:()=>calendar.listBusy(token, { timeMin: new Date(now).toISOString(), timeMax: new Date(now + 7 * 86400000).toISOString() })});
  },
  async createDraft(userId, draft, event) {
    if (!config.enableDrafts) throw new Error('Gmail draft writing is not connected for this trial');
    const token = await liveAccessToken(userId);
    if (!token) throw new Error('no active Google connection');
    return gmail.createDraft(token, { to: draft.to, subject: draft.subject, bodyText: draft.bodyText, threadId: event?.threadId });
  }
};

async function syncGmail(userId,jobContext) {
  const token = await liveAccessToken(userId);
  if (!token) throw new Error('Connect Gmail before syncing your inbox');
  const recovery=await reconcileIngress({store,userId,jobContext,batchOffset:config.tzOffsetMinutes});
  const ids = await gmail.listMessageIds(token, { maxResults: 10 });
  let synced = 0;const attachmentBudget={remaining:2};let pdfReviews=0;
  for (const id of ids) {
    const existing = (await store.findBy('events', { userId, externalId: id }))[0];
    if(existing)continue;
    const msg=await gmail.getMessage(token,id);
    const result=await persistIngress({store,userId,message:msg,jobContext,batchOffset:config.tzOffsetMinutes});
    if(result.created){
      synced++;
      if((await processing.settings(userId)).attachmentsEnabled){
        const {processNewAttachments}=await import('./attachmentPipeline.js');
        const event=await store.get('events',result.eventId);
        const tokenForPdf=async()=>{
          const t=await liveAccessToken(userId);
          const conn=(await store.findBy('connections',{userId,provider:'google',status:'active'}))[0];
          if(!t||!(await processing.settings(userId)).attachmentsEnabled||!conn?.scopes?.includes('https://www.googleapis.com/auth/gmail.readonly'))throw Error('Gmail PDF processing stopped');
          return t;
        };
        const r=await processNewAttachments({store,event,box,dek:await userDek(userId),budget:attachmentBudget,jobContext,
          getMessage:async mid=>gmail.getMessage(await tokenForPdf(),mid),
          getAttachment:async(mid,aid)=>gmail.getPdfAttachment(await tokenForPdf(),mid,aid)});
        pdfReviews+=r.processed;
      }
    }
  }
  return { synced,pdfReviews, reconciled:recovery.queued,window:'Latest 10 inbox messages from the past 7 days only; not complete inbox history' };
}

const processing = createProcessing({ store, audit, config, services, syncGmail, runScope:maintenanceRuntime.runJob, beforeTick:()=>startupRecovery.ensure() });

// ---------- routes ----------

const routes = [];
function route(method, pattern, handler) {
  const keys = [];
  const rx = new RegExp('^' + pattern.replace(/:[^/]+/g, (m) => {keys.push(m.slice(1));return '([^/]+)';}) + '$');
  routes.push({ method, rx, keys, handler, path: String(pattern) });
}

// Cheap liveness for Render's health check: no database call, so frequent
// checks never keep the free database awake.
const bootedAt = Date.now();
route('GET', '/health', (req, res) => json(res, 200, { ok: true, mode: config.mode(), revision: config.revision, ready: startupRecovery.isReady(), uptimeSeconds: Math.round((Date.now() - bootedAt) / 1000) }));

// On-demand database check for people, rate limited. Reports status only.
route('GET', '/health/db', async (req, res) => {
  if (limited(req, 'health-db', 6)) return json(res, 429, { ok: false, error: 'Wait a minute before checking again' });
  if (typeof rawStore.query !== 'function') return json(res, 200, { ok: true, database: 'local-demo' });
  const started = Date.now();
  try { await rawStore.query('SELECT 1'); json(res, 200, { ok: true, database: 'reachable', ms: Date.now() - started }); }
  catch (err) { logError('health.db', err); json(res, 503, { ok: false, database: 'unreachable' }); }
});

// Browser errors from NexusLife pages, logged without personal data.
route('POST', '/api/client-error', async (req, res) => {
  if (limited(req, 'client-error', 10)) return json(res, 429, { ok: false });
  const body = await readBody(req).catch(() => null);
  const page = typeof body?.page === 'string' && /^\/[a-z./-]{0,40}$/.test(body.page) ? body.page : 'unknown';
  const message = typeof body?.message === 'string' ? body.message.slice(0, 300) : 'unknown';
  const where = typeof body?.source === 'string' ? body.source.replace(/^https?:\/\/[^/]+/, '').slice(0, 80) : '';
  logError(`client ${page}`, { name: 'ClientError', message: `${message}${where ? ' @ ' + where + ':' + (Number(body?.line) || 0) : ''}` });
  res.writeHead(204, { 'cache-control': 'no-store' }); res.end();
});

route('GET', '/api/status', async (req, res) => {
  const userId = await currentUser(req);
  const conn = userId ? (await store.findBy('connections', { userId, status: 'active' }))[0] : null;
  const user = userId ? await store.get('users', userId) : null;
  json(res, 200, {
    mode: config.mode(),
    signedIn: Boolean(userId),
    user: user ? { email: user.email, name: user.name } : null,
    gmailConnectionAllowed: Boolean(user && user.id.startsWith('user-') && user.email.toLowerCase() === config.allowedGoogleEmail),
    releaseStage: 'private-testing',
    demo: config.mode() === 'demo',
    googleConfigured: config.googleConfigured,
    emailAuth: config.emailAuthEnabled ? { enabled: true, apiKey: config.firebaseApiKey } : { enabled: false },
    connection: conn ? { provider: conn.provider, email: conn.email, scopes: conn.scopes } : null,
    sendEnabled: config.sendEnabled,
    draftsEnabled: config.enableDrafts,
    calendarEnabled: config.enableCalendar,
    calendarConnected: Boolean(conn?.scopes?.includes(calendar.CALENDAR_SCOPE)) && config.enableCalendar,
    llmProvider: userId && (await processing.settings(userId)).aiEnabled && inferenceReady(config) ? 'groq' : 'heuristic',
    inferenceAvailable: inferenceReady(config),
    backgroundMode: 'awake-only',
    workflowGraph: {enabled:config.enableWorkflowGraph,version:config.enableAdaptiveWorkflow?3:config.enableParallelWorkflow?2:1,adaptiveEnabled:config.enableAdaptiveWorkflow,parallelEnabled:config.enableParallelWorkflow,readOnly:true},
    revision:config.revision,
    undoWindowMinutes: config.undoWindowMinutes,
    audit: userId ? { count: (await store.findBy('audit', { userId })).length } : null,
    warnings: [
    ...(box.ephemeral ? ['MASTER_KEY unset: encrypted data uses an ephemeral key'] : []),
    ...(!config.googleConfigured ? ['Google OAuth not configured: running on bundled sample mail'] : [])]

  });
});

function authRedirect(res, result) {
  res.writeHead(302, { location: (result.auth_error && !['session_changed','gmail_scope_missing','refresh_missing','fresh_verification_required'].includes(result.auth_error) ? '/login?' : '/workspace?') + new URLSearchParams(result).toString() });
  res.end();
}

async function beginGoogle(req, res, purpose) {
  if (!config.googleConfigured) return json(res, 503, { error: 'Google sign-in is not configured' });
  const session = await getSession(req);
  if(purpose==='stepup'&&!session)return json(res,401,{error:'Sign in before verifying again'});
  if (purpose === 'connect') {
    if (!session) return json(res, 401, { error: 'Sign in before connecting Gmail' });
    const user = await store.get('users', session.userId);
    if (!user || !user.id.startsWith('user-') || user.email.toLowerCase() !== config.allowedGoogleEmail) return authRedirect(res, { auth_error: 'gmail_testing_only' });
  }
  const { verifier, challenge } = oauth.newPkce();
  const state = crypto.randomBytes(24).toString('base64url');
  const browserBinding = crypto.randomBytes(32).toString('base64url');
  const nonce = crypto.randomBytes(32).toString('base64url');
  await store.insert('oauthStates', { id: state, verifier, browserBinding, nonce, purpose,
    userId: ['connect','stepup'].includes(purpose) ? session.userId : null,
    sessionId: ['connect','stepup'].includes(purpose) ? session.id : null, createdAt: new Date().toISOString() });
  res.setHeader('set-cookie', `nl_oauth=${browserBinding}; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=600${config.nodeEnv === 'production' ? '; Secure' : ''}`);
  const redirectUri = `${config.baseUrl}/api/auth/google/callback`;
  res.writeHead(302, { location: oauth.authUrl({ config, redirectUri, state, challenge, nonce, purpose }) });
  res.end();
}

route('GET','/api/auth/google/stepup',(req,res)=>beginGoogle(req,res,'stepup'));

// Account login requests identity only. Reading Gmail is a separate consent.
route('GET', '/api/auth/google/start', (req, res) => beginGoogle(req, res, 'login'));
route('GET', '/api/integrations/google/start', (req, res) => beginGoogle(req, res, 'connect'));

route('GET', '/api/auth/google/callback', async (req, res, params, url) => {
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const saved = state ? await store.mutate(async tx => {
    const candidate = await tx.get('oauthStates', state);
    if (!validOAuthState(candidate, readCookie(req, 'nl_oauth'))) return null;
    await tx.remove('oauthStates', item => item.id === state);
    return candidate;
  }) : null;
  if (!saved) return authRedirect(res, { auth_error: 'expired' });
  if (url.searchParams.has('error')) return authRedirect(res, { auth_error: 'cancelled' });
  if (!code || !['login', 'connect','stepup'].includes(saved.purpose)) return authRedirect(res, { auth_error: 'expired' });
  try {
    const current = await getSession(req);
    if (['connect','stepup'].includes(saved.purpose) && (!current || current.id !== saved.sessionId || current.userId !== saved.userId)) return authRedirect(res, { auth_error: 'session_changed' });
    const redirectUri = `${config.baseUrl}/api/auth/google/callback`;
    const tokens = await oauth.exchangeCode({ config, code, redirectUri, verifier: saved.verifier });
    const keyRes = await fetch('https://www.googleapis.com/oauth2/v3/certs', { signal: AbortSignal.timeout(15000) });
    if (!keyRes.ok) throw new Error('Google identity keys unavailable');
    const { keys } = await keyRes.json();
    const idClaims = verifyGoogleIdToken(tokens.id_token, { clientId: config.googleClientId, nonce: saved.nonce, keys });
    const userId = 'user-' + idClaims.sub;
    if(saved.purpose==='stepup'){
      const age=Date.now()/1000-idClaims.auth_time;
      if(userId!==saved.userId||!Number.isFinite(age)||age<0||age>300)return authRedirect(res,{auth_error:'fresh_verification_required'});
      await store.mutate(async tx=>{
        const live=await tx.get('sessions',current.id);
        if(!live||live.userId!==saved.userId||Date.parse(live.expiresAt||new Date(Date.parse(live.createdAt)+604800000).toISOString())<=Date.now())throw Error('Session changed');
        await tx.update('sessions',current.id,{stepUpAt:new Date(idClaims.auth_time*1000).toISOString()});
        await new AuditLog(tx)._append(userId,'account.step_up',{provider:'google'});
      });
      return authRedirect(res,{auth:'verified_again'});
    }
    if (saved.purpose === 'connect') {
      if (userId !== saved.userId || idClaims.email.toLowerCase() !== config.allowedGoogleEmail) return authRedirect(res, { auth_error: 'account_mismatch' });
      const granted = (tokens.scope || '').split(' ').filter(Boolean);
      if (!granted.includes('https://www.googleapis.com/auth/gmail.readonly')) return authRedirect(res, { auth_error: 'gmail_scope_missing' });
      // Preserve an existing working grant when Google omits refresh_token.
      const existing = (await store.findBy('connections', { userId, provider: 'google', status: 'active' }))[0];
      if (!tokens.refresh_token && !existing?.encRefreshToken) return authRedirect(res, { auth_error: 'refresh_missing' });
    }
    await store.mutate(async tx => {
      const existingUser = await tx.get('users', userId);
      const dek = existingUser ? box.unwrapDek(existingUser.wrappedDek) : box.generateDek();
      await tx.upsertBy('users', { id: userId }, {
        id: userId, email: idClaims.email, name: idClaims.name || '', emailVerified: true,
        wrappedDek: box.wrapDek(dek), trustMode: existingUser?.trustMode || 'A',
        createdAt: existingUser?.createdAt || new Date().toISOString(), lastLoginAt: new Date().toISOString()
      });
      if (saved.purpose === 'connect') {
        const existing = (await tx.findBy('connections', { userId, provider: 'google', status: 'active' }))[0];
        await tx.upsertBy('connections', { userId, provider: 'google' }, {
          id: randomId('conn-'), userId, provider: 'google', email: idClaims.email,
          scopes: (tokens.scope || '').split(' ').filter(Boolean),
          encRefreshToken: tokens.refresh_token ? box.encrypt(dek, tokens.refresh_token) : existing.encRefreshToken,
          encAccessToken: box.encrypt(dek, tokens.access_token),
          accessTokenExpiresAt: new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString(),
          status: 'active', createdAt: existing?.createdAt || new Date().toISOString()
        });
      }
      const { defaultDelegations } = await import('./policy.js');
      await tx.insertOnce('delegations', { userId }, { id: randomId('del-'), userId, levels: defaultDelegations() });
      await new AuditLog(tx)._append(userId, saved.purpose === 'connect' ? 'google.connected' : 'account.signed_in', { email: idClaims.email });
    });
    if (current) await store.remove('sessions', item => item.id === current.id);
    await setSession(res, userId);
    authRedirect(res, { auth: saved.purpose === 'connect' ? 'gmail_connected' : 'signed_in' });
  } catch (err) {
    if(err instanceof MaintenanceFenced)throw err;
    // Never expose provider internals, tokens or database errors in the browser.
    authRedirect(res, { auth_error: 'failed' });
  }
});

// Firebase owns credentials and verification mail. Passwords never reach this server.
// Identities are namespaced by provider and never merged on email alone.
route('POST', '/api/auth/email/session', async (req, res) => {
  if (!config.emailAuthEnabled) return json(res, 503, { error: 'Email login is not configured' });
  const body = await readBody(req).catch(() => ({}));
  let claims;
  try { claims = await authenticateFirebase(body.idToken, config); }
  catch { return json(res, 401, { error: 'Sign in again with a verified email address. Unverified accounts cannot open a workspace.' }); }
  const userId = 'firebase-' + claims.sub;
  const current = await getSession(req);
  await store.mutate(async tx => {
    const existing = await tx.get('users', userId);
    const dek = existing ? box.unwrapDek(existing.wrappedDek) : box.generateDek();
    await tx.upsertBy('users', { id: userId }, { id: userId, email: claims.email, name: claims.name || '', emailVerified: true, authProvider: 'firebase-password', wrappedDek: box.wrapDek(dek), trustMode: existing?.trustMode || 'A', createdAt: existing?.createdAt || new Date().toISOString(), lastLoginAt: new Date().toISOString() });
    const { defaultDelegations } = await import('./policy.js');
    await tx.insertOnce('delegations', { userId }, { id: randomId('del-'), userId, levels: defaultDelegations() });
    await new AuditLog(tx)._append(userId, 'account.signed_in', { provider: 'email-password' });
  });
  if (current) await store.remove('sessions', s => s.id === current.id);
  await setSession(res, userId, 3600000,new Date(claims.auth_time*1000).toISOString());
  json(res, 200, { ok: true });
});

// Existing provider sign-in remains the recovery route. No passkeys are enrolled
// automatically and this path cannot create or merge a workspace.
let passkeys;
async function passkeyAPI(){if(config.mode()!=='live')throw Error('Passkeys are disabled in sample mode');if(!passkeys){const{passkeyService}=await import('./passkeys.js');passkeys=passkeyService({store,audit,baseUrl:config.baseUrl});}return passkeys;}
function passkeyBinding(req){const raw=readCookie(req,'nl_passkey')||'';const[id,sig]=raw.split('.');return id&&sig&&safeEqual(hmacSign(config.sessionSecret,id),sig)?id:null;}
route('GET','/api/passkeys',async(req,res)=>{if(config.mode()!=='live')return json(res,403,{error:'Passkeys are disabled in sample mode'});const session=await requireSession(req,res);if(!session)return;json(res,200,{passkeys:await(await passkeyAPI()).list(session.userId),note:'Optional passkeys for this workspace only. Keep your original Google or verified-email sign-in for recovery. Removing a passkey revokes other app sessions, not a copied or synced passkey on your devices.'});});
for(const purpose of ['register','authenticate']){
 route('POST','/api/passkeys/'+purpose+'/options',async(req,res)=>{
  if(limited(req,'passkey',15))return json(res,429,{error:'Wait a minute before trying again'});
  const session=await getSession(req);const binding=crypto.randomBytes(32).toString('base64url');
  try{const options=await(await passkeyAPI()).begin({purpose,session,binding});res.setHeader('set-cookie',`nl_passkey=${binding}.${hmacSign(config.sessionSecret,binding)}; HttpOnly; SameSite=Strict; Path=/api/passkeys; Max-Age=300${config.nodeEnv==='production'?'; Secure':''}`);json(res,200,options);}catch(err){json(res,400,{error:err.message});}
 });
 route('POST','/api/passkeys/'+purpose+'/verify',async(req,res)=>{
  if(limited(req,'passkey',15))return json(res,429,{error:'Wait a minute before trying again'});
  const binding=passkeyBinding(req);if(!binding)return json(res,400,{error:'Passkey challenge missing. Start again'});
  const body=await readBody(req).catch(()=>null);const session=await getSession(req);let result;
  try{result=await(await passkeyAPI()).finish({purpose,session,binding,response:body});}catch{return json(res,400,{error:'Passkey challenge unavailable. Start again'});}
  if(result.error)return json(res,400,{error:result.error});
  if(purpose==='authenticate')res.setHeader('set-cookie',`nl_session=${result.sessionId}.${hmacSign(config.sessionSecret,result.sessionId)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600${config.nodeEnv==='production'?'; Secure':''}`);
  json(res,200,{ok:true});
 });
}
route('DELETE','/api/passkeys/:id',async(req,res)=>{const session=await requireSession(req,res);if(!session)return;try{const ok=await(await passkeyAPI()).remove({id:req.params.id,session});json(res,ok?200:404,{ok});}catch(err){json(res,400,{error:err.message});}});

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
  if (!(await store.findBy('connections', { userId: session.userId, status: 'active' })).length) return json(res, 400, { error: 'Connect Gmail before syncing' });
  const job = await processing.queue.enqueue(session.userId, 'sync', 'manual');
  processing.kick();
  json(res, 202, { ok: true, queued: true, jobId: job.id });
});

route('GET', '/api/processing', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  const prefs = await processing.settings(session.userId);
  const jobs = (await store.findBy('jobs', { userId: session.userId })).slice(-50).reverse()
    .map(({ id, kind, status, attempts, createdAt, startedAt, finishedAt, availableAt, error, result,batch }) => ({ id, kind, status, attempts, createdAt, startedAt, finishedAt, availableAt, error, result,batch }));
  const day=new Date().toISOString().slice(0,10),budget=await inferenceBudgetStatus(store,session.userId,day),tokenAllowance=await tokenAllowanceStatus(store,session.userId,day);
  json(res, 200, { settings: prefs, jobs,budget,tokenAllowance,quotaAlerts:quotaAlerts(budget,tokenAllowance), inferenceAvailable: inferenceReady(config),
    inferenceProvider: 'Groq', model: config.groqModel,
    limit: 'Up to 10 AI processing attempts per workspace and 40 across this private beta per UTC day. Retries count; these are attempts, not token or cost measurements. Falls back to labelled rules/templates on limits or errors.',
    schedule: 'Hourly while the server is awake. Free hosting sleeps when idle; due work catches up on wake. Not continuous monitoring.' });
});
route('PUT', '/api/processing', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  const body = await readBody(req);
  if (typeof body.autoSync !== 'boolean' || typeof body.aiEnabled !== 'boolean') return json(res, 400, { error: 'Both switches must be true or false' });
  if (body.aiEnabled && !inferenceReady(config)) return json(res, 409, { error: 'Private AI is not configured. No data was sent.' });
  if (body.autoSync && !(await store.findBy('connections', { userId: session.userId, status: 'active' })).length) return json(res, 409, { error: 'Connect Gmail read-only before enabling hourly checks' });
  const old = await processing.settings(session.userId);
  if(body.lowPriorityBatchEnabled!==undefined&&typeof body.lowPriorityBatchEnabled!=='boolean')return json(res,400,{error:'Batch switch must be true or false'});
  if(body.attachmentsEnabled!==undefined&&typeof body.attachmentsEnabled!=='boolean')return json(res,400,{error:'PDF switch must be true or false'});
  if(body.attachmentsEnabled&&!old.attachmentsEnabled&&body.attachmentConsent!=='pdf-local-v1')return json(res,400,{error:'Confirm the PDF processing notice before enabling'});
  if(body.attachmentsEnabled&&!((await store.findBy('connections',{userId:session.userId,provider:'google',status:'active'}))[0]?.scopes||[]).includes('https://www.googleapis.com/auth/gmail.readonly'))return json(res,409,{error:'Connect read-only Gmail first'});
  if (body.aiEnabled && !old.aiEnabled && body.consent !== 'groq-zdr-v1') return json(res, 400, { error: 'Confirm the Groq privacy notice before enabling AI' });
  const settings = await processing.save(session.userId, { autoSync: body.autoSync, aiEnabled: body.aiEnabled,lowPriorityBatchEnabled:body.lowPriorityBatchEnabled??old.lowPriorityBatchEnabled??false,attachmentsEnabled:body.attachmentsEnabled??old.attachmentsEnabled??false,
    ...(body.attachmentsEnabled&&!old.attachmentsEnabled?{attachmentConsentVersion:'pdf-local-v1',attachmentConsentAt:new Date().toISOString()}:{}),
    ...(body.aiEnabled && !old.aiEnabled ? { consentVersion: 'groq-zdr-v1', consentAt: new Date().toISOString() } : {}) });
  processing.kick();
  json(res, 200, { ok: true, settings });
});
// Fixed synthetic example only, never accepts arbitrary text or reads an inbox.
route('POST', '/api/processing/test', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  if (!inferenceReady(config)) return json(res, 409, { error: 'Private AI is not configured' });
  const reserved = await store.mutate(async tx => {
    const day = new Date().toISOString().slice(0,10);
    const keys = ['ai-test-global-' + day, 'ai-test-' + session.userId + '-' + day];
    const counts = await Promise.all(keys.map(id => tx.get('budgets', id)));
    if ((counts[0]?.count || 0) >= 10 || (counts[1]?.count || 0) >= 2) return false;
    for (let n = 0; n < keys.length; n++) {
      if (counts[n]) await tx.update('budgets', keys[n], { count: counts[n].count + 1 });
      else await tx.insert('budgets', { id: keys[n], count: 1 });
    }
    return true;
  });
  if (!reserved) return json(res, 429, { error: 'Sample AI check limit reached for today' });
  const scoped = { ...config, inferenceApproved: true, reserveInferenceCall:createInferenceMeter(store,session.userId) };
  const { extraction, extractor } = await extractStructured(scoped, 'Synthetic example only: Could you confirm which of the two sample colour options you prefer for the practice poster?');
  const draft = await draftReply(scoped, { extraction, conflicts: [], freeSlots: [], senderEmail: 'sample@example.invalid', senderName: 'Sample Sender', subject: 'Practice poster', userName: '' });
  if (extractor !== 'groq' || draft.generator !== 'groq') return json(res, 503, { error: 'AI check did not complete. Rules/templates are still available. Try later.' });
  await audit.append(session.userId, 'inference.synthetic_test', { provider: 'groq', model: config.groqModel });
  json(res, 200, { ok: true, synthetic: true, provider: 'groq', model: config.groqModel, summary: extraction.summary, draft });
});
route('POST', '/api/processing/:id/retry', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  const job = await processing.queue.retry(session.userId, req.params.id);
  if (!job) return json(res, 404, { error: 'Failed work not found in this workspace' });
  processing.kick();
  json(res, 202, { ok: true });
});

route('GET', '/api/approvals', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const cards = (await store.findBy('approvals', { userId: session.userId })).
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
    if(err instanceof MaintenanceFenced)throw err;
    logError('approval.approve', err);
    json(res, 500, { error: 'The approval could not be completed. Please try again.' });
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
  const events = (await store.findBy('events', { userId: session.userId })).
  map(({ bodyText, ...e }) => ({ ...e, hasBody: Boolean(bodyText) })).
  sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  json(res, 200, { events });
});

route('GET', '/api/runs', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const runs = (await store.findBy('runs', { userId: session.userId })).
  sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const telemetry=await workflowInferenceStatus(store,session.userId,runs.map(r=>r.id));
  const serviceTelemetry=await workflowServiceStatus(store,session.userId,runs.map(r=>r.id));
  json(res, 200, { runs: runs.map(({workflow,...r}) => ({...r,inference:telemetry[r.id],services:serviceTelemetry[r.id],...(workflow ? {workflow:{version:workflow.version,completed:workflow.completed,attempts:workflow.attempts,...(workflow.version===3?{plan:workflow.plan,nodes:workflow.nodes}:{})}} : {})})) });
});

route('GET', '/api/triage', async (req,res) => {
  const session=await requireSession(req,res);if(!session)return;
  const [events,runs]=await Promise.all([store.findBy('events',{userId:session.userId}),store.findBy('runs',{userId:session.userId})]);
  json(res,200,triageInbox(events,runs));
});

route('GET', '/api/tasks', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  const [events, states, runs] = await Promise.all([
    store.findBy('events', { userId: session.userId }),
    store.findBy('taskStates', { userId: session.userId }),
    store.findBy('runs', { userId: session.userId })
  ]);
  const result = deriveTasks(events, states, runs);
  json(res, 200, { ...result, note: 'Tasks are read from messages you already synced. Deadlines come from message text and are unconfirmed until you check the source. Nothing here is a commitment.' });
});

route('GET', '/api/source/:id', async (req,res) => {
  const session = await requireSession(req,res); if (!session) return;
  const event = await store.get('events',req.params.id);
  if (!event || event.userId !== session.userId) return json(res,404,{error:'not found'});
  const savedReviews=await store.findBy('attachmentReviews',{userId:session.userId,eventId:event.id});
  const dek=savedReviews.length?await userDek(session.userId):null;
  const pdfReviews=savedReviews.map(r=>({index:r.index,status:r.status,createdAt:r.createdAt,review:JSON.parse(box.decrypt(dek,r.encReview))}));
  json(res,200,{pdfReviews,subject:event.subject,from:event.from,date:event.date,demo:Boolean(event.demo),body:event.bodyText || event.snippet || '',attachments:(event.attachments||[]).map((a,index)=>({index,filename:a.filename,mimeType:a.mimeType,size:a.size,reviewable:a.mimeType==='application/pdf'&&Number.isSafeInteger(a.size)&&a.size>0&&a.size<=512000})),note:'Saved snapshot from your last sync, not a live booking, verified sender identity or current message state. Review PDF reads on demand. If automatic PDF processing is enabled in Settings, new synced PDFs may also have encrypted saved reviews below. Other attachments stay unopened.'});
});

route('POST','/api/source/:id/attachments/:index/review',async(req,res)=>{
 const session=await requireSession(req,res);if(!session)return;
 const event=await store.get('events',req.params.id);
 if(!event||event.userId!==session.userId)return json(res,404,{error:'not found'});
 if(session.userId===DEMO_USER||!/^\d{1,2}$/.test(req.params.index))return json(res,400,{error:'Unsupported attachment source'});
 if(limited(req,'attachment-pdf',3))return json(res,429,{error:'Wait a minute before reviewing another PDF'});
 const connection=(await store.findBy('connections',{userId:session.userId,provider:'google',status:'active'}))[0];
 if(!connection?.scopes?.includes('https://www.googleapis.com/auth/gmail.readonly'))return json(res,409,{error:'Connect the owning read-only Gmail account first'});
 const checkActive=async()=>{
  const fresh=await store.get('connections',connection.id),source=await store.get('events',event.id);
  if(fresh?.status!=='active'||fresh.userId!==session.userId||!fresh.scopes?.includes('https://www.googleapis.com/auth/gmail.readonly')||source?.userId!==session.userId||JSON.stringify([source.externalId,source.threadId,source.attachments])!==JSON.stringify([event.externalId,event.threadId,event.attachments]))throw Error('Attachment source or connection changed');
 };
 try{const {reviewSavedPdf}=await import('./attachmentReview.js');let token;
  const result=await reviewSavedPdf({event,userId:session.userId,index:Number(req.params.index),checkActive,getMessage:async id=>{token=await liveAccessToken(session.userId);if(!token)throw Error('Gmail connection unavailable');await checkActive();return gmail.getMessage(token,id);},getAttachment:(id,aid)=>gmail.getPdfAttachment(token,id,aid)});
  json(res,200,result);
 }catch(err){if(err instanceof MaintenanceFenced)throw err;json(res,400,{error:String(err.message||'PDF unavailable')});}
});

route('GET','/api/source/:id/checklist',async(req,res)=>{
 const session=await requireSession(req,res);if(!session)return;
 const event=await store.get('events',req.params.id);
 if(!event||event.userId!==session.userId)return json(res,404,{error:'not found'});
 json(res,200,messageChecklist(event));
});

route('GET', '/api/ledger', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  const events = await store.findBy('events', { userId: session.userId });
  const { deriveLedger } = await import('./ledger.js');
  const result = deriveLedger(events,{timezone:config.userTimezone});
  json(res, 200, { ...result, note: 'Read from messages you already synced. An amount here is text found in a message, not a verified transaction. No totals: synced mail is not a complete record of spending.' });
});

route('GET','/api/ledger/snapshots',async(req,res)=>{
 const session=await requireSession(req,res);if(!session)return;
 const {readLedgerSnapshots}=await import('./ledgerSnapshots.js');const hasRows=(await store.findBy('ledgerSnapshots',{userId:session.userId})).length>0;
 json(res,200,await readLedgerSnapshots({store,userId:session.userId,box,dek:hasRows?await userDek(session.userId):null,timezone:config.userTimezone}));
});
route('POST','/api/ledger/snapshots',async(req,res)=>{
 const session=await requireSession(req,res);if(!session)return;
 if(config.mode()!=='live'||session.userId===DEMO_USER)return json(res,403,{error:'Saving private Ledger snapshots is disabled in sample mode'});
 const body=await readBody(req).catch(()=>null);if(typeof body?.eventId!=='string'||body.eventId.length>200)return json(res,400,{error:'Choose a saved source message'});
 const dek=await userDek(session.userId);if(!dek)return json(res,409,{error:'Workspace encryption key unavailable'});
 const {ledgerSnapshot}=await import('./ledgerSnapshots.js');
 const result=await store.mutate(async tx=>{
  const event=await tx.get('events',body.eventId);if(!event||event.userId!==session.userId)return{error:'Saved source unavailable',status:404};
  let snapshot;try{snapshot=ledgerSnapshot(event,{timezone:config.userTimezone});}catch{return{error:'This saved source has no supported payment evidence or was held back',status:400};}
  const rows=await tx.findBy('ledgerSnapshots',{userId:session.userId}),previous=rows.find(r=>r.eventId===event.id);
  if(!previous&&rows.length>=100)return{error:'Limit of 100 saved snapshots reached. Delete one first.',status:409};
  const id=previous?.id||randomId('ledger-');const doc={id,userId:session.userId,eventId:event.id,encSnapshot:box.encrypt(dek,JSON.stringify(snapshot)),updatedAt:new Date().toISOString()};
  if(previous)await tx.update('ledgerSnapshots',id,doc);else await tx.insert('ledgerSnapshots',doc);
  await new AuditLog(tx)._append(session.userId,previous?'ledger.snapshot.replaced':'ledger.snapshot.saved',{snapshotId:id});return{id};
 });json(res,result.status||200,result.error?{error:result.error}:{ok:true,id:result.id});
});
route('DELETE','/api/ledger/snapshots/:id',async(req,res)=>{
 const session=await requireSession(req,res);if(!session)return;
 const ok=await store.mutate(async tx=>{const row=await tx.get('ledgerSnapshots',req.params.id);if(!row||row.userId!==session.userId)return false;await tx.remove('ledgerSnapshots',r=>r.id===row.id&&r.userId===session.userId);await new AuditLog(tx)._append(session.userId,'ledger.snapshot.deleted',{snapshotId:row.id});return true;});json(res,ok?200:404,{ok});
});

route('POST', '/api/packs/prepare', async(req,res)=>{
  const session=await requireSession(req,res);if(!session)return;
  if(session.userId===DEMO_USER)return json(res,403,{error:'Private manual input is disabled in sample mode'});
  const body=await readBody(req).catch(()=>null);
  try{const {prepareManualPack}=await import('./manualPacks.js');json(res,200,prepareManualPack(body?.kind,body?.text));}catch(err){json(res,400,{error:err.message});}
});

route('POST', '/api/knowledge/pdf', async(req,res)=>{
  const session=await requireSession(req,res);if(!session)return;
  if(session.userId===DEMO_USER)return json(res,403,{error:'Private PDF input is disabled in the shared demo'});
  if(limited(req,'pdf',3))return json(res,429,{error:'Wait a minute before processing another PDF'});
  const body=await readBody(req).catch(()=>null);
  try{const {analyzePdf}=await import('./pdf.js');json(res,200,await analyzePdf(body?.base64));}
  catch(err){json(res,400,{error:err.message});}
});

route('GET', '/api/packs', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  const { PACKS, PENDING_PACKS } = await import('./packs.js');
  const doc = (await store.findBy('packSettings', { userId: session.userId }))[0];
  const enabled = doc?.enabled || [];
  json(res, 200, {
    demo: session.userId === DEMO_USER,
    packs: PACKS.map((p) => ({ ...p, enabled: session.userId === DEMO_USER ? true : enabled.includes(p.id) })),
    pending: PENDING_PACKS
  });
});

route('PUT', '/api/packs', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  if (session.userId === DEMO_USER) return json(res, 403, { error: 'The shared sample workspace cannot keep personal pack settings. Sign in to a private workspace first.' });
  const body = await readBody(req).catch(() => null);
  const { validPackIds } = await import('./packs.js');
  if (!body || !validPackIds(body.enabled)) return json(res, 400, { error: 'enabled must be a list of known pack ids' });
  const enabled = [...new Set(body.enabled)];
  await store.upsertBy('packSettings', { userId: session.userId }, { id: `packs-${session.userId}`, userId: session.userId, enabled, updatedAt: new Date().toISOString() });
  await audit.append(session.userId, 'packs.updated', { enabled });
  json(res, 200, { ok: true, enabled });
});

route('GET', '/api/packs/output', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  const userId = session.userId;
  const { PACKS, packOutput } = await import('./packs.js');
  const [events, states, runs, settings] = await Promise.all([
    store.findBy('events', { userId }),
    store.findBy('taskStates', { userId }),
    store.findBy('runs', { userId }),
    store.findBy('packSettings', { userId })
  ]);
  // The shared demo cannot save toggles, so it previews every built pack.
  const enabled = userId === DEMO_USER ? PACKS.map((p) => p.id) : (settings[0]?.enabled || []);
  const tasksResult = deriveTasks(events, states, runs);
  const now = new Date();
  const outputs = enabled.map((id) => ({ id, name: PACKS.find((p) => p.id === id)?.name || id, output: packOutput(id, { events, tasksResult, now }) })).filter((o) => o.output);
  json(res, 200, { outputs, note: 'Pack results read only mail and tasks already in this workspace. Details found in message text are unconfirmed until you check the source.' });
});

route('POST', '/api/tasks/:id/state', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  if (session.userId === DEMO_USER) return json(res, 403, { error: 'The shared sample workspace cannot keep personal task states. Sign in to a private workspace first.' });
  const body = await readBody(req).catch(() => null);
  if (!body || !['open', 'done', 'dismissed'].includes(body.state)) return json(res, 400, { error: 'State must be open, done or dismissed' });
  const [events, states, runs] = await Promise.all([
    store.findBy('events', { userId: session.userId }),
    store.findBy('taskStates', { userId: session.userId }),
    store.findBy('runs', { userId: session.userId })
  ]);
  const task = deriveTasks(events, states, runs).tasks.find((t) => t.id === req.params.id);
  if (!task) return json(res, 404, { error: 'not found' });
  const doc = await store.upsertBy('taskStates', { userId: session.userId, taskId: task.id }, {
    id: `tstate-${session.userId}-${task.id}`, userId: session.userId, taskId: task.id,
    state: body.state, updatedAt: new Date().toISOString()
  });
  await audit.append(session.userId, 'task.state', { taskId: task.id, state: body.state });
  json(res, 200, { ok: true, taskId: task.id, state: doc.state });
});

// Scheduled morning and evening summaries. Off unless ENABLE_CYCLES=true. In-app only: no mail, push or other
// delivery adapter is registered. Content is built from the same read-only builders as /api/brief.
async function cycleContent({ userId, cycle, now }) {
  const [events, states, runs, approvals, jobs, settings] = await Promise.all(['events', 'taskStates', 'runs', 'approvals', 'jobs', 'cycleSettings'].map(n => store.findBy(n, { userId })));
  const tasksResult = deriveTasks(events, states, runs, now);
  const pending = approvals.filter(a => a.status === 'pending').map(a => ({ id: a.id, subject: a.sourceEvent?.subject || '(no subject)' }));
  const availability = { status: 'not_checked', label: 'Calendar is not read for scheduled summaries', todayBusy: [], freeToday: [] };
  const lastJob = jobs.sort((a, b) => String(b.finishedAt || '').localeCompare(String(a.finishedAt || '')))[0] || null;
  const brief = buildBrief({ tasksResult, pendingApprovals: pending, availability, lastJob, now });
  if (cycle === 'morning') return { kind: 'morning-brief', brief };
  const { buildEveningReview } = await import('./packs.js');
  return { kind: 'evening-review', review: buildEveningReview({ events, tasksResult, states, now, tzOffsetMin: settings[0]?.tzOffsetMin ?? config.tzOffsetMinutes }), brief };
}
const cycleNotifier = new Notifier();
const runCyclesFor = (userId) => runDueForUser({ store, box, userId, notifier: cycleNotifier, build: cycleContent });

route('GET', '/api/cycles/settings', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  const doc = (await store.findBy('cycleSettings', { userId: session.userId }))[0];
  json(res, 200, { available: config.enableCycles, delivery: 'in-app only', settings: normalizeSettings(doc || {}) });
});
route('PUT', '/api/cycles/settings', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  if (session.userId === DEMO_USER) return json(res, 403, { error: 'The shared sample workspace cannot keep scheduled summaries. Sign in to a private workspace first.' });
  if (!config.enableCycles) return json(res, 409, { error: 'Scheduled summaries are not switched on for this deployment.' });
  const body = await readBody(req).catch(() => null);
  let next; try { next = normalizeSettings({ ...(await store.findBy('cycleSettings', { userId: session.userId }))[0], ...(body || {}) }); } catch (e) { return json(res, 400, { error: e.message }); }
  if (next.channels.some(c => c !== 'inapp')) return json(res, 400, { error: 'Only in-app delivery is available.' });
  await store.upsertBy('cycleSettings', { userId: session.userId }, { id: `cycle-${session.userId}`, userId: session.userId, ...next, updatedAt: new Date().toISOString() });
  await audit.append(session.userId, 'cycles.updated', { enabled: next.enabled });
  json(res, 200, { ok: true, settings: next });
});
route('GET', '/api/notifications', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  if (config.enableCycles && session.userId !== DEMO_USER) await runCyclesFor(session.userId).catch(() => {});
  json(res, 200, { notifications: await listNotifications({ store, box, userId: session.userId }) });
});
route('POST', '/api/notifications/:id/read', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  const n = await markRead({ store, userId: session.userId, id: req.params.id });
  if (!n) return json(res, 404, { error: 'Notification not found' });
  json(res, 200, { ok: true });
});
// For a future outside timer. Needs ENABLE_CYCLES and a CYCLE_TICK_SECRET of 32+ characters; otherwise it is closed.
route('POST', '/api/internal/cycles/tick', async (req, res) => {
  const given = String(req.headers.authorization || '').replace(/^Bearer /, '');
  if (!config.enableCycles || config.cycleTickSecret.length < 32 || !safeEqual(given, config.cycleTickSecret)) return json(res, 404, { error: 'Not found' });
  const results = await runDueForAll({ store, box, notifier: cycleNotifier, build: cycleContent });
  json(res, 200, { ok: true, users: results.length, ran: results.reduce((n, r) => n + r.ran.filter(x => !x.failed).length, 0), failed: results.reduce((n, r) => n + r.ran.filter(x => x.failed).length, 0) });
});

route('GET', '/api/brief', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  const userId = session.userId;
  const [events, states, runs, approvals, jobs] = await Promise.all([
    store.findBy('events', { userId }),
    store.findBy('taskStates', { userId }),
    store.findBy('runs', { userId }),
    store.findBy('approvals', { userId }),
    store.findBy('jobs', { userId })
  ]);
  const tasksResult = deriveTasks(events, states, runs);
  const pending = approvals.filter((a) => a.status === 'pending')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((a) => ({ id: a.id, subject: a.sourceEvent?.subject || '(no subject)', from: a.sourceEvent?.from || '', createdAt: a.createdAt }));
  let availability = { status: 'not_checked', label: 'No calendar source is connected for this workspace', todayBusy: [], freeToday: [] };
  try {
    const cal = await services.calendarStatus({ userId, demo: events.every((e) => e.demo) });
    if (cal.available) {
      const busy = await services.getBusy({ userId, demo: events.every((e) => e.demo) });
      availability = { status: cal.complete === false ? 'incomplete' : 'checked', label: cal.label, ...briefAvailability(busy, { tzOffsetMin: config.tzOffsetMinutes }) };
    } else {
      availability = { status: 'not_checked', label: cal.label || 'No current calendar data for this workspace', todayBusy: [], freeToday: [] };
    }
  } catch { availability = { status: 'not_checked', label: 'Availability could not be checked right now', todayBusy: [], freeToday: [] }; }
  const lastJob = jobs.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] || null;
  const { buildEveningReview } = await import('./packs.js');
  const {wellnessSuggestions}=await import('./manualPacks.js');
  const wellness=wellnessSuggestions(availability);
  const dayReview = buildEveningReview({ events, tasksResult, states, now: new Date(), tzOffsetMin: config.tzOffsetMinutes });
  json(res, 200, { ...buildBrief({ tasksResult, pendingApprovals: pending, availability, lastJob }), dayReview, wellness });
});

route('GET', '/api/audit', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const entries = await store.findBy('audit', { userId: session.userId });
  json(res, 200, { verification: { scope: 'workspace', count: entries.length, note: 'Only your workspace entries are shown. Full-chain verification is an operator check.' }, entries: entries.slice(-200).reverse() });
});

route('GET', '/api/delegations', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const del = (await store.findBy('delegations', { userId: session.userId }))[0];
  json(res, 200, { levels: del ? del.levels : {} });
});

route('PUT', '/api/delegations', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const body = await readBody(req).catch(() => ({}));
  let result;
  try{result=await store.mutate(async tx=>{
    const current=await tx.get('sessions',session.id);
    if(!current||current.userId!==session.userId)return {status:401,error:'Sign in again'};
    const previous=(await tx.findBy('delegations',{userId:session.userId}))[0]?.levels||{};
    const change=delegationChange(previous,body.levels||{});
    if(change.loosens&&session.userId!==DEMO_USER&&!hasFreshStepUp(current))return {status:409,error:'Verify your identity again before loosening an autonomy rule. Google users: use Verify again below. Email users: sign out and sign in again. Then change the rule within five minutes.'};
    await tx.upsertBy('delegations',{userId:session.userId},{id:randomId('del-'),userId:session.userId,levels:change.levels});
    await new AuditLog(tx)._append(session.userId,'delegations.updated',{levels:change.levels,stepUpUsed:change.loosens});
    return {levels:change.levels};
  });}catch(err){if(err instanceof MaintenanceFenced)throw err;return json(res,400,{error:'Invalid autonomy setting or ceiling exceeded'});}
  if(result.status)return json(res,result.status,{error:result.error});
  const levels=result.levels;
  json(res, 200, { ok: true, levels });
});

route('POST','/api/knowledge/search',async(req,res)=>{
 const session=await requireSession(req,res);if(!session)return;
 const body=await readBody(req).catch(()=>({}));
 if(typeof body.query!=='string' || body.query.trim().length<2 || body.query.length>160)return json(res,400,{error:'Enter 2 to 160 characters'});
 const [events,rows]=await Promise.all([store.findBy('events',{userId:session.userId}),store.findBy('memories',{userId:session.userId})]);
 const pdfRows=await store.findBy('attachmentReviews',{userId:session.userId});
 const owner=await store.get('users',session.userId);
 const dek=owner?.wrappedDek?await userDek(session.userId):null;
 const {savedPdfContext}=await import('./savedPdfContext.js');
 const saved=pdfRows.length?await savedPdfContext({store,userId:session.userId,box,dek,events}):{documents:[],heldBack:0};
 const {readContextRecords}=await import('./contextRecords.js');
 const contextRows=await store.findBy('contextRecords',{userId:session.userId});
 const contextData=await readContextRecords({store,userId:session.userId,box,dek:contextRows.length?await userDek(session.userId):null});
 const contexts=contextData.records.map(r=>({...r,userId:session.userId}));
 const memories=rows.slice(-200).map(m=>({...m,text:dek?box.decrypt(dek,m.encText):m.encText}));
 try{const {relatedKnowledge}=await import('./relatedKnowledge.js');const mode=body.mode==='related'?'related':'exact';json(res,200,await retrievalCache.run({userId:session.userId,dek,query:body.query,mode,snapshot:{events,rows,pdfRows,contextRows,contexts},build:async()=>mode==='related'?relatedKnowledge({userId:session.userId,query:body.query,events,memories,contexts,savedDocuments:saved.documents}):searchKnowledge({userId:session.userId,query:body.query,events,memories,contexts})}));}
 catch{json(res,400,{error:'Enter words or numbers to search'});}
});

route('POST','/api/knowledge/synthesize',async(req,res)=>{
 const session=await requireSession(req,res);if(!session)return;
 const body=await readBody(req).catch(()=>({}));
 if(typeof body.query!=='string' || body.query.trim().length<2 || body.query.length>160)return json(res,400,{error:'Enter 2 to 160 characters'});
 if(body.notes!==undefined&&(typeof body.notes!=='string'||body.notes.length>12000))return json(res,400,{error:'Notes must be at most 12000 characters'});
 const documents=[];
 if(body.notes?.trim())documents.push({kind:'note',text:body.notes});
 if(body.pdfBase64!==undefined){
  if(session.userId===DEMO_USER)return json(res,403,{error:'Private manual input is disabled in sample mode'});
  if(limited(req,'pdf',3))return json(res,429,{error:'Wait a minute before processing another PDF'});
  try{const {readPdfSources}=await import('./pdf.js');const parsed=await readPdfSources(body.pdfBase64);
   // A suspicious page holds back the entire document, not just that page.
   const {heuristicExtract}=await import('./reader.js');
   if(heuristicExtract(parsed.text).injectionSuspected)documents.push({kind:'pdf',page:1,text:parsed.text});
   else documents.push(...parsed.sources.map(p=>({kind:'pdf',page:p.page,text:p.text})));
  }catch(err){return json(res,400,{error:err.message});}
 }
 if(documents.length&&session.userId===DEMO_USER)return json(res,403,{error:'Private manual input is disabled in sample mode'});
 const [events,rows]=await Promise.all([store.findBy('events',{userId:session.userId}),store.findBy('memories',{userId:session.userId})]);
 const pdfRows=await store.findBy('attachmentReviews',{userId:session.userId});
 const dek=rows.length||pdfRows.length?await userDek(session.userId):null;
 const {savedPdfContext}=await import('./savedPdfContext.js');
 const saved=pdfRows.length?await savedPdfContext({store,userId:session.userId,box,dek,events}):{documents:[],heldBack:0};
 const {readContextRecords}=await import('./contextRecords.js');
 const contextRows=await store.findBy('contextRecords',{userId:session.userId});
 const contextData=await readContextRecords({store,userId:session.userId,box,dek:contextRows.length?await userDek(session.userId):null});
 const contexts=contextData.records.map(r=>({...r,userId:session.userId}));
 const memories=rows.slice(-200).map(m=>({...m,text:dek?box.decrypt(dek,m.encText):m.encText}));
 try{json(res,200,{...synthesizeKnowledge({userId:session.userId,query:body.query,events,memories,contexts,documents,savedDocuments:saved.documents}),savedPdfHeldBack:saved.heldBack});}
 catch{json(res,400,{error:'Enter words or numbers to search'});}
});

route('GET','/api/context-records',async(req,res)=>{
 const session=await requireSession(req,res);if(!session)return;
 const {readContextRecords}=await import('./contextRecords.js');
 const hasRows=(await store.findBy('contextRecords',{userId:session.userId})).length>0;
 json(res,200,await readContextRecords({store,userId:session.userId,box,dek:hasRows?await userDek(session.userId):null}));
});
for(const method of ['POST','PUT'])route(method,method==='POST'?'/api/context-records':'/api/context-records/:id',async(req,res)=>{
 const session=await requireSession(req,res);if(!session)return;
 if(session.userId===DEMO_USER)return json(res,403,{error:'Private context editing is disabled in the sample workspace'});
 const {validateContextRecord,validateContextSources}=await import('./contextRecords.js');const body=await readBody(req).catch(()=>null);let record;
 try{record=validateContextRecord(body);await validateContextSources(store,session.userId,record.sourceIds);}catch(err){return json(res,400,{error:err.message});}
 if(method==='PUT'){const previous=await store.get('contextRecords',req.params.id);if(!previous||previous.userId!==session.userId)return json(res,404,{error:'not found'});}
 const dek=await userDek(session.userId);if(!dek)return json(res,409,{error:'Workspace encryption key unavailable'});
 const result=await store.mutate(async tx=>{
  const existing=method==='PUT'?await tx.get('contextRecords',req.params.id):null;
  if(method==='PUT'&&(!existing||existing.userId!==session.userId))return{status:404,error:'not found'};
  if(!existing&&(await tx.findBy('contextRecords',{userId:session.userId})).length>=100)return{status:409,error:'Limit of 100 context records reached. Delete a record before adding another.'};
  // References and owner are rechecked inside the same transaction as the save.
  try{await validateContextSources(tx,session.userId,record.sourceIds);}catch{return{status:409,error:'A source message changed. Review your references.'};}
  const now=new Date().toISOString(),id=existing?.id||randomId('ctx-');
  if(existing)await tx.update('contextRecords',id,{encRecord:box.encrypt(dek,JSON.stringify(record)),updatedAt:now});
  else await tx.insert('contextRecords',{id,userId:session.userId,encRecord:box.encrypt(dek,JSON.stringify(record)),createdAt:now,updatedAt:now});
  await new AuditLog(tx)._append(session.userId,existing?'context.updated':'context.created',{recordId:id});return{id};
 });
 if(result.status)return json(res,result.status,{error:result.error});json(res,200,{ok:true,id:result.id});
});
route('DELETE','/api/context-records/:id',async(req,res)=>{
 const session=await requireSession(req,res);if(!session)return;
 const ok=await store.mutate(async tx=>{const r=await tx.get('contextRecords',req.params.id);if(!r||r.userId!==session.userId)return false;await tx.remove('contextRecords',d=>d.id===r.id&&d.userId===session.userId);await new AuditLog(tx)._append(session.userId,'context.deleted',{recordId:r.id});return true;});
 json(res,ok?200:404,{ok});
});

route('GET', '/api/memories', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const dek = await userDek(session.userId);
  const memories = (await store.findBy('memories', { userId: session.userId })).map((m) => ({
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

route('PUT', '/api/memories/:id', async(req,res)=>{
  const session=await requireSession(req,res);if(!session)return;
  if(session.userId===DEMO_USER)return json(res,403,{error:'Personal memory editing is disabled in the shared demo'});
  const body=await readBody(req).catch(()=>null);const text=typeof body?.text==='string'?body.text.trim():'';
  if(!text || text.length>1000)return json(res,400,{error:'Memory text must contain 1 to 1000 characters'});
  const mem=await store.get('memories',req.params.id);if(!mem || mem.userId!==session.userId)return json(res,404,{error:'not found'});
  const dek=await userDek(session.userId);
  await store.update('memories',mem.id,{encText:box.encrypt(dek,text),updatedAt:new Date().toISOString()});
  await audit.append(session.userId,'memory.updated',{memoryId:mem.id});
  json(res,200,{ok:true});
});

route('DELETE', '/api/memories/:id', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const removed = await store.remove('memories', (m) => m.id === req.params.id && m.userId === session.userId);
  if (removed) await audit.append(session.userId, 'memory.deleted', { memoryId: req.params.id });
  json(res, 200, { ok: removed > 0 });
});

// ---------- calendar availability from a user-provided file ----------
// No Google Calendar permission. Busy times only, titles and details are dropped.
function calendarSummary(doc) {
  if (!doc) return { imported: false };
  const age = Date.now() - Date.parse(doc.importedAt);
  return { imported: true, importedAt: doc.importedAt, windowEnd: doc.windowEnd, busyBlocks: doc.stats.busy, complete: doc.complete,
    stats: doc.stats, fresh: age >= 0 && age <= CALENDAR_FILE_MAX_AGE_MS && Date.now() + 7 * 86400000 <= Date.parse(doc.windowEnd), maxAgeDays: 3 };
}
route('GET', '/api/calendar', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  json(res, 200, { ...calendarSummary((await store.findBy('calendar', { userId: session.userId }))[0]),
    googleCalendarConnected: await liveCalendarGranted(session.userId),
    note: (await liveCalendarGranted(session.userId)) ? 'Live Google Calendar free/busy is connected and takes priority over this file. ' + 'Only busy start/end times are requested from Google, read on demand and not stored. Event titles, attendees and locations are never requested. Calendar contents are never sent to cloud AI.' : 'Availability comes only from a file you provide. Titles, attendees and locations are discarded; only busy start/end times are kept, encrypted, for 14 days ahead. It is not live: re-import after your calendar changes. Calendar contents are never sent to cloud AI.' });
});
route('POST', '/api/calendar/check', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  if (!(await liveCalendarGranted(session.userId))) return json(res, 409, { error: 'Live Google Calendar is not connected' });
  try {
    const busy = await services.getBusy({ userId: session.userId });
    json(res, 200, { ok: true, source: 'google', busyBlocksNext7Days: busy.length, checkedAt: new Date().toISOString() });
  } catch (err) { if(err instanceof MaintenanceFenced)throw err;json(res, 502, { error: 'Live calendar check failed: ' + String(err.message).slice(0, 120) }); }
});
route('PUT', '/api/calendar', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  if (config.mode() === 'demo') return json(res, 403, { error: 'The shared sample workspace cannot store a real calendar. Sign in to a private workspace first.' });
  const body = await readBody(req).catch(() => null);
  if (!body || typeof body.ics !== 'string') return json(res, 400, { error: 'Send the .ics file text as "ics"' });
  if (body.ics.length > MAX_ICS_CHARS) return json(res, 413, { error: 'Calendar file is too large (limit about 500 KB). Export a shorter range.' });
  let parsed;
  try { parsed = parseIcsBusy(body.ics, { defaultOffsetMin: config.tzOffsetMinutes }); }
  catch (err) { return json(res, 400, { error: String(err.message || err).slice(0, 160) }); }
  const dek = await userDek(session.userId);
  if (!dek) return json(res, 400, { error: 'Workspace key unavailable' });
  const doc = await store.upsertBy('calendar', { userId: session.userId }, {
    id: 'calendar-' + session.userId, userId: session.userId,
    encBusy: box.encrypt(dek, JSON.stringify(parsed.busy)),
    importedAt: new Date().toISOString(), windowStart: parsed.windowStart, windowEnd: parsed.windowEnd,
    stats: parsed.stats, complete: parsed.complete
  });
  await audit.append(session.userId, 'calendar.file.imported', { busyBlocks: parsed.stats.busy, complete: parsed.complete });
  json(res, 200, { ok: true, ...calendarSummary(doc) });
});
route('DELETE', '/api/calendar', async (req, res) => {
  const session = await requireSession(req, res); if (!session) return;
  const removed = await store.remove('calendar', d => d.userId === session.userId);
  await audit.append(session.userId, 'calendar.file.removed', { removed });
  json(res, 200, { ok: true, removed });
});

route('POST', '/api/killswitch', async (req, res) => {
  const session = await requireSession(req, res);if (!session) return;
  const userId = session.userId;
  const conn = (await store.findBy('connections', { userId, status: 'active' }))[0];
  let providerRevoked = !conn;
  if (conn) {
    const dek = await userDek(userId);
    try { providerRevoked = await oauth.revokeToken(box.decrypt(dek, conn.encRefreshToken)); } catch { providerRevoked = false; }
  }
  await processing.save(userId, { autoSync: false, aiEnabled: false,attachmentsEnabled:false });
  await processing.cancel(userId);
  await store.remove('connections', (c) => c.userId === userId);
  await store.remove('actions', (a) => a.userId === userId && a.status === 'queued');
  await store.remove('oauthStates', state => state.userId === userId);
  await store.remove('calendar', c => c.userId === userId);
  await audit.append(userId, 'killswitch.activated', { removedConnection: Boolean(conn), providerRevoked });
  json(res, 200, { ok: true, providerRevoked, note: 'Local connection removed and queued actions cancelled. Audit trail preserved.' });
});

route('GET', '/api/workspace/export', async (req, res) => {
  const session = await requireSession(req,res); if (!session) return;
  if (session.userId === DEMO_USER) return json(res,403,{error:'Sample workspace export is disabled'});
  const {exportWorkspace} = await import('./privacy.js');
  const data = await exportWorkspace({store,userId:session.userId,box});
  res.setHeader('content-disposition','attachment; filename="nexuslife-workspace.json"');
  json(res,200,data);
});
route('DELETE', '/api/workspace', async (req,res) => {
  const session = await requireSession(req,res); if (!session) return;
  if (session.userId === DEMO_USER) return json(res,403,{error:'Cannot delete the sample workspace'});
  const body = await readBody(req).catch(()=>null);
  const user = await store.get('users',session.userId);
  if (!user || body?.confirmation !== 'DELETE MY WORKSPACE' || body?.email !== user.email) return json(res,400,{error:'Type your workspace email and DELETE MY WORKSPACE to confirm'});
  if (Date.now()-Date.parse(session.createdAt)>600000) return json(res,409,{error:'Sign out and sign in again, then delete within ten minutes'});
  const {deleteWorkspaceData} = await import('./privacy.js');
  retrievalCache.clear();
  const result = await deleteWorkspaceData({store,userId:session.userId});
  if (!result.ok) return json(res,409,{error:'Background work is running. Disable hourly processing, wait for it to finish and retry. Nothing was deleted.'});
  res.setHeader('set-cookie','nl_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
  json(res,200,{...result,providerRevoked:false,firebaseIdentityDeleted:false,note:'Active app workspace data and saved credentials removed. Audit history retained. Does not revoke Google access, delete Firebase login, remove source mail/calendar, or erase provider backups. Use provider controls separately. Signing in again creates an empty workspace.'});
});

route('POST', '/api/logout', async (req, res) => {
  const session = await getSession(req);
  if (session) await store.remove('sessions', (s) => s.id === session.id);
  res.setHeader('set-cookie', 'nl_session=; HttpOnly; Path=/; Max-Age=0');
  json(res, 200, { ok: true });
});

// ---------- static + boot ----------

function serveStatic(req, res, pathname) {
  const PAGES = { '/': 'index.html', '/workspace': 'workspace.html', '/login': 'login.html', '/signup': 'login.html', '/about': 'about.html', '/favicon.ico': 'favicon.svg' };
  let file = PAGES[pathname] || pathname.slice(1);
  file = path.normalize(file);
  const full = path.join(PUBLIC_DIR, file);
  if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', ...hstsHeader(config.baseUrl) });
    return res.end(req.method === 'HEAD' ? undefined : 'not found');
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(full)] || 'application/octet-stream',
    'cache-control': 'no-cache',
    'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://identitytoolkit.googleapis.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY', 'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    ...hstsHeader(config.baseUrl)
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(full).pipe(res);
}

const requestBuckets = new Map();
function limited(req, category, maximum, windowMs = 60000) {
  const cookie = readCookie(req, 'nl_session');
  const [id, sig] = cookie.split('.');
  const identity = id && sig && safeEqual(hmacSign(config.sessionSecret, id), sig) ? id : clientAddress(req, config);
  const key = category + ':' + identity;
  const now = Date.now();
  let bucket = requestBuckets.get(key);
  if (!bucket || now >= bucket.reset) { bucket = { count: 0, reset: now + windowMs }; requestBuckets.set(key, bucket); }
  if (requestBuckets.size > 10000) { for (const [k,b] of requestBuckets) if (now >= b.reset) requestBuckets.delete(k); }
  return ++bucket.count > maximum;
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, config.baseUrl);
  const pathname = url.pathname;
  if (((pathname.endsWith('/start') || pathname === '/api/auth/email/session') && limited(req, 'auth', 20)) || (pathname.startsWith('/api/') && limited(req, 'api', 240))) {
    res.setHeader('retry-after', '60'); return json(res, 429, { error: 'Too many requests. Wait a minute and retry.' });
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !validWriteRequest(req, config.baseUrl)) {
    return json(res, 403, { error: 'Same-origin application request required' });
  }
  for (const r of routes) {
    const m = r.method === req.method && pathname.match(r.rx);
    if (m) {
      req.params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      try {
        if(pathname==='/health'||pathname==='/health/db')return await r.handler(req,res,req.params,url);
        return await maintenanceRuntime.run(()=>r.handler(req, res, req.params, url));
      } catch (err) {
        if(err instanceof MaintenanceFenced){res.setHeader('retry-after','60');return json(res,503,{error:'Workspace maintenance in progress. Please try again shortly.'});}
        if(err instanceof BodyTooLarge||err?.status===413)return json(res,413,{error:'Request is too large.'});
        logError(`${req.method} ${r.path||pathname}`, err);
        return json(res, 500, { error: 'The request could not be completed. Please try again.' });
      }
    }
  }
  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, pathname);
  json(res, 404, { error: 'not found' });
});

const startupRecovery=createStartupRecovery(maintenanceRuntime.run,async()=>{
  await recoverInterruptedActions({ store });
  // Existing pipeline work without a job is recovered into the same durable queue.
  for (const event of await store.all('events')) {
    const run = (await store.findBy('runs', { eventId: event.id, userId: event.userId }))[0];
    if (!run || !['done','failed','blocked','approval_pending'].includes(run.state)) {
      await processing.queue.enqueue(event.userId, 'event', event.id, { eventId: event.id });
    }
  }
});

// Listen first so the health check and the wake-up page answer quickly on a
// cold start. Queue ticks still wait for recovery (processing beforeTick).
async function boot() {
  process.on('unhandledRejection', (err) => logError('process.unhandledRejection', err));
  process.on('uncaughtException', (err) => { logError('process.uncaughtException', err); process.exit(1); });
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  await new Promise((resolve) => server.listen(config.port, resolve));
  console.log(`[nexuslife] ${config.mode()} mode on http://localhost:${config.port}`);
  try { await startupRecovery.ensure(); }
  catch (err) { logError('startup.recovery', err); }
  processing.start();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  boot();
}

// Raw store export is only for local test fixture setup, never used by handlers.
const fixtureStore=rawStore;
const runMaintenanceScope=maintenanceRuntime.run;
export { server, fixtureStore as store, runMaintenanceScope, audit, config, services, processing, boot };
