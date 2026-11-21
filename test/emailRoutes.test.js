import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'nl-email-routes-'));
process.env.SESSION_SECRET='synthetic-email-route-secret-long-enough';
process.env.MASTER_KEY='a'.repeat(64);
process.env.GOOGLE_CLIENT_ID='';process.env.GOOGLE_CLIENT_SECRET='';
const {server,store,config}=await import('../src/server.js');
const pair=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
const original=globalThis.fetch;let base,disabled=false,verified=true;
function token(sub='firebase-fixture',overrides={}) {
 const t=Math.floor(Date.now()/1000),c={sub,email:'shared@example.invalid',email_verified:true,aud:'test-project',iss:'https://securetoken.google.com/test-project',iat:t-1,auth_time:t-1,exp:t+3600,firebase:{sign_in_provider:'password'},...overrides};
 const p=[{alg:'RS256',kid:'fixture'},c].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url'));
 return p.join('.')+'.'+crypto.sign('RSA-SHA256',Buffer.from(p.join('.')),pair.privateKey).toString('base64url');
}
test.before(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;config.baseUrl=base;config.emailAuthEnabled=true;config.firebaseProjectId='test-project';config.firebaseApiKey='synthetic';
 await store.insert('users',{id:'user-google-fixture',email:'shared@example.invalid'});
 await store.insert('events',{id:'private-google-event',userId:'user-google-fixture',bodyText:'must not cross'});
 globalThis.fetch=(url,options)=>{
  if(String(url).startsWith('https://www.googleapis.com/robot/'))return Promise.resolve(new Response(JSON.stringify({fixture:pair.publicKey.export({type:'spki',format:'pem'})}),{headers:{'cache-control':'max-age=3600'}}));
  if(String(url).startsWith('https://identitytoolkit.googleapis.com/'))return Promise.resolve(new Response(JSON.stringify({users:[{localId:'firebase-fixture',email:'shared@example.invalid',emailVerified:verified,disabled,validSince:'0'}]})));
  return original(url,options);
 };
});
test.after(async()=>{globalThis.fetch=original;await new Promise(r=>server.close(r));fs.rmSync(process.env.DATA_DIR,{recursive:true,force:true});});
function login(value){return fetch(base+'/api/auth/email/session',{method:'POST',headers:{'content-type':'application/json','x-nexuslife-request':'1',origin:base},body:JSON.stringify({idToken:value})});}
test('verified signed identity opens a separate empty tenant, never email-merges Google data',async()=>{
 const r=await login(token());assert.equal(r.status,200);const cookie=r.headers.get('set-cookie').split(';')[0];
 const status=await(await fetch(base+'/api/status',{headers:{cookie}})).json();assert.equal(status.user.email,'shared@example.invalid');assert.equal(status.connection,null);assert.equal(status.gmailConnectionAllowed,false);
 const events=await(await fetch(base+'/api/events',{headers:{cookie}})).json();assert.deepEqual(events.events,[]);
 assert.ok(await store.get('users','firebase-firebase-fixture'));assert.ok(await store.get('users','user-google-fixture'));
 const sessions=await store.findBy('sessions',{userId:'firebase-firebase-fixture'});assert.ok(Date.parse(sessions[0].expiresAt)-Date.now()<=3600000);
});
test('unverified signed claim cannot create session',async()=>assert.equal((await login(token('firebase-fixture',{email_verified:false}))).status,401));
test('current disabled or unverified account fails even with a signed verified token',async()=>{
 disabled=true;assert.equal((await login(token())).status,401);disabled=false;
 verified=false;assert.equal((await login(token())).status,401);verified=true;
});
