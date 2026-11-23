// Offline readiness inventory. Count/size/status only, never row IDs or bodies.
// Requires a paused-generation lock for one consistent database view.
import {MaintenanceGate} from './maintenanceGate.js';
import {EncryptedWorkspaceStore} from './encryptedWorkspaceStore.js';
import {CONTENT_COLLECTIONS} from './contentStore.js';
import {AuditLog} from './audit.js';
const size=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
export async function inventoryEncryptionReadiness(raw,workspaceBox,retentionBox,{generation}={}){
 if(!Number.isSafeInteger(generation)||generation<1)throw Error('Paused generation required');
 return new MaintenanceGate(raw).during(generation,async tx=>{
  const facade=new EncryptedWorkspaceStore(tx,workspaceBox,retentionBox),collections={};
  const keys={workspace:{total:0,valid:0,invalid:0},retained:{total:0,valid:0,invalid:0}};
  for(const [name,key,box]of[['users','workspace',workspaceBox],['auditKeys','retained',retentionBox]]){
   let cursor=0;for(;;){const page=await tx.scanAfter(name,cursor,25);for(const row of page){keys[key].total++;try{const bytes=box.unwrapDek(row.doc.wrappedDek);if(bytes.length!==32)throw Error('Invalid key');keys[key].valid++;}catch{keys[key].invalid++;}cursor=row.cursor;}if(page.length<25)break;}
  }
  for(const name of [...CONTENT_COLLECTIONS,'audit','connections','memories','calendar','attachmentReviews','contextRecords','networkMetrics','passkeys','passkeyChallenges','ledgerSnapshots','semanticIndexes']){
   const stat={rows:0,storedBytes:0,maxRowBytes:0,decodedBytes:0,maxDecodedRowBytes:0,encrypted:0,plaintext:0,unreadable:0};let cursor=0;
   for(;;){const page=await tx.scanAfter(name,cursor,25);for(const row of page){const doc=row.doc,n=size(doc);stat.rows++;stat.storedBytes+=n;stat.maxRowBytes=Math.max(stat.maxRowBytes,n);cursor=row.cursor;try{
    let value=doc,encrypted=false;
    if(CONTENT_COLLECTIONS.includes(name)){await facade.content.key(doc.userId);encrypted=Boolean(doc.contentEnvelope);value=await facade.content.decode(name,doc);}
    else if(name==='audit'){encrypted=Boolean(doc.auditEnvelope);value=await facade.retained.decode(doc);}
    else if(['networkMetrics','passkeys','passkeyChallenges'].includes(name)){encrypted=false;value=doc;}
    else{const user=await tx.get('users',doc.userId);if(!user?.wrappedDek)throw Error('Missing key');const dek=workspaceBox.unwrapDek(user.wrappedDek);const fields=name==='connections'?['encRefreshToken',...(doc.encAccessToken?['encAccessToken']:[])]:name==='memories'?['encText']:name==='attachmentReviews'?['encReview']:name==='contextRecords'?['encRecord']:name==='ledgerSnapshots'?['encSnapshot']:name==='semanticIndexes'?['encIndex']:['encBusy'];value={};encrypted=true;for(const field of fields){if(typeof doc[field]!=='string'||!doc[field].startsWith('v1:')){encrypted=false;throw Error('Missing encrypted field');}value[field]=workspaceBox.decrypt(dek,doc[field]);}}
    const decoded=size(value);stat.decodedBytes+=decoded;stat.maxDecodedRowBytes=Math.max(stat.maxDecodedRowBytes,decoded);stat[encrypted?'encrypted':'plaintext']++;
   }catch{stat.unreadable++;}}if(page.length<25)break;}
   collections[name]=stat;
  }
  let auditValid=false;try{auditValid=(await new AuditLog(facade).verify()).ok;}catch{}
  return{consistentSnapshot:true,keys,collections,auditValid,readable:!Object.values(keys).some(v=>v.invalid)&&!Object.values(collections).some(v=>v.unreadable)&&auditValid,note:'Counts and JSON byte sizes only. Does not verify host backup, key custody, available quota, latency or migration authority.'};
 });
}
