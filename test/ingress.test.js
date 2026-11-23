import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{PgStore}from'../src/pgStore.js';import{persistIngress,reconcileIngress}from'../src/ingress.js';import{AuditLog}from'../src/audit.js';
const db=new PGlite();const store=new PgStore((q,p)=>db.query(q,p),f=>db.transaction(tx=>f((q,p)=>tx.query(q,p))));const message={id:'mail',from:'Sender <sender@example.invalid>',subject:'Synthetic',bodyText:'Please confirm the sample.'};
test.before(async()=>{await store.ensureSchema();await store.insert('connections',{id:'c',userId:'alice',status:'active'});});test.after(()=>db.close());
test('concurrent ingress atomically deduplicates source, job and audit',async()=>{
 const results=await Promise.all(Array.from({length:8},()=>persistIngress({store,userId:'alice',message})));assert.equal(results.filter(r=>r.created).length,1);assert.equal((await store.all('events')).length,1);assert.equal((await store.all('jobs')).length,1);assert.equal((await store.all('audit')).length,1);assert.equal((await new AuditLog(store).verify()).ok,true);
});
test('missing local job is reconciled without refetching mail or retrying failed work',async()=>{
 const event=(await store.all('events'))[0];await store.remove('jobs',()=>true);const r=await reconcileIngress({store,userId:'alice'});assert.equal(r.queued,1);const job=(await store.all('jobs'))[0];await store.update('jobs',job.id,{status:'failed'});assert.equal((await reconcileIngress({store,userId:'alice'})).queued,0);await store.update('events',event.id,{status:'processed'});await store.remove('jobs',()=>true);assert.equal((await reconcileIngress({store,userId:'alice'})).queued,0);
});
test('disconnect and stale queue claim fence ingress after network reads',async()=>{
 await assert.rejects(persistIngress({store,userId:'bob',message}),/active/);await assert.rejects(persistIngress({store,userId:'alice',message:{...message,id:'new'},jobContext:{id:'missing',claimId:'stale'}}),/fenced/);assert.equal((await store.all('events')).length,1);
});
test('transaction failure cannot save event without queue and audit',async()=>{
 const faulty={mutate:fn=>store.mutate(tx=>fn(new Proxy(tx,{get(target,key){if(key==='insert')return async(name,doc)=>{if(name==='jobs')throw Error('synthetic queue failure');return target.insert(name,doc);};const v=target[key];return typeof v==='function'?v.bind(target):v;}})))};
 await assert.rejects(persistIngress({store:faulty,userId:'alice',message:{...message,id:'rollback'}}),/failure/);assert.equal((await store.findBy('events',{externalId:'rollback'})).length,0);assert.equal((await store.all('audit')).length,1);
});
