import test from 'node:test';import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';import {PgStore} from '../src/pgStore.js';
import {CryptoBox} from '../src/cryptoBox.js';import {ContentStore,rewriteContent,CONTENT_COLLECTIONS} from '../src/contentStore.js';
import {AuditLog} from '../src/audit.js';import {exportWorkspace,deleteWorkspaceData} from '../src/privacy.js';
const db=new PGlite();const raw=new PgStore((q,p)=>db.query(q,p),f=>db.transaction(tx=>f((q,p)=>tx.query(q,p))));
const box=new CryptoBox('a'.repeat(64));let store;
test.before(async()=>{await raw.ensureSchema();for(const id of ['alice','bob'])await raw.insert('users',{id,wrappedDek:box.wrapDek(box.generateDek())});store=new ContentStore(raw,box,{writeEncrypted:true});});
test.after(()=>db.close());
test('new protected documents persist ciphertext, route metadata only, and random nonces',async()=>{
 for(const name of CONTENT_COLLECTIONS){const doc={id:name,userId:'alice',eventId:'source',externalId:'mail-1',subject:'synthetic-private-subject',bodyText:'synthetic-private-content',nested:{a:[1,2]}};await store.insert(name,doc);assert.deepEqual(await store.get(name,name),doc);const persisted=await raw.get(name,name);assert.ok(persisted.contentEnvelope);assert.ok(!JSON.stringify(persisted).includes('synthetic-private'));const a=await store.encode(name,doc),b=await store.encode(name,doc);assert.notEqual(a.contentEnvelope.body,b.contentEnvelope.body);}
});
test('functional updates and upserts replace ciphertext without leaking old fields',async()=>{
 await store.update('events','events',d=>({count:(d.count||0)+1}));await store.upsertBy('events',{externalId:'mail-1',userId:'alice'},{id:'ignored',state:'open'});
 assert.equal((await store.get('events','events')).count,1);assert.equal((await store.get('events','events')).state,'open');assert.equal(await store.get('events','ignored'),null);
 assert.equal((await raw.get('events','events')).count,undefined);
 assert.equal((await store.insertOnce('events',{externalId:'mail-1',userId:'alice'},{id:'dup',userId:'alice'}))[1],false);
});
test('owner filters, decrypted predicates, and removal keep other owners isolated',async()=>{
 await store.insert('events',{id:'bob-event',userId:'bob',state:'open',bodyText:'bob-data'});
 assert.deepEqual((await store.findBy('events',{userId:'bob',state:'open'})).map(d=>d.id),['bob-event']);
 assert.deepEqual(await store.findBy('events',{userId:'bob',state:'closed'}),[]);
 assert.equal(await store.remove('events',d=>d.userId==='bob'),1);assert.ok(await store.get('events','events'));
 await assert.rejects(store.update('events','events',{userId:'bob'}),/owner/);
});
test('tampered routing, collection, ciphertext, owner, version and missing key fail closed',async()=>{
 const good=await raw.get('events','events');
 for(const bad of [{...good,id:'other'},{...good,userId:'bob'},{...good,eventId:'changed'},{...good,contentEnvelope:{...good.contentEnvelope,version:2}},{...good,extra:'plaintext'},{...good,contentEnvelope:{...good.contentEnvelope,body:Buffer.from('broken').toString('base64')}}])await assert.rejects(store.decode('events',bad));
 await assert.rejects(store.decode('runs',good));await assert.rejects(store.encode('events',{id:'missing',userId:'absent'}),/key/);
 await assert.rejects(new ContentStore(raw,new CryptoBox('b'.repeat(64))).get('events','events'));
 assert.throws(()=>new ContentStore(raw,new CryptoBox()),/Persistent/);
});
test('mixed legacy reads and transactional migration/rollback retain exact documents and audit chain',async()=>{
 await raw.insert('events',{id:'legacy',userId:'bob',bodyText:'legacy synthetic private',state:'new'});
 const audit=new AuditLog(store);await audit.append('alice','synthetic.test',{eventId:'events'});
 const before=await store.all('events');const log=await raw.all('audit');
 assert.equal((await rewriteContent(raw,box,{encrypt:true})).encrypted,true);
 assert.deepEqual(await store.all('events'),before);assert.ok(!(JSON.stringify(await raw.all('events'))).includes('legacy synthetic private'));
 assert.deepEqual(await raw.all('audit'),log);assert.equal((await audit.verify()).ok,true);
 await rewriteContent(raw,box,{encrypt:false});assert.deepEqual(await raw.all('events'),before);
 await rewriteContent(raw,box,{encrypt:true});assert.deepEqual(await store.all('events'),before);
});
test('missing key aborts the entire database migration, never partially rewrites',async()=>{
 await raw.insert('events',{id:'orphan',userId:'missing-user',bodyText:'synthetic orphan'});const before=await raw.all('events');
 await assert.rejects(rewriteContent(raw,box,{encrypt:true}),/key/);assert.deepEqual(await raw.all('events'),before);
 await raw.remove('events',d=>d.id==='orphan');
});
test('transaction interruption rolls back encrypted effects and audit checkpoints together',async()=>{
 const before=await raw.all('audit');await assert.rejects(store.mutate(async tx=>{await tx.insert('events',{id:'aborted',userId:'alice',bodyText:'never commit'});await new AuditLog(tx)._append('alice','test.abort',{});throw Error('forced');}));
 assert.equal(await store.get('events','aborted'),null);assert.deepEqual(await raw.all('audit'),before);
});
test('export decrypts content and workspace deletion leaves retained audit verifiable',async()=>{
 const exported=await exportWorkspace({store,userId:'alice',box});assert.ok(exported.data.events[0].bodyText);assert.equal(exported.data.events[0].contentEnvelope,undefined);
 assert.equal((await deleteWorkspaceData({store,userId:'alice'})).ok,true);assert.equal((await raw.findBy('events',{userId:'alice'})).length,0);assert.ok((await raw.findBy('events',{userId:'bob'})).length);assert.equal((await new AuditLog(store).verify()).ok,true);
});
test('adapter defaults to compatibility writes and is not wired into the live server',async()=>{
 const fs=await import('node:fs');const source=fs.readFileSync(new URL('../src/server.js',import.meta.url),'utf8');assert.ok(!source.includes('contentStore'));assert.equal(new ContentStore(raw,box).writeEncrypted,false);
});
test('encrypted adapter runs the real fixed graph with dedup and source checks',async()=>{
 const {runReadOnlyGraph}=await import('../src/workflowPipeline.js');
 await raw.insert('users',{id:'graph-owner',wrappedDek:box.wrapDek(box.generateDek())});
 const event={id:'graph-event',userId:'graph-owner',from:'sender@example.invalid',subject:'Meeting',bodyText:'Please reply to confirm a meeting.',participants:['sender@example.invalid'],date:'2026-11-23T10:00:00Z'};
 await store.insert('events',event);
 const args={store,event,config:{mode:()=> 'live',enableDrafts:false,sendEnabled:false,enableCalendar:false},services:{calendarStatus:async()=>({available:false,complete:false,note:'Not checked'})}};
 const run=await runReadOnlyGraph(args);assert.equal(run.state,'approval_pending');assert.equal((await runReadOnlyGraph(args)).id,run.id);
 assert.equal((await store.findBy('approvals',{runId:run.id})).length,1);assert.ok((await raw.get('runs',run.id)).contentEnvelope);
 assert.equal((await new AuditLog(store).verify()).ok,true);
});
test('ciphertext and wrapped keys survive database close/reopen with exact payloads',async()=>{
 const fs=await import('node:fs');const os=await import('node:os');const path=await import('node:path');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nl-content-reopen-'));
 const open=async()=>{const d=new PGlite(dir);const r=new PgStore((q,p)=>d.query(q,p),f=>d.transaction(tx=>f((q,p)=>tx.query(q,p))));await r.ensureSchema();return {d,r,s:new ContentStore(r,new CryptoBox('f'.repeat(64)),{writeEncrypted:true})};};
 let a;try{a=await open();const b=new CryptoBox('f'.repeat(64));await a.r.insert('users',{id:'u',wrappedDek:b.wrapDek(b.generateDek())});await a.s.insert('events',{id:'e',userId:'u',bodyText:'reopen private',nested:{x:42}});await a.d.close();a=await open();assert.deepEqual(await a.s.get('events','e'),{id:'e',userId:'u',bodyText:'reopen private',nested:{x:42}});assert.ok(!JSON.stringify(await a.r.all('events')).includes('reopen private'));}finally{if(a)await a.d.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('bounded migration checkpoints resume, reject direction changes and reverse without data loss',async()=>{
 const {rewriteContentBatch}=await import('../src/contentStore.js');
 const before=await store.all('events');let state;
 for(let i=0;i<100;i++){state=await rewriteContentBatch(raw,box,{migrationId:'content-test-forward',encrypt:true,batchSize:1});if(state.done)break;}
 assert.equal(state.done,true);assert.deepEqual(await store.all('events'),before);
 assert.deepEqual(await rewriteContentBatch(raw,box,{migrationId:'content-test-forward',encrypt:true}),state);
 await assert.rejects(rewriteContentBatch(raw,box,{migrationId:'content-test-forward',encrypt:false}),/mismatch/);
 for(let i=0;i<100;i++){state=await rewriteContentBatch(raw,box,{migrationId:'content-test-back',encrypt:false,batchSize:2});if(state.done)break;}
 assert.equal(state.done,true);assert.deepEqual(await raw.all('events'),before);
});
test('a failed migration batch rolls back its ciphertext and checkpoint together',async()=>{
 const {rewriteContentBatch}=await import('../src/contentStore.js');
 await raw.insert('events',{id:'batch-keyless',userId:'absent',bodyText:'synthetic only'});const before=await raw.all('events');
 await assert.rejects(rewriteContentBatch(raw,box,{migrationId:'content-test-failure',encrypt:true,batchSize:50}),/key/);
 assert.deepEqual(await raw.all('events'),before);assert.equal(await raw.get('contentMigrations','content-test-failure'),null);
 await raw.remove('events',d=>d.id==='batch-keyless');
});
test('bounded scan caps batch size and a corrupt checkpoint fails closed',async()=>{
 const {rewriteContentBatch}=await import('../src/contentStore.js');
 await assert.rejects(raw.scanAfter('events',0,51),/bounded/);await assert.rejects(raw.scanAfter('events',-1,1),/bounded/);
 await raw.insert('contentMigrations',{id:'content-corrupt',version:1,encrypt:true,collectionIndex:0,cursor:-1,rewritten:0,done:false});
 await assert.rejects(rewriteContentBatch(raw,box,{migrationId:'content-corrupt',encrypt:true}),/checkpoint/);
});
test('offline batch migration resumes after database restart and synthetic backup restores exactly',async()=>{
 const {rewriteContentBatch}=await import('../src/contentStore.js');
 const fs=await import('node:fs');const os=await import('node:os');const path=await import('node:path');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nl-migration-restart-'));const backup=dir+'-backup';const key='9'.repeat(64);
 const open=async where=>{const d=new PGlite(where);const r=new PgStore((q,p)=>d.query(q,p),f=>d.transaction(tx=>f((q,p)=>tx.query(q,p))));await r.ensureSchema();return {d,r};};
 let a,b;try{
  a=await open(dir);const box=new CryptoBox(key);await a.r.insert('users',{id:'u',wrappedDek:box.wrapDek(box.generateDek())});
  const docs=Array.from({length:5},(_,i)=>({id:'e'+i,userId:'u',externalId:'m'+i,bodyText:'synthetic private '+i}));for(const d of docs)await a.r.insert('events',d);
  await a.d.close();a=null;fs.cpSync(dir,backup,{recursive:true});a=await open(dir);
  const first=await rewriteContentBatch(a.r,box,{migrationId:'content-restart',encrypt:true,batchSize:2});assert.equal(first.rewritten,2);await a.d.close();a=await open(dir);
  let state;for(let i=0;i<20;i++){state=await rewriteContentBatch(a.r,new CryptoBox(key),{migrationId:'content-restart',encrypt:true,batchSize:2});if(state.done)break;}
  assert.equal(state.done,true);assert.equal(state.rewritten,5);assert.deepEqual(await new ContentStore(a.r,box).all('events'),docs);
  const rawRows=await a.r.all('events');assert.ok(!JSON.stringify(rawRows).includes('synthetic private'));assert.ok(rawRows.every(x=>x.contentEnvelope));
  b=await open(backup);assert.deepEqual(await b.r.all('events'),docs);assert.equal(await b.r.get('contentMigrations','content-restart'),null);
 }finally{if(a)await a.d.close();if(b)await b.d.close();fs.rmSync(dir,{recursive:true,force:true});fs.rmSync(backup,{recursive:true,force:true});}
});
