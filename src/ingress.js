import{lowPriorityBatchAt}from'./lowPriorityBatch.js';
// Atomic ingress of a single saved message plus its local queue record/audit.
// No Gmail calls here. Provider read window/consent remain with the caller.
import{randomUUID}from'node:crypto';import{AuditLog}from'./audit.js';
async function active(tx,userId,jobContext,now){
 if(!(await tx.findBy('connections',{userId,status:'active'})).length)throw Error('Ingress connection no longer active');
 if(jobContext){const j=await tx.get('jobs',jobContext.id);if(!j||j.userId!==userId||j.status!=='running'||j.claimId!==jobContext.claimId||Date.parse(j.leaseUntil)<=now())throw Error('Ingress queue claim fenced');}
}
async function queueEvent(tx,userId,event,now,batchOffset){
 if(event.status==='processed')return false;
 if((await tx.findBy('jobs',{userId,kind:'event',key:event.id})).length)return false;
 const prefs=(await tx.findBy('processing',{userId}))[0];
 const deferred=prefs?.lowPriorityBatchEnabled===true&&Number.isFinite(batchOffset)?lowPriorityBatchAt(event,now,batchOffset):null;
 await tx.insert('jobs',{id:'job-'+randomUUID(),userId,kind:'event',key:event.id,payload:{eventId:event.id},status:'queued',attempts:0,createdAt:new Date(now).toISOString(),availableAt:new Date(now).toISOString(),...(deferred||{})});return true;
}
export async function persistIngress({store,userId,message,jobContext,batchOffset,now=()=>Date.now()}){
 if(!userId||typeof message?.id!=='string'||!message.id||message.id.length>500)throw Error('Ingress owner and source id required');
 return store.mutate(async tx=>{
  await active(tx,userId,jobContext,now);
  let event=(await tx.findBy('events',{userId,externalId:message.id}))[0];let created=false;
  if(!event){
   const fromMatch=String(message.from||'').match(/^(.*?)\s*<([^>]+)>$/);
   event={id:'evt-'+randomUUID(),userId,source:'gmail',externalId:message.id,threadId:message.threadId,from:fromMatch?fromMatch[2]:message.from,fromName:fromMatch?fromMatch[1].replace(/"/g,''):message.from,participants:[fromMatch?fromMatch[2]:message.from],subject:message.subject,date:message.date,snippet:message.snippet,bodyText:message.bodyText,attachments:message.attachments,receivedAt:new Date(now()).toISOString(),status:'new'};
   await tx.insert('events',event);created=true;
   await new AuditLog(tx)._append(userId,'gmail.message.ingested',{externalId:message.id,subject:String(message.subject||'').slice(0,120)});
  }
  const queued=await queueEvent(tx,userId,event,now(),batchOffset);return{created,queued,eventId:event.id};
 });
}
export async function reconcileIngress({store,userId,jobContext,batchOffset,now=()=>Date.now()}){
 return store.mutate(async tx=>{
  await active(tx,userId,jobContext,now);let queued=0;
  // Already-saved records only. No provider retrieval or automatic failed retry.
  const rows=(await tx.findBy('events',{userId})).filter(e=>e.source==='gmail'&&e.status!=='processed').slice(-50);
  for(const event of rows)if(await queueEvent(tx,userId,event,now(),batchOffset))queued++;
  return{queued,checked:rows.length,limit:50};
 });
}
