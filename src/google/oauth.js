// Google OAuth 2.0 (PKCE) and token lifecycle for the user's own NexusLife
// OAuth client. These credentials belong to the user's own Google Cloud
// project - the app ships with none configured and runs in demo mode.

import crypto from 'node:crypto';

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

export function newPkce() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function authUrl({ config, redirectUri, state, challenge, nonce, purpose = 'connect' }) {
  const params = new URLSearchParams({
    client_id: config.googleClientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: (purpose !== 'connect' ? config.identityScopes() : config.googleScopes()).join(' '),
    access_type: purpose === 'connect' ? 'offline' : 'online',
    prompt: purpose === 'connect' ? 'consent' : 'select_account',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  if(purpose==='stepup')params.set('max_age','0');
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

export async function exchangeCode({ config, code, redirectUri, verifier }) {
  const res = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.googleClientId,
      client_secret: config.googleClientSecret,
      code,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`token exchange failed: ${data.error || res.status}`);
  return data; // { access_token, refresh_token?, expires_in, scope, id_token }
}

export async function refreshAccessToken({ config, refreshToken }) {
  const res = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.googleClientId,
      client_secret: config.googleClientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`token refresh failed: ${data.error || res.status}`);
  return data; // { access_token, expires_in, scope }
}

export async function revokeToken(token) {
  const res = await fetch(REVOKE_ENDPOINT, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }), signal: AbortSignal.timeout(15000)
  });
  return res.ok;
}
