// Workspace portability and removal. Credentials are never part of an export.
export const WORKSPACE_COLLECTIONS = ['connections','events','runs','approvals','actions','memories','delegations','processing','jobs','calendar','taskStates','packSettings','sessions','oauthStates','budgets','attachmentReviews','networkMetrics','contextRecords','passkeys','passkeyChallenges','ledgerSnapshots','semanticIndexes','cycleSettings','cycleRuns','notifications'];
const EXPORT_COLLECTIONS = WORKSPACE_COLLECTIONS.filter(n => !['connections','sessions','oauthStates','passkeys','passkeyChallenges'].includes(n));
export async function exportWorkspace({ store, userId, box }) {
  const user = await store.get('users', userId);
  const dek = user?.wrappedDek ? box.unwrapDek(user.wrappedDek) : null;
  const data = {};
  for (const name of EXPORT_COLLECTIONS) {
    data[name] = await store.findBy(name, { userId });
    if(name==='notifications')data[name]=data[name].map(({encPayload,...r})=>{let payload=null;try{payload=JSON.parse(box.decrypt(dek,encPayload));}catch{}return{...r,payload};});
    if(name==='semanticIndexes')data[name]=data[name].map(({encIndex,...r})=>({...r,index:JSON.parse(box.decrypt(dek,encIndex))}));
    if(name==='ledgerSnapshots')data[name]=data[name].map(({encSnapshot,...r})=>({...r,snapshot:JSON.parse(box.decrypt(dek,encSnapshot))}));
    if(name==='contextRecords')data[name]=data[name].map(({encRecord,...r})=>({...r,record:JSON.parse(box.decrypt(dek,encRecord))}));
    if(name==='attachmentReviews')data[name]=data[name].map(({encReview,...r})=>({...r,review:JSON.parse(box.decrypt(dek,encReview))}));
    if (name === 'memories') data[name] = data[name].map(({encText,...m}) => ({...m,text: dek ? box.decrypt(dek,encText) : encText}));
    if (name === 'calendar') data[name] = data[name].map(({encBusy,...c}) => ({...c,busy: dek ? JSON.parse(box.decrypt(dek,encBusy)) : []}));
  }
  data.audit = await store.findBy('audit', { userId });
  return { version: 1, exportedAt: new Date().toISOString(), account: user ? {email:user.email,name:user.name,authProvider:user.authProvider,trustMode:user.trustMode} : null, data,
    note: 'Contains private synced mail and workspace data. Store securely. Excludes login sessions, OAuth credentials and encryption keys. Not a backup/restore format.' };
}
export async function deleteWorkspaceData({store,userId}) {
  return store.mutate(async tx => {
    const prefs = await tx.findBy('processing',{userId});
    if(prefs.some(p=>p.autoSync)) return {ok:false,busy:true};
    const jobs = await tx.findBy('jobs',{userId});
    if (jobs.some(j => j.status === 'running')) return {ok:false,busy:true};
    // Never remove the shared demo through this helper.
    if (userId === 'demo-user') return {ok:false,demo:true};
    for (const name of WORKSPACE_COLLECTIONS) await tx.remove(name,d => d.userId === userId);
    await tx.remove('users',d => d.id === userId);
    // Hash-linked audit history is preserved, not silently rewritten.
    return {ok:true, retained:['hash-linked audit history','provider-managed logs or backups, if any']};
  });
}
