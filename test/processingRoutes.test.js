import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import { hmacSign } from '../src/cryptoBox.js';
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'nl-processing-routes-'));
process.env.SESSION_SECRET='synthetic-processing-route-secret-long';
process.env.MASTER_KEY='a'.repeat(64);
process.env.GOOGLE_CLIENT_ID='';process.env.GOOGLE_CLIENT_SECRET='';
const {server,store,config,processing,runMaintenanceScope}=await import('../src/server.js');
let base;const cookies={};const native=globalThis.fetch;
test.before(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;config.baseUrl=base;
  for(const userId of ['alice','bob']){
    const id='route-'+userId;await store.insert('users',{id:userId,email:userId+'@example.invalid'});await store.insert('sessions',{id,userId,createdAt:new Date().toISOString()});
    cookies[userId]=`nl_session=${id}.${hmacSign(config.sessionSecret,id)}`;
  }
});
test.after(async()=>{processing.stop();globalThis.fetch=native;await new Promise(r=>server.close(r));fs.rmSync(process.env.DATA_DIR,{recursive:true,force:true});});
const request=(p,who,method='GET',body)=>native(base+p,{method,headers:{'x-nexuslife-request':'1',...(who?{cookie:cookies[who]}:{})},...(body && method !== 'GET'?{body:JSON.stringify(body)}:{})});
test('processing APIs require an authenticated owner',async()=>{
  for(const [p,m] of [['/api/processing','GET'],['/api/processing','PUT'],['/api/processing/test','POST'],['/api/processing/unknown/retry','POST']])assert.equal((await request(p,null,m,{})).status,401);
});
test('processing preferences default off and never contain provider secrets',async()=>{
  const result=await(await request('/api/processing','alice')).json();assert.equal(result.settings.autoSync,false);assert.equal(result.settings.aiEnabled,false);assert.ok(!JSON.stringify(result).includes('ApiKey'));
});
test('cloud AI and hourly sync each fail closed until prerequisites are met',async()=>{
  assert.equal((await request('/api/processing','alice','PUT',{autoSync:false,aiEnabled:true,consent:'groq-zdr-v1'})).status,409);
  assert.equal((await request('/api/processing','alice','PUT',{autoSync:true,aiEnabled:false})).status,409);
  assert.equal((await request('/api/processing','alice','PUT',{autoSync:'yes',aiEnabled:false})).status,400);
});
test('AI requires consent and remains scoped to the exact workspace',async()=>{
  Object.assign(config,{llmProvider:'groq',groqApiKey:'synthetic-key',groqZdrConfirmed:true,groqModel:'openai/gpt-oss-20b'});
  assert.equal((await request('/api/processing','alice','PUT',{autoSync:false,aiEnabled:true})).status,400);
  assert.equal((await request('/api/processing','alice','PUT',{autoSync:false,aiEnabled:true,consent:'groq-zdr-v1'})).status,200);
  const alice=await(await request('/api/processing','alice')).json();const bob=await(await request('/api/processing','bob')).json();
  assert.equal(alice.settings.aiEnabled,true);assert.ok(alice.settings.consentAt);assert.equal(bob.settings.aiEnabled,false);
});
test('another owner cannot see jobs, retry them, or read their payload',async()=>{
  const job=await runMaintenanceScope(()=>processing.queue.enqueue('alice','event','secret-event',{eventId:'secret-event'}));await store.update('jobs',job.id,{status:'failed'});
  assert.equal((await request('/api/processing/'+job.id+'/retry','bob','POST',{})).status,404);
  const list=await(await request('/api/processing','bob')).json();assert.equal(list.jobs.length,0);
  const own=await(await request('/api/processing','alice')).json();assert.equal(own.jobs[0].payload,undefined);
});
test('synthetic AI check uses a fixed sample instead of request body, requires real provider results, and is bounded',async()=>{
  let captured='';globalThis.fetch=async(url,opts)=>{
    if(!String(url).startsWith('https://api.groq.com/'))return native(url,opts);
    const data=JSON.parse(opts.body);captured+=JSON.stringify(data.messages);
    const extract=data.messages[0].content.includes('extract facts');
    const result=extract?{summary:'Sample choice request',request:'Choose a colour',deadline:null,proposedTimes:[],requestedAction:'reply',attachmentSummary:null,injectionSuspected:false}:{subject:'Re: practice poster',bodyText:'Thanks for sharing.',needsInput:true,questionForUser:'Which colour do you prefer?'};
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]}));
  };
  try{
    const result=await request('/api/processing/test','alice','POST',{text:'private-arbitrary-data'});assert.equal(result.status,200);assert.equal((await result.json()).synthetic,true);assert.ok(!captured.includes('private-arbitrary-data'));
    assert.equal((await request('/api/processing/test','alice','POST',{})).status,200);
    assert.equal((await request('/api/processing/test','alice','POST',{})).status,429);
  }finally{globalThis.fetch=native;}
});
test('turning AI off is effective for future queued work',async()=>{
  assert.equal((await request('/api/processing','alice','PUT',{autoSync:false,aiEnabled:false})).status,200);
  assert.equal((await(await request('/api/processing','alice')).json()).settings.aiEnabled,false);
});
test('budget status exposes only caller attempts, no deployment usage',async()=>{
 const {reserveInferenceAttempt}=await import('../src/inferenceBudget.js');const day=new Date().toISOString().slice(0,10);
 await reserveInferenceAttempt(store,'alice',day);
 const alice=await(await request('/api/processing','alice')).json();const bob=await(await request('/api/processing','bob')).json();
 assert.equal(alice.budget.attempts,1);assert.equal(bob.budget.attempts,0);assert.equal(alice.budget.limit,10);assert.equal(alice.budget.global,undefined);
});

test('temporary workflow diagnostic is removed',async()=>{assert.equal((await request('/api/processing/workflow-check','alice','POST',{})).status,404);});
test('knowledge search requires owner session and returns only owned saved content',async()=>{
 await store.insert('events',{id:'search-a',userId:'alice',subject:'synthetic retrieval example',bodyText:'private alice project'});await store.insert('events',{id:'search-b',userId:'bob',subject:'synthetic retrieval example',bodyText:'private bob project'});
 assert.equal((await request('/api/knowledge/search',null,'POST',{query:'project'})).status,401);
 const r=await request('/api/knowledge/search','alice','POST',{query:'project'});assert.equal(r.status,200);const d=await r.json();assert.equal(d.results.length,1);assert.equal(d.results[0].id,'search-a');assert.ok(!JSON.stringify(d).includes('private bob'));
 assert.equal((await request('/api/knowledge/search','alice','POST',{query:'.*'})).status,400);
});
test('Never delegation is allowed as restrictive even above a numeric ceiling',async()=>{
 const r=await request('/api/delegations','alice','PUT',{levels:{'draft.create':'L4','email.send':'L4',payment:'L4'}});assert.equal(r.status,200);
 const d=await(await request('/api/delegations','alice')).json();assert.equal(d.levels['email.send'],'L4');
 assert.equal((await request('/api/delegations','alice','PUT',{levels:{'email.send':'L3'}})).status,400);
});
test('loosening a Never rule requires fresh explicit step-up, tightening does not',async()=>{
 const denied=await request('/api/delegations','alice','PUT',{levels:{'draft.create':'L2'}});assert.equal(denied.status,409);
 const session=(await store.findBy('sessions',{userId:'alice'}))[0];await store.update('sessions',session.id,{stepUpAt:new Date().toISOString()});assert.equal((await request('/api/delegations','alice','PUT',{levels:{'draft.create':'L2'}})).status,200);
 await store.update('sessions',session.id,{stepUpAt:new Date(Date.now()-301000).toISOString()});assert.equal((await request('/api/delegations','alice','PUT',{levels:{'draft.create':'L4'}})).status,200);assert.equal((await request('/api/delegations','alice','PUT',{levels:{'draft.create':'L2'}})).status,409);
});
test('source synthesis is authenticated, bounded, read-only and owner scoped',async()=>{assert.equal((await request('/api/knowledge/synthesize',null,'POST',{query:'synthetic retrieval'})).status,401);const before=await store.all('audit');const r=await request('/api/knowledge/synthesize','alice','POST',{query:'synthetic retrieval'});assert.equal(r.status,200);const result=await r.json();assert.equal(result.sources.length,1);assert.equal(result.sources[0].id,'search-a');assert.ok(!JSON.stringify(result).includes('private bob'));assert.deepEqual(await store.all('audit'),before);assert.equal((await request('/api/knowledge/synthesize','alice','POST',{query:'.*'})).status,400);});

test('temporary notes and PDF synthesis is owner-scoped, read-only, validated and never contacts providers',async()=>{
 const before=await store.all('audit'),events=await store.all('events');let calls=0;globalThis.fetch=async()=>{calls++;throw Error('Provider forbidden');};
 try{const pdf=fs.readFileSync(new URL('./fixtures/study.pdf',import.meta.url)).toString('base64');const r=await request('/api/knowledge/synthesize','alice','POST',{query:'submit',notes:'Please submit the notes by 2026-12-05.',pdfBase64:pdf});assert.equal(r.status,200);const d=await r.json();assert.ok(d.sources.some(s=>s.kind==='note'));assert.ok(d.sources.some(s=>s.kind==='pdf'));assert.equal(calls,0);assert.deepEqual(await store.all('audit'),before);assert.deepEqual(await store.all('events'),events);
 assert.equal((await request('/api/knowledge/synthesize','alice','POST',{query:'project',notes:'x'.repeat(12001)})).status,400);assert.equal((await request('/api/knowledge/synthesize','alice','POST',{query:'project',pdfBase64:'invalid'})).status,400);
 }finally{globalThis.fetch=native;}
});

test('a suspicious uploaded PDF is held back as a whole without emitting source text',async()=>{
 const pdf=fs.readFileSync(new URL('./fixtures/quarantine.pdf',import.meta.url)).toString('base64');const r=await request('/api/knowledge/synthesize','alice','POST',{query:'instructions',pdfBase64:pdf});assert.equal(r.status,200);const d=await r.json();assert.equal(d.manualHeldBack,1);assert.equal(d.sources.length,0);assert.equal(d.checklist.length,0);
});

test('run measurement reads join only owner-attributed calls and never expose raw budget records',async()=>{
 await store.insert('runs',{id:'measure-alice',userId:'alice',eventId:'search-a',createdAt:new Date().toISOString(),steps:[],state:'done'});await store.insert('budgets',{id:'measure-call-a',userId:'alice',runId:'measure-alice',stage:'extract',reportedTokens:12,usageKnown:true,networkMs:9});await store.insert('budgets',{id:'measure-call-b',userId:'bob',runId:'measure-alice',stage:'draft',reportedTokens:999,usageKnown:true,networkMs:100});
 await store.insert('networkMetrics',{id:'metric-a',userId:'alice',runId:'measure-alice',service:'calendar-freebusy',stage:'verify',durationMs:12,outcome:'response'});await store.insert('networkMetrics',{id:'metric-b',userId:'bob',runId:'measure-alice',service:'calendar-freebusy',stage:'verify',durationMs:999,outcome:'failed'});const r=await(await request('/api/runs','alice')).json();const run=r.runs.find(x=>x.id==='measure-alice');assert.equal(run.services.calls,1);assert.equal(run.services.networkMs,12);assert.equal(run.services.failures,0);assert.equal(run.inference.calls,1);assert.equal(run.inference.reportedTokens,12);assert.ok(!JSON.stringify(r).includes('measure-call'));const work=await(await request('/api/processing','alice')).json();assert.ok(Array.isArray(work.quotaAlerts));
});
test('on-demand PDF review requires owner and current Gmail read-only grant, binds provider source and saves no PDF',async()=>{
 const{CryptoBox}=await import('../src/cryptoBox.js');const box=new CryptoBox(process.env.MASTER_KEY),dek=box.generateDek();await store.update('users','alice',{wrappedDek:box.wrapDek(dek)});
 const bytes=fs.readFileSync(new URL('./fixtures/study.pdf',import.meta.url)),attachment={filename:'study.pdf',mimeType:'application/pdf',size:bytes.length,attachmentId:'testattach',partId:'1'};
 await store.insert('events',{id:'pdf-source',userId:'alice',source:'gmail',externalId:'pdfmessage',threadId:'pdfthread',bodyText:'Please review attached study material.',attachments:[attachment]});
 assert.equal((await request('/api/source/pdf-source/attachments/0/review',null,'POST',{})).status,401);assert.equal((await request('/api/source/pdf-source/attachments/0/review','bob','POST',{})).status,404);
 assert.equal((await request('/api/source/pdf-source/attachments/0/review','alice','POST',{})).status,409);
 await store.insert('connections',{id:'pdf-conn',userId:'alice',provider:'google',status:'active',scopes:['https://www.googleapis.com/auth/gmail.readonly'],encAccessToken:box.encrypt(dek,'synthetic'),accessTokenExpiresAt:new Date(Date.now()+3600000).toISOString()});
 const before=await store.get('events','pdf-source');let reads=0;globalThis.fetch=async(url,opts)=>{assert.equal(opts.method,undefined);reads++;return new Response(JSON.stringify(String(url).includes('/attachments/')?{size:bytes.length,data:bytes.toString('base64url')}:{id:'pdfmessage',threadId:'pdfthread',payload:{mimeType:'multipart/mixed',parts:[{filename:'study.pdf',mimeType:'application/pdf',partId:'1',body:{size:bytes.length,attachmentId:'testattach'}}]}}));};
 try{const r=await request('/api/source/pdf-source/attachments/0/review','alice','POST',{});assert.equal(r.status,200);const out=await r.json();assert.equal(out.pages[0].page,1);assert.equal(out.source.messageId,'pdfmessage');assert.equal(reads,2);assert.deepEqual(await store.get('events','pdf-source'),before);}finally{globalThis.fetch=native;}
});

test('automatic PDF switch is default-off, requires explicit notice and does not widen Gmail scopes',async()=>{
 const bob=await(await request('/api/processing','bob')).json();assert.equal(bob.settings.attachmentsEnabled,false);
 const original=await store.get('connections','pdf-conn');
 assert.equal((await request('/api/processing','alice','PUT',{autoSync:false,aiEnabled:false,attachmentsEnabled:true})).status,400);
 const r=await request('/api/processing','alice','PUT',{autoSync:false,aiEnabled:false,attachmentsEnabled:true,attachmentConsent:'pdf-local-v1'});assert.equal(r.status,200);assert.equal((await r.json()).settings.attachmentsEnabled,true);assert.deepEqual((await store.get('connections','pdf-conn')).scopes,original.scopes);
 assert.equal((await request('/api/processing','alice','PUT',{autoSync:false,aiEnabled:false,attachmentsEnabled:false})).status,200);
});
test('queued inbox sync integrates default-off encrypted PDF review without leaking into source body or AI',async()=>{
 const bytes=fs.readFileSync(new URL('./fixtures/study.pdf',import.meta.url));
 await request('/api/processing','alice','PUT',{autoSync:false,aiEnabled:false,attachmentsEnabled:true,attachmentConsent:'pdf-local-v1'});
 const saved=await store.get('events','pdf-source');await store.remove('events',r=>r.id==='pdf-source');const {CryptoBox}=await import('../src/cryptoBox.js');const box=new CryptoBox(process.env.MASTER_KEY),dek=box.unwrapDek((await store.get('users','alice')).wrappedDek);await store.update('connections','pdf-conn',{encRefreshToken:box.encrypt(dek,'synthetic-refresh')});
 const reads=[];globalThis.fetch=async(url)=>{reads.push(String(url));assert.ok(String(url).startsWith('https://gmail.googleapis.com/'));return new Response(JSON.stringify(String(url).includes('/attachments/')?{size:bytes.length,data:bytes.toString('base64url')}:String(url).includes('/pdfmessage?')?{id:'pdfmessage',threadId:'pdfthread',payload:{mimeType:'multipart/mixed',headers:[{name:'Subject',value:'Practice PDF'}],parts:[{filename:'study.pdf',mimeType:'application/pdf',partId:'1',body:{size:bytes.length,attachmentId:'testattach'}}]}}:{messages:[{id:'pdfmessage'}]}));};
 try{
  await runMaintenanceScope(async()=>{await processing.queue.enqueue('alice','sync','pdf-integration');await store.remove('jobs',r=>r.kind!=='sync'||r.key!=='pdf-integration');await processing.queue.tick({limit:1});});
  const event=(await store.findBy('events',{userId:'alice',externalId:'pdfmessage'}))[0];assert.ok(event,JSON.stringify(await store.findBy('jobs',{userId:'alice'})));const reviews=await store.findBy('attachmentReviews',{userId:'alice',eventId:event.id});assert.equal(reviews.length,1);assert.equal(reviews[0].status,'ready');assert.ok(reviews[0].encReview.startsWith('v1:'));assert.ok(!JSON.stringify(event).includes('practice report'));
  const source=await(await request('/api/source/'+event.id,'alice')).json();assert.equal(source.pdfReviews[0].review.pages[0].page,1);assert.equal((await request('/api/source/'+event.id,'bob')).status,404);assert.equal(reads.filter(u=>u.includes('/attachments/')).length,1);const count=reads.length;const knowledge=await(await request('/api/knowledge/synthesize','alice','POST',{query:'practice report'})).json();assert.equal(knowledge.sources.filter(s=>s.kind==='saved-pdf').length,1);assert.equal(knowledge.sources.find(s=>s.kind==='saved-pdf').eventId,event.id);assert.equal(reads.length,count);const other=await(await request('/api/knowledge/synthesize','bob','POST',{query:'practice report'})).json();assert.equal(other.sources.filter(s=>s.kind==='saved-pdf').length,0);
 }finally{globalThis.fetch=native;await request('/api/processing','alice','PUT',{autoSync:false,aiEnabled:false,attachmentsEnabled:false});}
});
test('related-source mode is authenticated, owner bound, request-local and has no saved changes',async()=>{assert.equal((await request('/api/knowledge/search',null,'POST',{query:'retrieval',mode:'related'})).status,401);const before=await store.all('audit'),events=await store.all('events');const r=await request('/api/knowledge/search','alice','POST',{query:'synthetic retrieval',mode:'related'});assert.equal(r.status,200);const d=await r.json();assert.equal(d.method,'local-sparse-concepts-v1');assert.ok(d.results.some(x=>x.id==='search-a'));assert.ok(!JSON.stringify(d).includes('private bob'));assert.deepEqual(await store.all('audit'),before);assert.deepEqual(await store.all('events'),events);});
test('structured context CRUD is owner-bound, encrypted, explicit and exportable without executable authority',async()=>{
 assert.equal((await request('/api/context-records',null)).status,401);
 const input={kind:'decision',status:'active',title:'Synthetic report choice',text:'Use a blue chart because it reads clearly.',sourceIds:['search-a']};
 assert.equal((await request('/api/context-records','bob','POST',input)).status,400);
 const created=await request('/api/context-records','alice','POST',input);assert.equal(created.status,200);const{id}=await created.json();
 const raw=await store.get('contextRecords',id);assert.ok(raw.encRecord.startsWith('v1:'));assert.ok(!JSON.stringify(raw).includes('blue chart'));
 let list=await(await request('/api/context-records','alice')).json();assert.equal(list.records.find(r=>r.id===id).text,input.text);assert.equal(list.records.find(r=>r.id===id).sources[0].available,true);
 assert.equal((await(await request('/api/context-records','bob')).json()).records.length,0);
 assert.equal((await request('/api/context-records/'+id,'bob','PUT',{...input,sourceIds:[]})).status,404);assert.equal((await request('/api/context-records/'+id,'bob','DELETE')).status,404);
 assert.equal((await request('/api/context-records/'+id,'alice','PUT',{...input,status:'superseded'})).status,200);
 const exported=await(await request('/api/workspace/export','alice')).json();assert.equal(exported.data.contextRecords.find(r=>r.id===id).record.status,'superseded');assert.ok(!JSON.stringify(exported.data.contextRecords).includes('encRecord'));
 assert.equal((await request('/api/context-records','alice','POST',{...input,kind:'authority'})).status,400);
 assert.equal((await request('/api/context-records','alice','POST',{...input,text:'x'.repeat(4001)})).status,400);
 await store.remove('events',e=>e.id==='search-a');list=await(await request('/api/context-records','alice')).json();assert.equal(list.records.find(r=>r.id===id).sources[0].available,false);
 assert.equal((await request('/api/context-records/'+id,'alice','DELETE')).status,200);assert.equal(await store.get('contextRecords',id),null);
});
test('encrypted active decision enters retrieval as context, superseded state invalidates next request',async()=>{const body={kind:'decision',status:'active',title:'Synthetic layout context',text:'Use readable synthetic headings.',sourceIds:[]};const created=await request('/api/context-records','alice','POST',body);assert.equal(created.status,200);const{id}=await created.json();for(const mode of [undefined,'related']){const d=await(await request('/api/knowledge/search','alice','POST',{query:'synthetic headings',mode})).json();assert.ok(d.results.some(r=>r.id===id&&r.kind==='decision'));const foreign=await(await request('/api/knowledge/search','bob','POST',{query:'synthetic headings',mode})).json();assert.ok(!foreign.results.some(r=>r.id===id));}assert.equal((await request('/api/context-records/'+id,'alice','PUT',{...body,status:'superseded'})).status,200);const d=await(await request('/api/knowledge/search','alice','POST',{query:'synthetic headings'})).json();assert.ok(!d.results.some(r=>r.id===id));await request('/api/context-records/'+id,'alice','DELETE');});

test('low-priority batching stays owner opt-in and rejects invalid settings',async()=>{
 assert.equal((await request('/api/processing','bob','PUT',{autoSync:false,aiEnabled:false,lowPriorityBatchEnabled:'yes'})).status,400);
 assert.equal((await request('/api/processing','bob','PUT',{autoSync:false,aiEnabled:false,lowPriorityBatchEnabled:true})).status,200);
 assert.equal((await(await request('/api/processing','bob')).json()).settings.lowPriorityBatchEnabled,true);
 assert.notEqual((await(await request('/api/processing','alice')).json()).settings.lowPriorityBatchEnabled,true);
 assert.equal((await request('/api/processing','bob','PUT',{autoSync:false,aiEnabled:false,lowPriorityBatchEnabled:false})).status,200);
});
