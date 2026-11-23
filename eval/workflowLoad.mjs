// Local synthetic PostgreSQL pipeline/load smoke. No accounts, providers,
// network calls or real user data. This is not a production capacity benchmark.
import {PGlite} from '@electric-sql/pglite';
import {PgStore} from '../src/pgStore.js';
import {AuditLog} from '../src/audit.js';
import {loadConfig} from '../src/config.js';
import {createProcessing} from '../src/processing.js';
import {performance} from 'node:perf_hooks';
const db=new PGlite();
const store=new PgStore((s,p)=>db.query(s,p),work=>db.transaction(tx=>work((s,p)=>tx.query(s,p))));
const config=loadConfig({ENABLE_WORKFLOW_GRAPH:'true',ENABLE_PARALLEL_WORKFLOW:process.argv.includes('--parallel')?'true':'false'});const audit=new AuditLog(store);
const latencies=[];const order=[];const ownerCount=4,eventsPerOwner=8;
try{
 await store.ensureSchema();
 for(let owner=0;owner<ownerCount;owner++)for(let i=0;i<eventsPerOwner;i++){
  const userId='synthetic-owner-'+owner,id=userId+'-event-'+i;
  await store.insert('events',{id,userId,demo:true,subject:'Synthetic project review '+i,from:'sender@example.invalid',bodyText:'Please reply with your preferred colour for the practice poster.'});
 }
 let processing=createProcessing({store,audit,config,services:{getBusy:async()=>[]},syncGmail:async()=>({synced:0})});
 for(const event of await store.all('events'))await processing.queue.enqueue(event.userId,'event',event.id,{eventId:event.id});
 const started=performance.now();
 for(let i=0;i<ownerCount*eventsPerOwner;i++){
  const begin=performance.now();await processing.queue.tick({limit:1});latencies.push(performance.now()-begin);
  const finished=(await store.all('jobs')).filter(j=>j.status==='done').sort((a,b)=>b.claimOrder-a.claimOrder)[0];order.push(finished?.userId);
  if(i===15){processing.stop();processing=createProcessing({store,audit,config,services:{getBusy:async()=>[]},syncGmail:async()=>({synced:0})});}
 }
 const runs=await store.all('runs'),cards=await store.all('approvals'),actions=await store.all('actions');const chain=await audit.verify();
 const sorted=[...latencies].sort((a,b)=>a-b);const percentile=p=>sorted[Math.ceil(sorted.length*p)-1];
 const ok=runs.length===32 && cards.length===32 && actions.length===0 && runs.every(r=>r.state==='approval_pending') && chain.ok && new Set(order.slice(0,4)).size===4;
 console.log(JSON.stringify({ok,graphVersion:config.enableParallelWorkflow?2:1,scope:'32 fixed synthetic read-only events, four owners, embedded PostgreSQL engine in one local process, one queue item per tick, reconstructed processing object halfway',owners:ownerCount,events:runs.length,cards:cards.length,externalActions:actions.length,auditChain:chain.ok,firstEightClaimOwners:order.slice(0,8),handlerLatencyMs:{median:percentile(.5),p95:percentile(.95),max:sorted.at(-1)},totalMs:performance.now()-started,limits:'No real network/model/Google latency, no distributed load, no process/database restart in this script, no production capacity or under-60s promise. Separate tests cover database reopen and interruption.'},null,2));
 if(!ok)process.exitCode=1;
}finally{await db.close();}
