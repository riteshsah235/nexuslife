import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { validateLiveConfig, validOAuthState, verifyGoogleIdToken, validWriteRequest } from '../src/security.js';
import { newPkce, authUrl } from '../src/google/oauth.js';

const config = loadConfig({ GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret' });
test('live configuration fails closed before unsafe storage or keys can be used', () => {
  assert.equal(config.mode(), 'live');
  assert.throws(() => validateLiveConfig(config));
  const readyKeys = { ...config, sessionSecret: 'a'.repeat(64), masterKey: 'b'.repeat(64), allowedGoogleEmail: 'owner@example.com' };
  assert.throws(() => validateLiveConfig(readyKeys), /durable storage/);
  assert.throws(() => validateLiveConfig({ ...readyKeys, durableStoreReady: true, sendEnabled: true }), /sending/);
});
test('OAuth state must match browser binding and ten-minute lifetime', () => {
  const now = Date.now();
  const saved = { browserBinding: 'binding-a', createdAt: new Date(now).toISOString() };
  assert.equal(validOAuthState(saved, 'binding-a', now), true);
  assert.equal(validOAuthState(saved, 'binding-b', now), false);
  assert.equal(validOAuthState(saved, 'binding-a', now + 600001), false);
  assert.equal(validOAuthState(null, 'binding-a', now), false);
});
test('PKCE S256 challenge and OpenID nonce are sent', () => {
  const { verifier, challenge } = newPkce();
  assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));
  const url = new URL(authUrl({ config, redirectUri: 'https://example.com/callback', state: 'state', challenge, nonce: 'nonce' }));
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('nonce'), 'nonce');
});
test('write request requires custom application header and rejects foreign origin', () => {
  assert.equal(validWriteRequest({ headers: {} }, 'https://app.example'), false);
  assert.equal(validWriteRequest({ headers: { 'x-nexuslife-request': '1', origin: 'https://evil.example' } }, 'https://app.example'), false);
  assert.equal(validWriteRequest({ headers: { 'x-nexuslife-request': '1', origin: 'https://app.example' } }, 'https://app.example'), true);
});
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = { ...publicKey.export({ format: 'jwk' }), kid: 'test', use: 'sig' };
const now = Date.now();
const claims = { iss: 'https://accounts.google.com', aud: 'test-client', sub: 'verified-sub', email: 'owner@example.com', email_verified: true, nonce: 'nonce', iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 300 };
function token(payload, signingKey = privateKey) {
  const body = [ { alg: 'RS256', kid: 'test' }, payload ].map(v => Buffer.from(JSON.stringify(v)).toString('base64url')).join('.');
  return body + '.' + crypto.sign('RSA-SHA256', Buffer.from(body), signingKey).toString('base64url');
}
const options = { clientId: 'test-client', nonce: 'nonce', keys: [key], now };
test('signed Google identity verifies with matching audience and nonce', () => {
  assert.equal(verifyGoogleIdToken(token(claims), options).sub, 'verified-sub');
});
test('forged identity signature, wrong issuer/audience/nonce and expired token fail', () => {
  const forgedKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  assert.throws(() => verifyGoogleIdToken(token(claims, forgedKey), options));
  for (const patch of [{ iss: 'https://evil.example' }, { aud: 'wrong' }, { nonce: 'wrong' }, { exp: 1 }, { email_verified: false }, { sub: '' }]) {
    assert.throws(() => verifyGoogleIdToken(token({ ...claims, ...patch }), options));
  }
});


test('initial Google trial requests only identity and read-only Gmail', () => {
  const c = loadConfig({});
  assert.equal(c.enableCalendar, false);
  assert.equal(c.enableDrafts, false);
  assert.deepEqual(c.googleScopes(), ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/gmail.readonly']);
});
