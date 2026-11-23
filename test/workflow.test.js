import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Store} from '../src/store.js';
import {AuditLog} from '../src/audit.js';
import {loadConfig} from '../src/config.js';
import {executeGraph,GRAPH,cancelWorkflows,WorkflowBusy,WorkflowFenced} from '../src/workflow.js';
import {runEvent} from '../src/orchestrator.js';
import {demoEvents,demoBusy} from '../src/demoData.js';
import {createProcessing} from '../src/processing.js';
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nl-dag-'));
 const store=new Store(dir);let time=Date.now();
 const event={...demoEvents('alice')[0],id:'event',userId:'alice'};store.insert('events',event);
 const config=loadConfig({ENABLE_WORKFLOW_GRAPH:'true'});const audit=new AuditLog(store);
 const calls={};const handlers=Object.fromEntries(GRAPH.map(n=>[n.id,{run:async()=>{calls[n.id]=(calls[n.id]||0)+1;return {ok:true};},validate:x=>x?.ok===true,...(n.id==='review'?{commit:async()=>({state:'approval_pending'})}:{})}]));
 return {store,dir,event,config,audit,handlers,calls,now:()=>time,advance:n=>time+=n,services:{getBusy:async()=>demoBusy()},clean:()=>fs.rmSync(dir,{recursive:true,force:true})};
}
test('graph survives an interrupted reader after calendar checkpoint without repeating extraction',async()=>{
 const f=fixture();try{
  const original=f.handlers.draft.run;f.handlers.draft.run=async()=>{throw Error('synthetic interruption');};
  await assert.rejects(executeGraph(f));const first=f.store.all('runs')[0];assert.deepEqual(first.workflow.completed,['extract','calendar']);
  f.handlers.draft.run=original;
  const reopened=new Store(f.dir);const r=await executeGraph({...f,store:reopened});
  assert.equal(r.id,first.id);assert.equal(r.state,'approval_pending');assert.equal(f.calls.extract,1);assert.equal(f.calls.calendar,1);assert.equal(r.workflow.attempts,2);
 }finally{f.clean();}
});
test('concurrent owners of one run are fenced while claim lease is live',async()=>{
 const f=fixture();try{
  let release,entered;const started=new Promise(r=>entered=r);const gate=new Promise(r=>release=r);
  f.handlers.extract.run=async()=>{entered();await gate;return {ok:true};};const a=executeGraph(f);await started;
  await assert.rejects(executeGraph(f),WorkflowBusy);release();await a;
  assert.equal(f.store.all('runs').length,1);
 }finally{f.clean();}
});
test('expired worker cannot checkpoint after replacement worker finishes',async()=>{
 const f=fixture();try{
  let release,entered;const started=new Promise(r=>entered=r);const gate=new Promise(r=>release=r);let calls=0;
  f.handlers.extract.run=async()=>{if(++calls===1){entered();await gate;}return {ok:true};};
  const a=executeGraph({...f,leaseMs:100});await started;f.advance(101);
  const b=await executeGraph(f);release();await assert.rejects(a,WorkflowFenced);
  assert.equal(f.store.get('runs',b.id).workflow.attempts,2);assert.equal(f.store.get('runs',b.id).steps.length,6);
 }finally{f.clean();}
});
test('cancellation fences late output and leaves another owner untouched',async()=>{
 const f=fixture();try{
  let release,entered;const started=new Promise(r=>entered=r);const gate=new Promise(r=>release=r);
  f.handlers.extract.run=async()=>{entered();await gate;return {ok:true};};const a=executeGraph(f);await started;
  await cancelWorkflows(f.store,'bob');assert.notEqual(f.store.all('runs')[0].state,'cancelled');
  await cancelWorkflows(f.store,'alice');release();await assert.rejects(a,WorkflowFenced);
  assert.equal(f.store.all('runs')[0].state,'cancelled');assert.deepEqual(f.store.all('runs')[0].workflow.completed,[]);
 }finally{f.clean();}
});
test('source owner and changed source are rejected before reusing checkpoints',async()=>{
 const f=fixture();try{
  await assert.rejects(executeGraph({...f,event:{...f.event,userId:'bob'}}),/owner/);
  f.handlers.calendar.run=async()=>{throw Error('stop');};await assert.rejects(executeGraph(f));
  await f.store.update('events',f.event.id,{bodyText:'changed'});
  await assert.rejects(executeGraph({...f,event:f.store.get('events',f.event.id)}),/source changed/);
 }finally{f.clean();}
});
test('malformed saved outputs cannot reach later graph steps',async()=>{
 const f=fixture();try{
  f.handlers.calendar.run=async()=>{throw Error('stop');};await assert.rejects(executeGraph(f));
  const r=f.store.all('runs')[0];await f.store.update('runs',r.id,{workflow:{...r.workflow,outputs:{extract:{ok:false}}}});
  await assert.rejects(executeGraph(f),/saved workflow output/);assert.equal(f.calls.draft,undefined);
 }finally{f.clean();}
});
test('oversized and invalid new outputs never commit',async()=>{
 const f=fixture();try{
  f.handlers.extract.run=async()=>({ok:true,huge:'x'.repeat(49000)});await assert.rejects(executeGraph(f),/Invalid workflow output/);
  assert.deepEqual(f.store.all('runs')[0].workflow.completed,[]);
 }finally{f.clean();}
});
test('retry budget is bounded and errors never persist provider text',async()=>{
 const f=fixture();try{
  f.handlers.extract.run=async()=>{throw Error('sensitive-provider-error');};for(let i=0;i<3;i++)await assert.rejects(executeGraph(f));
  const r=await executeGraph(f);assert.equal(r.workflow.attempts,3);assert.equal(r.state,'failed');assert.ok(!JSON.stringify(r).includes('sensitive-provider-error'));
 }finally{f.clean();}
});
test('legacy runs remain unchanged and unknown workflow versions fail closed',async()=>{
 const f=fixture();try{
  const legacy={id:'legacy',userId:'alice',eventId:f.event.id,state:'failed',steps:[]};await f.store.insert('runs',legacy);
  assert.deepEqual(await executeGraph(f),legacy);await f.store.update('runs','legacy',{workflow:{version:55}});
  await assert.rejects(executeGraph(f),/Unsupported workflow/);
 }finally{f.clean();}
});
test('read-only graph produces one private pending card and never calls createDraft',async()=>{
 const f=fixture();try{
  let writes=0;const services={...f.services,createDraft:async()=>writes++};
  const r=await runEvent({...f,services});assert.equal(r.state,'approval_pending');
  await runEvent({...f,services});assert.equal(f.store.all('approvals').length,1);assert.equal(writes,0);assert.equal(f.store.all('actions').length,0);
  assert.deepEqual(r.workflow.completed,GRAPH.map(n=>n.id));assert.equal((await f.audit.verify()).ok,true);
 }finally{f.clean();}
});
test('feature rollback pauses existing graph without deleting it; re-enable resumes',async()=>{
 const f=fixture();try{
  const getBusy=async()=>{throw Error('calendar down');};await assert.rejects(runEvent({...f,services:{getBusy}}));
  const id=f.store.all('runs')[0].id;f.config.enableWorkflowGraph=false;
  await assert.rejects(runEvent(f),/paused/);assert.equal(f.store.all('runs')[0].id,id);
  f.config.enableWorkflowGraph=true;const r=await runEvent(f);assert.equal(r.id,id);assert.equal(r.state,'approval_pending');
 }finally{f.clean();}
});
test('new graph is opt in and cannot be used with provider writes enabled',async()=>{
 const f=fixture();try{
  f.config.enableDrafts=true;await assert.rejects(runEvent(f),/read-only/);assert.equal(f.store.all('runs').length,0);
  assert.equal(loadConfig({}).enableWorkflowGraph,false);
 }finally{f.clean();}
});
test('review boundary refreshes live calendar and delegation after an interrupted attempt',async()=>{
 const f=fixture();try{
  let calendarReads=0;const services={getBusy:async()=>{if(++calendarReads===3)throw Error('review interruption');return demoBusy();}};
  await assert.rejects(runEvent({...f,services}));const r=f.store.all('runs')[0];assert.deepEqual(r.workflow.completed,['extract','calendar','draft','verify','policy']);
  await f.store.insert('delegations',{id:'d',userId:'alice',levels:{'draft.create':'L0'}});
  const done=await runEvent({...f,services});assert.equal(done.id,r.id);assert.ok(calendarReads>=4);
  assert.equal(done.state,'done');assert.equal(f.store.all('approvals').length,0);
 }finally{f.clean();}
});
test('processing retry reuses graph id and kill-switch cancels graph claims',async()=>{
 const f=fixture();try{
  const config={...f.config,mode:()=> 'demo'};
  const p=createProcessing({...f,config,services:f.services,syncGmail:async()=>({})});
  const j=await p.queue.enqueue('alice','event','event',{eventId:'event'});await p.tick();
  assert.equal(f.store.get('jobs',j.id).status,'done');assert.equal(f.store.all('runs')[0].state,'approval_pending');
  await p.cancel('alice');assert.equal(f.store.all('runs')[0].state,'approval_pending');
 }finally{f.clean();}
});
test('queue cancellation during I/O prevents any later checkpoint or review',async()=>{
 const f=fixture();try{
  const {WorkQueue}=await import('../src/workQueue.js');const q=new WorkQueue({store:f.store});
  const queued=await q.enqueue('alice','event','event',{eventId:'event'});const job=await q.claim();
  let release,entered;const started=new Promise(r=>entered=r);const gate=new Promise(r=>release=r);
  f.handlers.extract.run=async()=>{entered();await gate;return {ok:true};};
  const work=executeGraph({...f,jobContext:{id:queued.id,claimId:job.claimId}});await started;await q.cancel('alice');release();
  await assert.rejects(work,WorkflowFenced);assert.equal(f.store.all('runs')[0].steps.length,0);
 }finally{f.clean();}
});
test('PostgreSQL checkpoint and local approval roll back atomically on commit failure',async()=>{
 const f=fixture();const {PGlite}=await import('@electric-sql/pglite');const {PgStore}=await import('../src/pgStore.js');
 const db=new PGlite();const store=new PgStore((s,p)=>db.query(s,p),work=>db.transaction(tx=>work((s,p)=>tx.query(s,p))));
 try{
  await store.ensureSchema();await store.insert('events',f.event);
  f.handlers.review.commit=async tx=>{await tx.insert('approvals',{id:'a',userId:'alice'});throw Error('transaction interruption');};
  await assert.rejects(executeGraph({...f,store}));assert.equal((await store.all('approvals')).length,0);
  const first=(await store.all('runs'))[0];assert.deepEqual(first.workflow.completed,['extract','calendar','draft','verify','policy']);
  f.handlers.review.commit=async tx=>{await tx.insert('approvals',{id:'a',userId:'alice'});return {state:'approval_pending'};};
  const resumed=await executeGraph({...f,store});assert.equal(resumed.id,first.id);assert.equal((await store.all('approvals')).length,1);
  assert.equal(f.calls.extract,1);assert.equal((await new AuditLog(store).verify()).ok,true);
 }finally{await db.close();f.clean();}
});
test('injection and no-reply graph paths terminate before draft or card',async()=>{
 for(const index of [1,2]){
  const f=fixture();try{
   const event={...demoEvents('alice')[index],id:'event',userId:'alice'};await f.store.update('events','event',event);
   const r=await runEvent({...f,event});assert.equal(r.state,index===1?'done':'blocked');assert.equal(f.store.all('approvals').length,0);
  }finally{f.clean();}
 }
});
test('PostgreSQL graph resumes saved outputs after database close and reopen',async()=>{
 const f=fixture();const {PGlite}=await import('@electric-sql/pglite');const {PgStore}=await import('../src/pgStore.js');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nl-workflow-pg-'));let db;
 const open=async()=>{db=new PGlite(dir);const s=new PgStore((sql,p)=>db.query(sql,p),work=>db.transaction(tx=>work((sql,p)=>tx.query(sql,p))));await s.ensureSchema();return s;};
 try{
  let store=await open();await store.insert('events',f.event);f.handlers.draft.run=async()=>{throw Error('restart');};
  await assert.rejects(executeGraph({...f,store}));const id=(await store.all('runs'))[0].id;await db.close();
  store=await open();f.handlers.draft.run=async()=>({ok:true});const r=await executeGraph({...f,store});
  assert.equal(r.id,id);assert.equal(r.state,'approval_pending');assert.equal(f.calls.extract,1);assert.equal(f.calls.calendar,1);
 }finally{if(db)await db.close();fs.rmSync(dir,{recursive:true,force:true});f.clean();}
});
test('PostgreSQL JSONB field ordering preserves real pipeline replay validators',async()=>{
 const f=fixture();const {PGlite}=await import('@electric-sql/pglite');const {PgStore}=await import('../src/pgStore.js');
 const db=new PGlite();const store=new PgStore((s,p)=>db.query(s,p),work=>db.transaction(tx=>work((s,p)=>tx.query(s,p))));
 try{
  await store.ensureSchema();await store.insert('events',f.event);let fail=true;
  const services={getBusy:async()=>{if(fail)throw Error('pause after extraction');return demoBusy();}};
  await assert.rejects(runEvent({...f,store,services}));fail=false;
  const r=await runEvent({...f,store,services});assert.equal(r.state,'approval_pending');assert.equal(r.workflow.attempts,2);
 }finally{await db.close();f.clean();}
});
test('failed legacy queue run stays legacy after enabling new graph',async()=>{
 const f=fixture();try{
  await f.store.insert('runs',{id:'old',eventId:'event',userId:'alice',state:'failed',steps:[]});
  const p=createProcessing({...f,config:{...f.config,mode:()=> 'demo'},services:f.services,syncGmail:async()=>({})});
  await p.queue.enqueue('alice','event','event',{eventId:'event'});await p.tick();
  const r=f.store.all('runs')[0];assert.equal(r.state,'approval_pending');assert.equal(r.workflow,undefined);
 }finally{f.clean();}
});

test('real graph dispatch binds inference reservations to trusted run and stage',async()=>{
 const{createInferenceMeter,workflowInferenceStatus}=await import('../src/inferenceMeter.js');const f=fixture();try{const reserve=createInferenceMeter(f.store,'alice');f.handlers.extract.run=async()=>{const call=await reserve();await call.settle({prompt_tokens:8,completion_tokens:2,total_tokens:10});return {ok:true};};const r=await executeGraph(f);const status=await workflowInferenceStatus(f.store,'alice',[r.id]);assert.equal(status[r.id].reportedTokens,10);assert.equal(status[r.id].stages[0].stage,'extract');assert.equal(status[r.id].calls,1);}finally{f.clean();}
});
test('bounded reply-only plan performs no Calendar status or busy reads and marks availability not applicable',async()=>{const f=fixture();try{const event={...f.event,bodyText:'Please reply with the blue or green choice.',snippet:''};await f.store.update('events',event.id,event);let reads=0;const services={calendarStatus:async()=>{reads++;throw Error('unexpected status');},getBusy:async()=>{reads++;throw Error('unexpected busy');},createDraft:async()=>{throw Error('write forbidden');}};const r=await runEvent({...f,event,services});assert.equal(r.state,'approval_pending');assert.equal(reads,0);const c=f.store.all('approvals')[0];assert.equal(c.verification.checks.find(c=>c.name==='proposed_slots_free').status,'not-applicable');const stage=r.steps.find(s=>s.name==='calendar');assert.equal(stage.skipped,true);assert.equal(stage.plan.route,'reply-review');assert.equal(stage.plan.limits.calendarStagesPerAttempt,0);await runEvent({...f,event,services});assert.equal(reads,0);}finally{f.clean();}});
test('source-only plan avoids calendar and draft while scheduling still refreshes before review',async()=>{for(const scheduling of [false,true]){const f=fixture();try{const event=scheduling?f.event:{...f.event,bodyText:'Your weekly newsletter. New courses this week.',snippet:''};await f.store.update('events',event.id,event);let reads=0;const services={getBusy:async()=>{reads++;return demoBusy();}};const r=await runEvent({...f,event,services});assert.equal(r.state,scheduling?'approval_pending':'done');assert.equal(reads,scheduling?3:0);const stage=r.steps.find(s=>s.name==='calendar');assert.equal(stage.plan.route,scheduling?'scheduling-review':'source-only');assert.equal(stage.plan.limits.calendarStagesPerAttempt,scheduling?3:0);}finally{f.clean();}}});
test('reply-only resumed checkpoint from before read plans still rechecks Calendar conservatively',async()=>{const f=fixture();try{const event={...f.event,bodyText:'Please reply with the blue or green choice.',snippet:''};await f.store.update('events',event.id,event);let fail=true;const get=f.store.get.bind(f.store);f.store.get=(name,id)=>{if(name==='users'&&fail){fail=false;throw Error('pause before reply');}return get(name,id);};await assert.rejects(runEvent({...f,event}));f.store.get=get;const first=f.store.all('runs')[0];const saved=structuredClone(first.workflow.outputs);delete saved.calendar.plan;await f.store.update('runs',first.id,{workflow:{...first.workflow,outputs:saved}});let reads=0;const r=await runEvent({...f,event,services:{getBusy:async()=>{reads++;return[];},calendarStatus:async()=>({available:true,complete:true})}});assert.equal(r.state,'approval_pending');assert.equal(reads,2);}finally{f.clean();}});
