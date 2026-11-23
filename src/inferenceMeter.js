// Conservative provider allowances, separate from processing attempt quotas.
// Unknown outcomes keep the whole reservation. No prices or inferred costs.
import {inferenceContext} from './inferenceContext.js';
import {randomUUID} from 'node:crypto';
export const MAX_CALL_UNITS=16384, OWNER_DAY_UNITS=131072, GLOBAL_DAY_UNITS=524288;
export function createInferenceMeter(store,userId,now=()=>Date.now()){
 if(!userId)throw Error('Inference meter owner required');
 return async()=>{
  const day=new Date(now()).toISOString().slice(0,10),ownerId='tokens-owner-'+encodeURIComponent(userId)+'-'+day,globalId='tokens-global-'+day,id='tokens-call-'+randomUUID();
  const context=inferenceContext();
  const attribution=context?.userId===userId?{runId:context.runId,eventId:context.eventId,stage:context.stage}:{};
  const ok=await store.mutate(async tx=>{
   const owner=await tx.get('budgets',ownerId),global=await tx.get('budgets',globalId);
   if((owner?.accountedUnits||0)+MAX_CALL_UNITS>OWNER_DAY_UNITS||(global?.accountedUnits||0)+MAX_CALL_UNITS>GLOBAL_DAY_UNITS)return false;
   for(const [key,old,isOwner]of[[ownerId,owner,true],[globalId,global,false]]){
    const patch={id:key,...(isOwner?{userId}:{}),day,accountedUnits:(old?.accountedUnits||0)+MAX_CALL_UNITS,reportedTokens:old?.reportedTokens||0,calls:(old?.calls||0)+1};
    if(old)await tx.update('budgets',key,patch);else await tx.insert('budgets',patch);
   }
   await tx.insert('budgets',{id,userId,day,...attribution,reservedUnits:MAX_CALL_UNITS,settled:false});return true;
  });
  if(!ok)return null;
  return {async recordNetwork({durationMs,outcome}){
   if(!Number.isFinite(durationMs)||durationMs<0||!['response','failed'].includes(outcome))return;
   return store.mutate(async tx=>{const call=await tx.get('budgets',id);if(call?.userId===userId&&call.networkMs===undefined)await tx.update('budgets',id,{networkMs:Math.round(durationMs),networkOutcome:outcome});});
  },async settle(usage){
   const tokens=usage?.total_tokens;
   const valid=Number.isSafeInteger(tokens)&&tokens>=0&&tokens<=10000000&&Number.isSafeInteger(usage.prompt_tokens)&&usage.prompt_tokens>=0&&Number.isSafeInteger(usage.completion_tokens)&&usage.completion_tokens>=0&&usage.prompt_tokens+usage.completion_tokens===tokens;
   return store.mutate(async tx=>{
    const call=await tx.get('budgets',id);if(!call||call.userId!==userId||call.settled)return;
    if(valid)for(const key of[ownerId,globalId]){const old=await tx.get('budgets',key);await tx.update('budgets',key,{accountedUnits:old.accountedUnits-MAX_CALL_UNITS+tokens,reportedTokens:old.reportedTokens+tokens});}
    await tx.update('budgets',id,{settled:true,usageKnown:valid,...(valid?{reportedTokens:tokens}:{})});
   });
  }};
 };
}
export async function tokenAllowanceStatus(store,userId,day){
 const row=await store.get('budgets','tokens-owner-'+encodeURIComponent(userId)+'-'+day);
 return {day,timezone:'UTC',accountedUnits:row?.accountedUnits||0,reportedTokens:row?.reportedTokens||0,limit:OWNER_DAY_UNITS,calls:row?.calls||0,note:'Provider-reported tokens plus full allowances for unknown outcomes. Conservative quota, not a tokenisation guarantee or cost. No price estimate.'};
}

export async function workflowInferenceStatus(store,userId,runIds){
 const allowed=new Set(runIds);const rows=(await store.findBy('budgets',{userId})).filter(r=>r.runId&&allowed.has(r.runId));
 return Object.fromEntries([...allowed].map(runId=>{const calls=rows.filter(r=>r.runId===runId);return [runId,{calls:calls.length,reportedTokens:calls.reduce((n,r)=>n+(r.reportedTokens||0),0),unknownCalls:calls.filter(r=>!r.usageKnown).length,accountedUnits:calls.reduce((n,r)=>n+(r.usageKnown?r.reportedTokens:r.reservedUnits),0),networkMs:calls.reduce((n,r)=>n+(r.networkMs||0),0),networkMeasuredCalls:calls.filter(r=>Number.isFinite(r.networkMs)).length,stages: calls.map(r=>({stage:r.stage,reportedTokens:r.reportedTokens??null,usageKnown:r.usageKnown===true,networkMs:r.networkMs??null,outcome:r.networkOutcome||'unknown'}))}];}));
}
export function quotaAlerts(attempts,tokens){
 const alerts=[];
 for(const [label,used,limit]of[['Processing attempts',attempts.attempts,attempts.limit],['AI allowance units',tokens.accountedUnits,tokens.limit]])if(used>=limit*.8)alerts.push({level:used>=limit?'limit':'near',text:label+(used>=limit?' reached the daily limit.':' are at least 80% of the daily limit.')});
 return alerts;
}
