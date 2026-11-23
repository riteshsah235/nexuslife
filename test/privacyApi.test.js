import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CryptoBox,hmacSign } from '../src/cryptoBox.js';
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'nl-privacy-'));
process.env.SESSION_SECRET='synthetic-privacy-session';
process.env.MASTER_KEY='d'.repeat(64);
process.env.GOOGLE_CLIENT_ID='';process.env.GOOGLE_CLIENT_SECRET='';
const {server,store,config,audit,runMaintenanceScope}=await import('../src/server.js');
const box=new CryptoBox(process.env.MASTER_KEY); let base;const cookies={};
test.before(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;config.baseUrl=base;
 for(const id of ['alice','bob','stale','busy']){
  const dek=box.generateDek();await store.insert('users',{id,email:id+'@example.invalid',wrappedDek:box.wrapDek(dek)});
  const sid='privacy_'+id;await store.insert('sessions',{id:sid,userId:id,createdAt:new Date(Date.now()-(id==='stale'?700000:0)).toISOString()});cookies[id]=`nl_session=${sid}.${hmacSign(config.sessionSecret,sid)}`;
  await store.insert('connections',{id:'conn-'+id,userId:id,encAccessToken:'secret-token',encRefreshToken:'secret-refresh'});
  await store.insert('memories',{id:'mem-'+id,userId:id,encText:box.encrypt(dek,'private '+id)});
  await store.insert('events',{id:'event-'+id,userId:id,subject:'mail '+id,bodyText:'private body'});
  await runMaintenanceScope(()=>audit.append(id,'synthetic.event',{subject:'synthetic subject'}));
 }
 await store.insert('jobs',{id:'busy-job',userId:'busy',status:'running'});
});
test.after(async()=>{await new Promise(r=>server.close(r));fs.rmSync(process.env.DATA_DIR,{recursive:true,force:true});});
function req(route,id,options={}){return fetch(base+route,{...options,headers:{'x-nexuslife-request':'1',...(id?{cookie:cookies[id]}:{}),...options.headers}});}
const del=id=>({method:'DELETE',body:JSON.stringify({email:id+'@example.invalid',confirmation:'DELETE MY WORKSPACE'})});
test('export and removal require authentication',async()=>{
 assert.equal((await req('/api/workspace/export')).status,401);assert.equal((await req('/api/workspace',null,del('alice'))).status,401);
});
test('export is owner scoped and omits keys, tokens and sessions',async()=>{
 const r=await req('/api/workspace/export','alice');assert.equal(r.status,200);const raw=await r.text();const out=JSON.parse(raw);
 assert.equal(out.data.memories[0].text,'private alice');assert.equal(out.data.events.length,1);
 for(const value of ['wrappedDek','secret-token','secret-refresh','privacy_alice','private bob'])assert.ok(!raw.includes(value));
 assert.match(r.headers.get('content-disposition'),/attachment/);
});
test('saved source snapshots are owner scoped',async()=>{
 const yes=await req('/api/source/event-alice','alice');assert.equal(yes.status,200);assert.equal((await yes.json()).body,'private body');
 assert.equal((await req('/api/source/event-bob','alice')).status,404);assert.equal((await req('/api/source/event-alice')).status,401);
});
test('source checklist endpoint is authenticated and owner scoped',async()=>{
 assert.equal((await req('/api/source/event-alice/checklist')).status,401);assert.equal((await req('/api/source/event-bob/checklist','alice')).status,404);
 const r=await req('/api/source/event-alice/checklist','alice');assert.equal(r.status,200);const d=await r.json();assert.equal(d.sourceId,'event-alice');assert.equal(d.items.length,0);assert.match(d.note,/unconfirmed/);
});
test('memory editing is authenticated, encrypted and owner scoped',async()=>{
 assert.equal((await req('/api/memories/mem-alice',null,{method:'PUT',body:'{"text":"updated"}'})).status,401);
 assert.equal((await req('/api/memories/mem-bob','alice',{method:'PUT',body:'{"text":"updated"}'})).status,404);
 const r=await req('/api/memories/mem-alice','alice',{method:'PUT',body:'{"text":"updated private alice"}'});assert.equal(r.status,200);
 const m=await store.get('memories','mem-alice');assert.ok(m.encText.startsWith('v1:'));assert.ok(!m.encText.includes('updated private alice'));
});
test('manual and PDF routes reject unauthenticated users and accept bounded private input',async()=>{
 assert.equal((await req('/api/packs/prepare',null,{method:'POST',body:'{}'})).status,401);
 assert.equal((await req('/api/knowledge/pdf',null,{method:'POST',body:'{}'})).status,401);
 const r=await req('/api/packs/prepare','alice',{method:'POST',body:JSON.stringify({kind:'study',text:'Please complete the practice report.'})});assert.equal(r.status,200);assert.ok((await r.json()).checklist.length);
 assert.equal((await req('/api/knowledge/pdf','alice',{method:'POST',body:'{"base64":"bad"}'})).status,400);
 const base64=fs.readFileSync(new URL('./fixtures/study.pdf',import.meta.url)).toString('base64');
 const pdf=await req('/api/knowledge/pdf','alice',{method:'POST',body:JSON.stringify({base64})});assert.equal(pdf.status,200);assert.equal((await pdf.json()).deadline,'2026-11-28');
});
test('deletion refuses bad confirmation, old sessions and running jobs',async()=>{
 assert.equal((await req('/api/workspace','alice',{method:'DELETE',body:'{}'})).status,400);
 assert.equal((await req('/api/workspace','stale',del('stale'))).status,409);
 assert.equal((await req('/api/workspace','busy',del('busy'))).status,409);
 assert.ok(await store.get('users','busy'));
});
test('isolated workspace deletion removes local records, leaves other owner and audit intact',async()=>{
 const r=await req('/api/workspace','alice',del('alice'));assert.equal(r.status,200);const result=await r.json();assert.equal(result.providerRevoked,false);assert.equal(result.firebaseIdentityDeleted,false);
 assert.equal(await store.get('users','alice'),null);
 for(const name of ['sessions','connections','events','memories'])assert.equal((await store.findBy(name,{userId:'alice'})).length,0);
 assert.ok(await store.get('users','bob'));assert.equal((await store.findBy('events',{userId:'bob'})).length,1);
 assert.equal((await store.findBy('audit',{userId:'alice'})).length,2);assert.equal((await audit.verify()).ok,true);
 assert.equal((await req('/api/workspace/export','alice')).status,401);
});
