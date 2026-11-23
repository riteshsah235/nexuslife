// Atomic inference attempt reservations. Counts are attempts, not token usage
// or a price estimate. Both ceilings apply before any provider request.
export async function reserveInferenceAttempt(store, userId, day) {
  if(!userId || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Budget owner/day required');
  return store.mutate(async tx=>{
    const globalId='inference-'+day;
    const ownerId='inference-owner-'+encodeURIComponent(userId)+'-'+day;
    const global=await tx.get('budgets',globalId);
    const owner=await tx.get('budgets',ownerId);
    if((global?.count || 0)>=40 || (owner?.count || 0)>=10)return false;
    if(global)await tx.update('budgets',globalId,{count:global.count+1});
    else await tx.insert('budgets',{id:globalId,count:1});
    if(owner)await tx.update('budgets',ownerId,{count:owner.count+1});
    else await tx.insert('budgets',{id:ownerId,userId,day,count:1});
    return true;
  });
}

export async function inferenceBudgetStatus(store,userId,day){
  const owner=await store.get('budgets','inference-owner-'+encodeURIComponent(userId)+'-'+day);
  return {day,timezone:'UTC',attempts:owner?.count || 0,limit:10,remaining:Math.max(0,10-(owner?.count || 0)),unit:'processing attempts, including retries; not tokens or costs'};
}
