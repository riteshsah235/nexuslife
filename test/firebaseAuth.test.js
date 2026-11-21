import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyFirebaseToken } from '../src/firebaseAuth.js';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const now = Date.now();
const claims = { sub:'synthetic-email-user', email:'alice@example.invalid', email_verified:true, aud:'test-project', iss:'https://securetoken.google.com/test-project', iat:Math.floor(now/1000)-1, exp:Math.floor(now/1000)+3600, auth_time:Math.floor(now/1000)-2, firebase:{sign_in_provider:'password'} };
function token(overrides={}, header={}) {
  const p=[{alg:'RS256',kid:'fixture',...header},{...claims,...overrides}].map(v=>Buffer.from(JSON.stringify(v)).toString('base64url'));
  return p.join('.')+'.'+crypto.sign('RSA-SHA256',Buffer.from(p.join('.')),privateKey).toString('base64url');
}
const options={projectId:'test-project',certs:{fixture:publicKey},now};
test('valid signed verified email identity is accepted',()=>assert.equal(verifyFirebaseToken(token(),options).sub,claims.sub));
for (const [label,change] of Object.entries({unverified:{email_verified:false},wrongProject:{aud:'foreign'},wrongIssuer:{iss:'https://untrusted.invalid'},expired:{exp:0},futureIssued:{iat:now/1000+10},futureAuth:{auth_time:now/1000+10},staleAuth:{auth_time:now/1000-301},missingAuth:{auth_time:null},emptySubject:{sub:''},longSubject:{sub:'x'.repeat(129)},notPassword:{firebase:{sign_in_provider:'anonymous'}},noEmail:{email:null}})) {
  test('rejects '+label,()=>assert.throws(()=>verifyFirebaseToken(token(change),options)));
}
test('rejects unknown key and algorithm confusion',()=>{assert.throws(()=>verifyFirebaseToken(token({}, {kid:'missing'}),options));assert.throws(()=>verifyFirebaseToken(token({}, {alg:'none'}),options));});
test('rejects signature tampering and malformed token',()=>{const t=token().split('.');t[1]=Buffer.from(JSON.stringify({...claims,sub:'bob'})).toString('base64url');assert.throws(()=>verifyFirebaseToken(t.join('.'),options));assert.throws(()=>verifyFirebaseToken('invalid',options));});
