import crypto from 'node:crypto';

// Fixed Google trust endpoint. Never follow a token-supplied certificate URL.
const CERTS = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cache = { expires: 0, certs: {} };
export function verifyFirebaseToken(token, { projectId, certs, now = Date.now() }) {
  if (typeof token !== 'string' || token.length > 12000) throw new Error('Invalid identity');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid identity');
  let h, c;
  try { h = JSON.parse(Buffer.from(parts[0], 'base64url')); c = JSON.parse(Buffer.from(parts[1], 'base64url')); } catch { throw new Error('Invalid identity'); }
  if (h.alg !== 'RS256' || typeof h.kid !== 'string' || !Object.hasOwn(certs, h.kid)) throw new Error('Invalid identity key');
  if (!crypto.verify('RSA-SHA256', Buffer.from(parts.slice(0, 2).join('.')), certs[h.kid], Buffer.from(parts[2], 'base64url'))) throw new Error('Invalid identity signature');
  const t = now / 1000;
  if (!projectId || c.aud !== projectId || c.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Invalid identity audience');
  if (!Number.isFinite(c.exp) || c.exp <= t || !Number.isFinite(c.iat) || c.iat > t || !Number.isFinite(c.auth_time) || c.auth_time > t || c.auth_time < t - 300) throw new Error('Fresh sign-in required');
  if (typeof c.sub !== 'string' || !c.sub || c.sub.length > 128 || c.email_verified !== true || typeof c.email !== 'string' || !c.email.includes('@') || c.firebase?.sign_in_provider !== 'password') throw new Error('Verified email/password identity required');
  return c;
}
export async function authenticateFirebase(token, config) {
  if (cache.expires < Date.now()) {
    const r = await fetch(CERTS, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('Identity keys unavailable');
    const certs = await r.json();
    const seconds = Math.min(3600, Number(r.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1]) || 300);
    cache = { certs, expires: Date.now() + seconds * 1000 };
  }
  const c = verifyFirebaseToken(token, { projectId: config.firebaseProjectId, certs: cache.certs });
  // Confirm current account state, not just a possibly stale verified claim.
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(config.firebaseApiKey)}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken: token }), signal: AbortSignal.timeout(15000)
  });
  if (!r.ok) throw new Error('Identity unavailable');
  const u = (await r.json()).users?.[0];
  if (!u || u.disabled || !u.emailVerified || u.localId !== c.sub || u.email?.toLowerCase() !== c.email.toLowerCase() || Number(u.validSince || 0) > c.auth_time) throw new Error('Identity no longer valid');
  return c;
}
