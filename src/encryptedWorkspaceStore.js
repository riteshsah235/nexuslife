// Staged unified facade. No server import, runtime flag or live migration.
// Both codecs share the same explicit PgStore transaction, never stacked stores.
import{ContentStore,CONTENT_COLLECTIONS}from'./contentStore.js';
import{RetainedAuditStore}from'./retainedAuditStore.js';
export class EncryptedWorkspaceStore{
 constructor(raw,workspaceBox,retentionBox,{writeContent=false,writeAudit=false}={}){
  if(!raw?.mutate||!raw?.replace||!raw?.scanAfter)throw Error('PostgreSQL encryption facade required');
  if(workspaceBox.ephemeral||retentionBox.ephemeral)throw Error('Persistent separate encryption keys required');
  if(workspaceBox.key.equals(retentionBox.key))throw Error('Workspace and retention masters must differ');
  this.raw=raw;this.workspaceBox=workspaceBox;this.retentionBox=retentionBox;this.options={writeContent,writeAudit};
  this.content=new ContentStore(raw,workspaceBox,{writeEncrypted:writeContent});
  this.retained=new RetainedAuditStore(raw,retentionBox,{writeEncrypted:writeAudit});
 }
 adapter(name){return name==='audit'||name==='auditKeys'?this.retained:this.content;}
 async all(name){return this.adapter(name).all(name);}
 async get(name,id){return this.adapter(name).get(name,id);}
 async findBy(name,match){return this.adapter(name).findBy(name,match);}
 async find(name,predicate){return(await this.all(name)).filter(predicate);}
 async findOne(name,predicate){return(await this.find(name,predicate))[0]||null;}
 async mutate(work){return this.raw.mutate(tx=>work(new EncryptedWorkspaceStore(tx,this.workspaceBox,this.retentionBox,this.options)));}
 async insert(name,doc){
  // Audit must use AuditLog.append's enclosing transaction so last/hash/key/row
  // share one lock. Other inserts also participate in the facade transaction.
  if(name==='audit'&&!this.raw.inTransaction)throw Error('Audit transaction required');
  return this.mutate(tx=>tx.adapter(name).insert(name,doc));
 }
 async update(name,id,patch){return this.mutate(tx=>tx.adapter(name).update(name,id,patch));}
 async remove(name,predicate){return this.mutate(tx=>tx.adapter(name).remove(name,predicate));}
 async insertOnce(name,match,doc){return this.mutate(async tx=>{
  if(name==='audit'||name==='auditKeys')throw Error('Retained audit insertOnce denied');
  const old=(await tx.findBy(name,match))[0];return old?[old,false]:[await tx.insert(name,doc),true];
 });}
 async upsertBy(name,match,doc){return this.mutate(async tx=>{
  if(name==='audit'||name==='auditKeys')throw Error('Retained audit upsert denied');
  const old=(await tx.findBy(name,match))[0];return old?tx.update(name,old.id,doc):tx.insert(name,doc);
 });}
}
// Offline verification only. Reports counts, never keys, IDs or private fields.
// Scans bounded pages, but full pass plus audit verification is not bounded work.
export async function verifyEncryptedWorkspace(raw,workspaceBox,retentionBox,{requireEncrypted=false}={}){
 const facade=new EncryptedWorkspaceStore(raw,workspaceBox,retentionBox);
 const counts={};
 for(const name of[...CONTENT_COLLECTIONS,'audit']){
  const stat={total:0,encrypted:0,plaintext:0};let cursor=0;
  for(;;){const page=await raw.scanAfter(name,cursor,25);for(const row of page){const isEncrypted=Object.hasOwn(row.doc,name==='audit'?'auditEnvelope':'contentEnvelope');await(name==='audit'?facade.retained.decode(row.doc):facade.content.decode(name,row.doc));stat.total++;stat[isEncrypted?'encrypted':'plaintext']++;cursor=row.cursor;}if(page.length<25)break;}
  if(requireEncrypted&&stat.plaintext)throw Error('Plaintext protected records remain');counts[name]=stat;
 }
 const{AuditLog}=await import('./audit.js');const audit=await new AuditLog(facade).verify();if(!audit.ok)throw Error('Audit chain invalid');
 return{counts,audit,consistentSnapshot:false};
}
