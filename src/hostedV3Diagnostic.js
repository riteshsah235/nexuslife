// Temporary fixed-fixture hosted acceptance. Remove after evidence/cleanup.
import{createProcessing}from'./processing.js';import{AuditLog}from'./audit.js';
const PREFIX='diagnostic-v3-20261124-9e64d2:';
const OWNER='synthetic-v3-20261124-9e64d2';
const NAMES=['events','runs','approvals','actions','jobs','audit','users','delegations','connections','processing','budgets','meta'];
export class DiagnosticStore{
 constructor(raw){this.raw=raw;}
 name(n){if(!NAMES.includes(n))throw Error('Synthetic collection denied');return PREFIX+n;}
 validate(d){if(d&&(d.userId!==OWNER||d.diagnostic!==PREFIX))throw Error('Synthetic isolation failed');return d;}
 async all(n){const rows=await this.raw.all(this.name(n));if(rows.length>40)throw Error('Synthetic row bound exceeded');return rows.map(d=>this.validate(d));}
 async get(n,id){return this.validate(await this.raw.get(this.name(n),id));}
 async findBy(n,m){return(await this.all(n)).filter(d=>Object.entries(m).every(([k,v])=>d[k]===v));}
 async find(n,f){return(await this.all(n)).filter(f);}
 async findOne(n,f){return(await this.find(n,f))[0]||null;}
 async insert(n,d){if(d.userId&&d.userId!==OWNER)throw Error('Synthetic owner denied');return this.raw.insert(this.name(n),{...d,userId:OWNER,diagnostic:PREFIX});}
 async update(n,id,p){const old=await this.get(n,id);if(!old)return null;const next={...old,...(typeof p==='function'?p(old):p),id};this.validate(next);return this.raw.update(this.name(n),id,next);}
 async mutate(f){return this.raw.mutate(tx=>f(new DiagnosticStore(tx)));}
 async insertOnce(n,m,d){return this.mutate(async tx=>{const old=(await tx.findBy(n,m))[0];return old?[old,false]:[await tx.insert(n,d),true];});}
 async upsertBy(n,m,d){return this.mutate(async tx=>{const old=(await tx.findBy(n,m))[0];return old?tx.update(n,old.id,d):tx.insert(n,d);});}
 async remove(n,f){const ids=new Set((await this.find(n,f)).map(d=>d.id));return this.raw.remove(this.name(n),d=>ids.has(d.id)&&d.diagnostic===PREFIX&&d.userId===OWNER);}
}
export async function hostedV3Diagnostic(raw){
 // Serialize the fixed namespace across server instances and roll back an
 // unexpected phase failure. Controlled workflow interruption is stored data,
 // not a thrown phase error, so its durable partial checkpoint still commits.
 return raw.mutate(tx=>runHostedV3Diagnostic(tx));
}
async function runHostedV3Diagnostic(raw){
 const store=new DiagnosticStore(raw);const prior=await store.get('meta','fixed');
 if(prior?.phase==='cleaned')return{synthetic:true,phase:'cleaned',remaining:0,receiptRetained:true};
 if(prior?.phase==='complete'){
  await store.mutate(async tx=>{for(const n of NAMES.filter(n=>n!=='meta'))await tx.remove(n,()=>true);await tx.update('meta','fixed',{phase:'cleaned',runId:null});});
  const remaining=(await Promise.all(NAMES.filter(n=>n!=='meta').map(n=>store.all(n)))).flat().length;
  return{synthetic:true,phase:'cleaned',remaining,receiptRetained:true};
 }
 const cfg={mode:()=> 'live',enableWorkflowGraph:true,enableAdaptiveWorkflow:!!prior,enableDrafts:false,sendEnabled:false,llmProvider:'heuristic',inferenceApproved:false,tzOffsetMinutes:330};let fail=!prior;
 const p=createProcessing({store,audit:new AuditLog(store),config:cfg,now:()=>Date.now()+(prior?7200000:3600000),services:{calendarStatus:async()=>{if(fail)throw Error('Controlled synthetic interruption');return{available:false,complete:false,label:'synthetic unavailable'};},getBusy:async()=>{throw Error('No synthetic provider reads');}},syncGmail:async()=>{throw Error('No synthetic provider reads');}});
 if(!prior){
  cfg.enableAdaptiveWorkflow=true;await store.insert('events',{id:'fixed-event',userId:OWNER,demo:true,bodyText:'Please schedule a synthetic meeting on 2026-12-02 at 3pm.',subject:'Synthetic hosted acceptance',from:'sample@example.invalid',participants:['sample@example.invalid']});
  await p.queue.enqueue(OWNER,'event','fixed-event',{eventId:'fixed-event'});await p.queue.tick({limit:1});
  const run=(await store.all('runs'))[0],job=(await store.all('jobs'))[0];
  if(!run?.workflow.completed.includes('extract')||run.workflow.completed.length!==1||run.workflow.completed.includes('calendar')||job.attempts!==1)throw Error('Synthetic partial checkpoint failed');
  cfg.enableAdaptiveWorkflow=false;for(let i=0;i<4;i++)await p.queue.tick({limit:1});
  const paused=(await store.all('jobs'))[0];if(paused.attempts!==1)throw Error('Synthetic pause spent attempt');
  await store.insert('meta',{id:'fixed',phase:'partial',runId:run.id});return{synthetic:true,phase:'partial',version:run.workflow.version,completed:run.workflow.completed,pausePreservedAttempts:true,cards:(await store.all('approvals')).length,actions:(await store.all('actions')).length};
 }
 if(prior.phase!=='partial')throw Error('Synthetic phase invalid');fail=false;await p.queue.tick({limit:1});
 const run=(await store.all('runs'))[0],cards=await store.all('approvals'),job=(await store.all('jobs'))[0];
 // Synthetic marker is part of the canonical stored row, so verify with it
 // stripped from synthetic audit only, matching the original hashed value.
 if(run.id!==prior.runId||run.state!=='approval_pending'||run.workflow.completed.length!==7||cards.length!==1||job.status!=='done'||(await store.all('actions')).length)throw Error('Synthetic resume failed');
 const entries=await store.all('audit');
 // Validate via a reader that removes the synthetic storage marker, not hash data.
 const cleanAudit=new AuditLog({all:async()=>entries.map(({diagnostic,...r})=>r)});const chain=await cleanAudit.verify();if(!chain.ok)throw Error('Synthetic chain invalid');
 await store.insert('events',{id:'reply-event',demo:true,bodyText:'Please reply to confirm receipt.',subject:'Synthetic reply',from:'sample@example.invalid',participants:['sample@example.invalid']});
 const replyProcessing=createProcessing({store,audit:new AuditLog(store),config:cfg,services:{calendarStatus:async()=>{throw Error('Reply must omit connector');},getBusy:async()=>{throw Error('Reply must omit connector');}},syncGmail:async()=>{throw Error('Denied');}});
 await replyProcessing.queue.enqueue(OWNER,'event','reply-event',{eventId:'reply-event'});await replyProcessing.queue.tick({limit:1});
 const reply=(await store.findBy('runs',{eventId:'reply-event'}))[0];if(reply?.state!=='approval_pending'||reply.workflow.nodes.some(n=>n.id==='calendar')||(await store.all('approvals')).length!==2)throw Error('Synthetic reply route failed');
 await store.update('meta','fixed',{phase:'complete'});return{synthetic:true,phase:'complete',version:3,sameRun:true,completed:run.workflow.completed.length,cards:cards.length,actions:0,audit:chain,replyOmittedCalendar:true,replyCards:1,reconstructedDispatcher:true,realProcessRestart:false};
}
