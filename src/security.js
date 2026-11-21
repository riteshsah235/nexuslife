import crypto from 'node:crypto';

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function readCookie(req, name) {
  return (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(name + '='))?.slice(name.length + 1) || '';
}

// A required same-origin custom header prevents cross-site forms and forces
// foreign JavaScript through a preflight (the server grants no CORS access).
export function validWriteRequest(req, baseUrl) {
  if (req.headers['x-nexuslife-request'] !== '1') return false;
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = req.headers.origin;
  return !origin || origin === new URL(baseUrl).origin;
}

export function validOAuthState(saved, binding, now = Date.now()) {
  if (!saved || !safeEqual(saved.browserBinding, binding)) return false;
  const age = now - Date.parse(saved.createdAt);
  return Number.isFinite(age) && age >= 0 && age <= 10 * 60 * 1000;
}

export function validateLiveConfig(config) {
  if (config.mode() !== 'live') return;
  if (config.sendEnabled) throw new Error('This MVP does not support enabling email sending');
  if (!/^[a-fA-F0-9]{64}$/.test(config.masterKey)) throw new Error('Live mode requires a stable 32-byte MASTER_KEY encoded as 64 hex characters');
  if (config.sessionSecret.length < 32) throw new Error('Live mode requires a stable SESSION_SECRET of at least 32 characters');
  if (config.nodeEnv === 'production' && !config.baseUrl.startsWith('https://')) throw new Error('Live production mode requires an HTTPS BASE_URL');
  if (!config.allowedGoogleEmail) throw new Error('Live mode requires ALLOWED_GOOGLE_EMAIL bound to the approved account');
  if (!config.durableStoreReady) throw new Error('Live mode is disabled until durable storage has been wired and verified');
}

// Verifies the signed Google ID token. Keys are fetched only from Google's
// fixed JWKS endpoint by the caller, never from a token-supplied URL.
export function verifyGoogleIdToken(token, { clientId, nonce, keys, now = Date.now() }) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Invalid identity token');
  let header, claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url'));
    claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
  } catch { throw new Error('Invalid identity token'); }
  if (header.alg !== 'RS256') throw new Error('Invalid identity algorithm');
  const jwk = keys.find(k => k.kid === header.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig'));
  if (!jwk || !crypto.verify('RSA-SHA256', Buffer.from(parts.slice(0, 2).join('.')), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url'))) throw new Error('Identity signature verification failed');
  const seconds = now / 1000;
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) || claims.aud !== clientId || (claims.azp && claims.azp !== clientId)) throw new Error('Invalid identity issuer or audience');
  if (!Number.isFinite(claims.exp) || claims.exp <= seconds || !Number.isFinite(claims.iat) || claims.iat > seconds + 60) throw new Error('Expired or invalid identity token');
  if (!nonce || !safeEqual(claims.nonce, nonce)) throw new Error('Identity nonce mismatch');
  if (typeof claims.sub !== 'string' || !claims.sub || claims.email_verified !== true || !claims.email) throw new Error('Verified Google identity required');
  return claims;
}
