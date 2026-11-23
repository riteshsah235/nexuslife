// Content-free service timing. Never stores URLs, tokens, requests or responses.
import{inferenceContext}from'./inferenceContext.js';
import{randomUUID}from'node:crypto';
const allowed=new Set(['calendar-freebusy']);
export async function traceService({store,userId,service,work,clock=()=>performance.now()}){
 if(!userId||!allowed.has(service))throw Error('Unsupported service trace');
 const context=inferenceContext(),attribution=context?.userId===userId?{runId:context.runId,eventId:context.eventId,stage:context.stage}:{};
 const start=clock();let outcome='failed';
 try{const value=await work();outcome='response';return value;}
 finally{
  const durationMs=Math.max(0,Math.round(clock()-start));
  // A telemetry failure must not turn a successful availability read into an
  // unavailable calendar. Maintenance/ownership fences still guard the store.
  try{await store.mutate(async tx=>{
   const existing=await tx.findBy('networkMetrics',{userId});
   const oldest=existing.slice(0,Math.max(0,existing.length-199));const ids=new Set(oldest.map(r=>r.id));
   if(ids.size)await tx.remove('networkMetrics',r=>r.userId===userId&&ids.has(r.id));
   await tx.insert('networkMetrics',{id:'network-'+randomUUID(),userId,service,...attribution,durationMs,outcome,createdAt:new Date().toISOString()});
  });}catch{ /* Missing measurement is not invented as zero in the UI. */ }
 }
}
export async function workflowServiceStatus(store,userId,runIds){
 const allowedRuns=new Set(runIds),rows=(await store.findBy('networkMetrics',{userId})).filter(r=>r.userId===userId&&allowedRuns.has(r.runId));
 return Object.fromEntries([...allowedRuns].map(id=>{const calls=rows.filter(r=>r.runId===id);return[id,{calls:calls.length,networkMs:calls.reduce((n,r)=>n+r.durationMs,0),failures:calls.filter(r=>r.outcome==='failed').length,stages:calls.map(r=>({service:r.service,stage:r.stage,durationMs:r.durationMs,outcome:r.outcome}))}];}));
}
