import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { WorkQueue } from '../src/workQueue.js';
import { createProcessing } from '../src/processing.js';
import { AuditLog } from '../src/audit.js';
import { PGlite } from '@electric-sql/pglite';
import { PgStore } from '../src/pgStore.js';
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-work-'));
  const store = new Store(dir); let time = 1800000000000;
  return { dir, store, now: () => time, advance: n => time += n, clean: () => fs.rmSync(dir, { recursive:true, force:true }) };
}
test('queue deduplicates parallel submissions but never across tenants', async () => {
  const f=fixture();try {
    const q=new WorkQueue(f);
    const list=await Promise.all(Array.from({length:15},()=>q.enqueue('alice','event','e1',{eventId:'e1'})));
    assert.equal(new Set(list.map(j=>j.id)).size,1);
    assert.notEqual((await q.enqueue('bob','event','e1')).id,list[0].id);
  }finally{f.clean();}
});
test('queue persists jobs across store restart and completes read-only work once', async () => {
  const f=fixture();try {
    const q=new WorkQueue(f);const j=await q.enqueue('alice','sync','manual');
    let count=0;const restarted=new WorkQueue({...f,store:new Store(f.dir),handlers:{sync:async()=>{count++;return {synced:1};}}});
    assert.equal(await restarted.tick(),1);assert.equal(await restarted.tick(),0);assert.equal(count,1);
    assert.equal(restarted.store.get('jobs',j.id).status,'done');
  }finally{f.clean();}
});
test('claims exclude active leases and stale workers cannot settle a replacement', async()=>{
  const f=fixture();try {
    const a=new WorkQueue(f),b=new WorkQueue(f);await a.enqueue('alice','sync','manual');
    const first=await a.claim();assert.equal(await b.claim(),null);
    f.advance(300001);const second=await b.claim();assert.notEqual(first.claimId,second.claimId);
    assert.equal(await a.settle(first,{status:'done'}),false);
    assert.equal(await b.settle(second,{status:'done'}),true);
  }finally{f.clean();}
});
test('retries are bounded, delayed, private, and owner-scoped', async()=>{
  const f=fixture();try {
    const q=new WorkQueue({...f,handlers:{sync:async()=>{throw Error('secret-token-and-private-body');}}});
    const j=await q.enqueue('alice','sync','manual');
    for(let i=0;i<3;i++){await q.tick();f.advance(3600001);}
    assert.equal(f.store.get('jobs',j.id).status,'failed');
    assert.ok(!JSON.stringify(f.store.get('jobs',j.id)).includes('secret-token'));
    assert.equal(await q.retry('bob',j.id),null);assert.ok(await q.retry('alice',j.id));
  }finally{f.clean();}
});
test('cancellation invalidates active claims and stops queued jobs',async()=>{
  const f=fixture();try {
    const q=new WorkQueue(f);const j=await q.enqueue('alice','sync','manual');const claim=await q.claim();
    await q.cancel('alice');assert.equal(await q.settle(claim,{status:'done'}),false);assert.equal(f.store.get('jobs',j.id).status,'cancelled');
  }finally{f.clean();}
});
test('unsupported job kinds fail closed',async()=>{
  const f=fixture();try {const q=new WorkQueue(f);await assert.rejects(q.enqueue('alice','send','x'));}finally{f.clean();}
});
test('actual PostgreSQL claims and durable tenant lookup use the same queue contract',async()=>{
  const db=new PGlite();try {
    const s=new PgStore((q,p)=>db.query(q,p),fn=>db.transaction(tx=>fn((q,p)=>tx.query(q,p))));await s.ensureSchema();
    const a=new WorkQueue({store:s}),b=new WorkQueue({store:s});await a.enqueue('alice','sync','manual');
    const results=await Promise.all([a.claim(),b.claim()]);assert.equal(results.filter(Boolean).length,1);
    assert.equal((await s.findBy('jobs',{userId:'bob'})).length,0);
  }finally{await db.close();}
});
test('processing defaults opt out and hourly scheduling requires an active connection',async()=>{
  const f=fixture();try {
    let calls=0;const config={mode:()=> 'live'};
    const p=createProcessing({...f,audit:new AuditLog(f.store),config,services:{},syncGmail:async()=>{calls++;return {synced:0};}});
    assert.equal((await p.settings('alice')).autoSync,false);
    await p.save('alice',{autoSync:true,aiEnabled:false});await p.tick();assert.equal(calls,0);
    await f.store.insert('connections',{id:'c',userId:'alice',status:'active'});
    await p.tick();assert.equal(calls,1);await p.tick();assert.equal(calls,1);
    f.advance(3600001);await p.tick();assert.equal(calls,2);
  }finally{f.clean();}
});
test('processing cannot enable inference without a configured private provider',async()=>{
  const f=fixture();try {
    const p=createProcessing({...f,audit:new AuditLog(f.store),config:{},services:{},syncGmail:async()=>{}});
    await assert.rejects(p.save('alice',{aiEnabled:true}));
  }finally{f.clean();}
});
test('processing cannot read another tenant event or invoke write services',async()=>{
  const f=fixture();try {
    let writes=0;const config={mode:()=> 'live',enableCalendar:false};
    const p=createProcessing({...f,audit:new AuditLog(f.store),config,services:{createDraft:async()=>writes++},syncGmail:async()=>{}});
    await f.store.insert('connections',{id:'c',userId:'alice',status:'active'});
    await f.store.insert('events',{id:'e',userId:'bob',bodyText:'Please reply.'});
    const j=await p.queue.enqueue('alice','event','e',{eventId:'e'});await p.tick();
    assert.equal((await f.store.get('jobs',j.id)).status,'queued');assert.equal((await f.store.all('runs')).length,0);assert.equal(writes,0);
  }finally{f.clean();}
});
test('claims rotate owners and exclude concurrent jobs for an active owner',async()=>{
 const f=fixture();try{
  const q=new WorkQueue(f);
  await q.enqueue('alice','sync','a1');await q.enqueue('alice','sync','a2');await q.enqueue('bob','sync','b1');
  const a=await q.claim();assert.equal(a.userId,'alice');
  const b=await q.claim();assert.equal(b.userId,'bob');assert.equal(await q.claim(),null);
  await q.settle(a,{status:'done'});await q.settle(b,{status:'done'});f.advance(1);
  await q.enqueue('bob','sync','b2');const next=await q.claim();assert.equal(next.userId,'alice');
 }finally{f.clean();}
});
test('owner rotation remains fair when claims share identical wall clock time',async()=>{
 const f=fixture();try{
  const q=new WorkQueue(f);await q.enqueue('alice','sync','a1');await q.enqueue('alice','sync','a2');await q.enqueue('bob','sync','b1');
  const first=await q.claim();await q.settle(first,{status:'done'});const second=await q.claim();assert.equal(second.userId,'bob');assert.ok(second.claimOrder>first.claimOrder);
 }finally{f.clean();}
});
test('disabled graph versions stay unclaimed across retries, preserve quota/checkpoints and resume when enabled',async()=>{
 const db=new PGlite();try{
 const store=new PgStore((q,p)=>db.query(q,p),f=>db.transaction(tx=>f((q,p)=>tx.query(q,p))));await store.ensureSchema();let time=1800000000000;const config={mode:()=> 'live',enableWorkflowGraph:true,enableParallelWorkflow:false};
 await store.insert('events',{id:'pause-event',userId:'alice',demo:true,bodyText:'Please confirm by replying.',from:'sender@example.invalid',participants:['sender@example.invalid']});
 // Real dispatcher checkpoints, interrupted at pure calendar work.
 const{executeGraph,GRAPH_V2}=await import('../src/workflow.js');const handlers=Object.fromEntries(GRAPH_V2.map(n=>[n.id,{run:async()=>({ok:true}),validate:v=>v?.ok===true}]));handlers.calendar.run=async()=>{throw Error('synthetic interruption');};
 await assert.rejects(executeGraph({store,event:await store.get('events','pause-event'),version:2,handlers,now:()=>time}));const initial=(await store.all('runs'))[0];
 const processing=createProcessing({store,audit:new AuditLog(store),config,services:{},syncGmail:async()=>({}),now:()=>time});const job=await processing.queue.enqueue('alice','event','pause-event',{eventId:'pause-event'});
 for(let i=0;i<6;i++){await processing.queue.tick();time+=3600000;}
 assert.equal((await store.get('jobs',job.id)).attempts,0);assert.equal((await store.get('jobs',job.id)).status,'queued');assert.deepEqual(await store.get('runs',initial.id),initial);assert.equal((await store.all('budgets')).length,0);
 config.enableParallelWorkflow=true;const claimed=await processing.queue.claim();assert.equal(claimed.id,job.id);assert.equal(claimed.attempts,1);await processing.queue.settle(claimed,{status:'queued',availableAt:new Date(time).toISOString()});
 // Graph flag also pauses v1, but does not prevent unrelated sync jobs.
 config.enableWorkflowGraph=false;await store.update('runs',initial.id,{workflow:{...initial.workflow,version:1}});const sync=await processing.queue.enqueue('bob','sync','manual');assert.equal((await processing.queue.claim()).id,sync.id);assert.equal((await store.get('jobs',job.id)).attempts,1);
 config.enableWorkflowGraph=true;assert.equal((await processing.queue.claim()).id,job.id);
 }finally{await db.close();}
});
