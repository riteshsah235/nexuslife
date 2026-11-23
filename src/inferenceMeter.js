// Conservative provider allowances, separate from processing attempt quotas.
// Unknown outcomes keep the whole reservation. No prices or inferred costs.
import {randomUUID} from 'node:crypto';
export const MAX_CALL_UNITS=16384, OWNER_DAY_UNITS=131072, GLOBAL_DAY_UNITS=524288;
export function createInferenceMeter(store,userId,now=()=>Date.now()){
 if(!userId)throw Error('Inference meter owner required');
 return async()=>{
  const day=new Date(now()).toISOString().slice(0,10),ownerId='tokens-owner-'+encodeURIComponent(userId)+'-'+day,globalId='tokens-global-'+day,id='tokens-call-'+randomUUID();
  const ok=await store.mutate(async tx=>{
   const owner=await tx.get('budgets',ownerId),global=await tx.get('budgets',globalId);
   if((owner?.accountedUnits||0)+MAX_CALL_UNITS>OWNER_DAY_UNITS||(global?.accountedUnits||0)+MAX_CALL_UNITS>GLOBAL_DAY_UNITS)return false;
   for(const [key,old,isOwner]of[[ownerId,owner,true],[globalId,global,false]]){
    const patch={id:key,...(isOwner?{userId}:{}),day,accountedUnits:(old?.accountedUnits||0)+MAX_CALL_UNITS,reportedTokens:old?.reportedTokens||0,calls:(old?.calls||0)+1};
    if(old)await tx.update('budgets',key,patch);else await tx.insert('budgets',patch);
   }
   await tx.insert('budgets',{id,userId,day,reservedUnits:MAX_CALL_UNITS,settled:false});return true;
  });
  if(!ok)return null;
  return {async settle(usage){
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
