// Isolated coordinator, not imported by server and has no network/CLI entrypoint.
// Caller must separately establish recovery/key custody and operator authority.
import {MaintenanceGate} from './maintenanceGate.js';
import {rewriteContentBatch} from './contentStore.js';
import {rewriteAuditBatch} from './retainedAuditStore.js';
import {EncryptedWorkspaceStore,verifyEncryptedWorkspace} from './encryptedWorkspaceStore.js';
export async function advanceEncryptedMigration(raw,workspaceBox,retentionBox,{id,generation,batchSize=25}={}){
 if(typeof id!=='string'||!/^workspace-[a-z0-9-]{1,60}$/.test(id)||!Number.isSafeInteger(generation)||generation<1||!Number.isInteger(batchSize)||batchSize<1||batchSize>50)throw Error('Explicit paused migration parameters required');
 return new MaintenanceGate(raw).during(generation,async tx=>{
  new EncryptedWorkspaceStore(tx,workspaceBox,retentionBox);
  let state=await tx.get('workspaceMigrations',id);
  if(state&&(state.version!==1||!['content','audit','verify','complete'].includes(state.stage)))throw Error('Invalid coordinator checkpoint');
  state=state||{id,version:1,stage:'content'};
  if(state.stage==='content'){
   const result=await rewriteContentBatch(tx,workspaceBox,{migrationId:'content-'+id,encrypt:true,batchSize});
   if(result.done)state={...state,stage:'audit'};
  }else if(state.stage==='audit'){
   const result=await rewriteAuditBatch(tx,retentionBox,{migrationId:'audit-'+id,encrypt:true,batchSize});
   if(result.done)state={...state,stage:'verify'};
  }else{
   // Reverify even a completed checkpoint, so a later rogue plaintext writer
   // cannot turn a saved completion marker into proof of a clean database.
   const result=await verifyEncryptedWorkspace(tx,workspaceBox,retentionBox,{requireEncrypted:true});
   state={...state,stage:'complete',verification:{counts:result.counts,audit:result.audit,consistentSnapshot:true}};
  }
  await tx.upsertBy('workspaceMigrations',{id},state);
  return {stage:state.stage,complete:state.stage==='complete',...(state.verification?{verification:state.verification}:{})};
 });
}
