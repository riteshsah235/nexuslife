import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { CryptoBox, hmacSign } from '../src/cryptoBox.js';
// Synthetic route tests only. No external OAuth provider or real inbox is used.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-api-tenants-'));
process.env.SESSION_SECRET = 'synthetic-session-secret-for-integration-tests';
process.env.MASTER_KEY = 'a'.repeat(64);
process.env.GOOGLE_CLIENT_ID = '';
process.env.GOOGLE_CLIENT_SECRET = '';
const { server, store, config, audit, runMaintenanceScope } = await import('../src/server.js');
let base;
const cookies = {};
const box = new CryptoBox(process.env.MASTER_KEY);
const deks = {};
test.before(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  config.baseUrl = base;
  for (const id of ['alice','bob']) {
    deks[id] = box.generateDek();
    await store.insert('users', { id, email: id + '@example.invalid', wrappedDek: box.wrapDek(deks[id]) });
    const sid = 'synthetic_' + id;
    await store.insert('sessions', { id: sid, userId: id, createdAt: new Date().toISOString() });
    cookies[id] = `nl_session=${sid}.${hmacSign(config.sessionSecret, sid)}`;
    for (const name of ['events','runs','approvals','memories','delegations']) {
      await store.insert(name, { id: `${name}-${id}`, userId: id, createdAt: new Date().toISOString(), receivedAt: new Date().toISOString(), status: 'pending', runId: 'runs-' + id, levels: {}, bodyText: 'private ' + id, encText: box.encrypt(deks[id], 'private ' + id) });
    }
    await runMaintenanceScope(()=>audit.append(id, 'fixture.created', { marker: id }));
    await store.insert('oauthStates', { id: 'oauth-' + id, userId: id, createdAt: new Date().toISOString() });
  }
});
test.after(async () => { await new Promise(r => server.close(r)); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
function request(route, who, options = {}) {
  return fetch(base + route, { ...options, redirect: 'manual', headers: { 'x-nexuslife-request': '1', ...(who ? { cookie: cookies[who] } : {}), ...options.headers } });
}
for (const route of ['/api/approvals','/api/events','/api/runs','/api/memories','/api/delegations','/api/audit']) {
  test(`unauthenticated ${route} is denied`, async () => assert.equal((await request(route)).status, 401));
  test(`${route} never returns a different tenant`, async () => {
    const res = await request(route, 'alice'); assert.equal(res.status, 200);
    const text = await res.text(); assert.ok(!text.includes('bob')); assert.ok(text.includes('alice') || route.endsWith('delegations'));
  });
}
test('public status discloses no account or global audit statistics', async () => {
  const status = await (await request('/api/status')).json();
  assert.equal(status.audit, null); assert.equal(status.user, null); assert.equal(status.connection, null);
});
test('signed-in status is scoped to its own account and audit count', async () => {
  const status = await (await request('/api/status', 'alice')).json();
  assert.equal(status.user.email, 'alice@example.invalid'); assert.equal(status.audit.count, 1); assert.ok(!JSON.stringify(status).includes('bob'));
});
test('foreign approval ids cannot be approved or rejected', async () => {
  for (const action of ['approve','reject']) assert.equal((await request('/api/approvals/approvals-bob/' + action, 'alice', { method: 'POST', body: '{}' })).status, 404);
  assert.equal((await store.get('approvals','approvals-bob')).status, 'pending');
});
test('memory deletion cannot cross workspace boundaries', async () => {
  const result = await (await request('/api/memories/memories-bob','alice',{method:'DELETE'})).json(); assert.equal(result.ok,false);
  assert.ok(await store.get('memories','memories-bob'));
});
test('cross-origin mutations are denied', async () => {
  assert.equal((await request('/api/logout','alice',{method:'POST', headers:{origin:'https://untrusted.invalid'}})).status,403);
});
test('Google callback errors return a safe retry route, never internal exception text', async () => {
  const r = await request('/api/auth/google/callback?code=bad&state=unknown');
  assert.equal(r.status,302); assert.equal(r.headers.get('location'),'/login?auth_error=expired');
});
test('disconnect affects only the caller and preserves other pending OAuth states', async () => {
  // No connection fixture: this test makes no provider calls.
  assert.equal((await request('/api/killswitch','alice',{method:'POST',body:'{}'})).status,200);
  assert.equal(await store.get('oauthStates','oauth-alice'),null); assert.ok(await store.get('oauthStates','oauth-bob'));
});
test('logout invalidates the server-side session without deleting workspace data', async () => {
  assert.equal((await request('/api/logout','alice',{method:'POST'})).status,200);
  assert.equal((await request('/api/events','alice')).status,401);
  assert.ok(await store.get('events','events-alice'));
  assert.equal((await request('/api/events','bob')).status,200);
});
test('static assets prohibit framing and foreign scripts', async () => {
  const r = await request('/'); assert.equal(r.headers.get('x-frame-options'),'DENY'); assert.ok(r.headers.get('content-security-policy').includes("script-src 'self'"));
});

const nativeFetch = globalThis.fetch;
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture-signing-key', use: 'sig' };
function idToken(claims) {
  const body = [{alg:'RS256',kid:jwk.kid},claims].map(v=>Buffer.from(JSON.stringify(v)).toString('base64url')).join('.');
  return body + '.' + crypto.sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url');
}
async function authFixture({ purpose='login', subject='new-alice', email='new-alice@example.invalid', cookie='', wrongNonce=false }) {
  config.googleConfigured = true; config.googleClientId='fixture-client'; config.allowedGoogleEmail=email;
  const start = await nativeFetch(base + (purpose === 'login' ? '/api/auth/google/start' : '/api/integrations/google/start'), { redirect:'manual', headers:{cookie} });
  const location = new URL(start.headers.get('location'),base);
  if (!location.searchParams.get('state')) return {start,location};
  const saved = await store.get('oauthStates',location.searchParams.get('state'));
  const bindingCookie = start.headers.get('set-cookie').split(';')[0];
  const claims={iss:'https://accounts.google.com',aud:config.googleClientId,sub:subject,email,email_verified:true,nonce:wrongNonce?'wrong':saved.nonce,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+300};
  globalThis.fetch = async (url,opts) => {
    if (String(url)==='https://oauth2.googleapis.com/token') return new Response(JSON.stringify({id_token:idToken(claims),access_token:'synthetic-access',scope:'openid email profile'}),{status:200});
    if (String(url)==='https://www.googleapis.com/oauth2/v3/certs') return new Response(JSON.stringify({keys:[jwk]}),{status:200});
    return nativeFetch(url,opts);
  };
  try {
    const callback = await nativeFetch(base + '/api/auth/google/callback?code=synthetic&state=' + saved.id,{redirect:'manual',headers:{cookie:bindingCookie + '; ' + cookie}});
    return {start,location,callback,saved};
  } finally {globalThis.fetch=nativeFetch;}
}
test('identity-only login creates verified private account without Gmail or refresh-token requirement', async()=>{
  const flow=await authFixture({});
  assert.deepEqual(flow.location.searchParams.get('scope').split(' '),['openid','email','profile']);
  assert.equal(flow.location.searchParams.get('access_type'),'online');
  assert.equal(flow.callback.headers.get('location'),'/workspace?auth=signed_in');
  const user=await store.get('users','user-new-alice'); assert.equal(user.emailVerified,true);
  assert.equal((await store.findBy('connections',{userId:user.id})).length,0);
  const sessionCookie=flow.callback.headers.get('set-cookie').split(';')[0];
  const status=await (await nativeFetch(base+'/api/status',{headers:{cookie:sessionCookie}})).json();
  assert.equal(status.user.email,'new-alice@example.invalid'); assert.equal(status.signedIn,true); assert.equal(status.connection,null);
  const replay=await nativeFetch(base+'/api/auth/google/callback?code=synthetic&state='+flow.saved.id,{redirect:'manual',headers:{cookie:flow.start.headers.get('set-cookie').split(';')[0]}});
  assert.equal(replay.headers.get('location'),'/login?auth_error=expired');
});
test('two signed Google identities receive separate workspaces',async()=>{
  const b=await authFixture({subject:'new-bob',email:'new-bob@example.invalid'});
  assert.equal(b.callback.headers.get('location'),'/workspace?auth=signed_in');
  const cookie=b.callback.headers.get('set-cookie').split(';')[0];
  const data=await (await nativeFetch(base+'/api/events',{headers:{cookie}})).json(); assert.deepEqual(data.events,[]);
  assert.notDeepEqual((await store.get('users','user-new-alice')).wrappedDek,(await store.get('users','user-new-bob')).wrappedDek);
});
test('identity-only re-login cannot replace a working Gmail token',async()=>{
  await store.insert('connections',{id:'existing-grant',userId:'user-new-alice',provider:'google',status:'active',encRefreshToken:'fixture-unchanged'});
  assert.equal((await authFixture({})).callback.headers.get('location'),'/workspace?auth=signed_in');
  assert.equal((await store.get('connections','existing-grant')).encRefreshToken,'fixture-unchanged');
});
test('forged nonce cannot create a signed-in session',async()=>{
  const flow=await authFixture({subject:'forged',wrongNonce:true}); assert.equal(flow.callback.headers.get('location'),'/login?auth_error=failed');
  assert.equal(flow.callback.headers.get('set-cookie'),null); assert.equal(await store.get('users','user-forged'),null);
});
test('connecting Gmail requires an authenticated session',async()=>{
  const flow=await authFixture({purpose:'connect'});assert.equal(flow.start.status,401);
});

test('parallel workspace reads stay isolated across active sessions',async()=>{
  // Alice's earlier session was logged out; create independent synthetic sessions.
  for(const who of ['alice','bob']){
    const id='parallel_'+who;
    await store.insert('sessions',{id,userId:who,createdAt:new Date().toISOString()});
    cookies[who]=`nl_session=${id}.${hmacSign(config.sessionSecret,id)}`;
  }
  await Promise.all(Array.from({length:40},async(_,i)=>{
    const who=i%2?'alice':'bob';const data=await(await request('/api/events',who)).json();
    assert.equal(data.events.length,1);assert.equal(data.events[0].userId,who);
  }));
});
test('Gmail consent is optional, scoped and bound to the initiating session',async()=>{
  config.allowedGoogleEmail='bob@example.invalid';
  await store.insert('users',{id:'user-google-bob',email:'bob@example.invalid'});
  const sid='google_bob_session';
  await store.insert('sessions',{id:sid,userId:'user-google-bob',createdAt:new Date().toISOString()});
  const googleCookie=`nl_session=${sid}.${hmacSign(config.sessionSecret,sid)}`;
  const start=await nativeFetch(base+'/api/integrations/google/start',{redirect:'manual',headers:{cookie:googleCookie}});
  const target=new URL(start.headers.get('location'));
  assert.equal(start.status,302);assert.ok(target.searchParams.get('scope').includes('gmail.readonly'));
  assert.ok(!target.searchParams.get('scope').includes('gmail.compose'));
  const saved=await store.get('oauthStates',target.searchParams.get('state'));
  assert.equal(saved.userId,'user-google-bob');assert.equal(saved.purpose,'connect');
  const binding=start.headers.get('set-cookie').split(';')[0];
  const callback=await nativeFetch(base+'/api/auth/google/callback?code=not-used&state='+saved.id,{redirect:'manual',headers:{cookie:binding+'; '+cookies.alice}});
  assert.equal(callback.headers.get('location'),'/workspace?auth_error=session_changed');
});
test('email login is disabled unless both provider config and switch are present', async()=> {
  config.emailAuthEnabled = false;
  const r=await request('/api/auth/email/session',null,{method:'POST',body:JSON.stringify({idToken:'bad'})});
  assert.equal(r.status,503);
});
test('untrusted email token cannot create users or access an existing Google workspace', async()=> {
  config.emailAuthEnabled = true; config.firebaseProjectId='test-project'; config.firebaseApiKey='synthetic';
  const before=(await store.findBy('users',{email:'bob@example.invalid'})).length;
  const oldFetch=globalThis.fetch;
  globalThis.fetch=(url,opts)=> String(url).startsWith('https://www.googleapis.com/robot/') ? Promise.resolve(new Response(JSON.stringify({}),{headers:{'content-type':'application/json'}})) : oldFetch(url,opts);
  try {
    const r=await request('/api/auth/email/session',null,{method:'POST',body:JSON.stringify({idToken:'invalid'})});
    assert.equal(r.status,401); assert.equal(r.headers.get('set-cookie'),null);
    assert.equal((await store.findBy('users',{email:'bob@example.invalid'})).length,before);
  } finally {globalThis.fetch=oldFetch;config.emailAuthEnabled=false;}
});
test('explicit session expiry is enforced before the seven-day default', async()=> {
  const id='expired_fixture';
  await store.insert('sessions',{id,userId:'bob',createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()-1000).toISOString()});
  const r=await request('/api/events',null,{headers:{cookie:`nl_session=${id}.${hmacSign(config.sessionSecret,id)}`}});
  assert.equal(r.status,401);
});
