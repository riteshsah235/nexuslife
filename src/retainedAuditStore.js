// Staged retained-audit adapter. Not wired into server or live migration.
// Separate key domain deliberately survives workspace/user key removal.
import{createCipheriv,createDecipheriv,randomBytes}from'node:crypto';
import{AuditLog}from'./audit.js';
const ROUTE=['id','userId','seq','prevHash','hash'];
const aad=d=>Buffer.from(JSON.stringify(['audit-envelope-v1',...ROUTE.map(k=>d[k])]));
export class RetainedAuditStore{
 constructor(raw,retentionBox,{writeEncrypted=false}={}){
  if(retentionBox.ephemeral)throw Error('Persistent audit retention key required');
  this.raw=raw;this.box=retentionBox;this.writeEncrypted=writeEncrypted;
 }
 async key(userId,create=false){
  if(typeof userId!=='string'||!userId)throw Error('Audit owner required');
  const id='audit-key-'+encodeURIComponent(userId);let row=await this.raw.get('auditKeys',id);
  if(!row&&create){row={id,userId,version:1,wrappedDek:this.box.wrapDek(this.box.generateDek())};await this.raw.insert('auditKeys',row);}
  if(!row||row.userId!==userId||row.version!==1)throw Error('Audit retention key unavailable');
  return this.box.unwrapDek(row.wrappedDek);
 }
 async encode(doc){
  if(!this.writeEncrypted)return structuredClone(doc);
  if(doc.auditEnvelope||ROUTE.some(k=>!Object.hasOwn(doc,k)))throw Error('Invalid audit document');
  const route=Object.fromEntries(ROUTE.map(k=>[k,doc[k]]));const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',await this.key(doc.userId,true),iv);cipher.setAAD(aad(route));
  const data=Buffer.concat([cipher.update(JSON.stringify(doc),'utf8'),cipher.final()]);
  return{...route,auditEnvelope:{version:1,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),body:data.toString('base64')}};
 }
 async decode(doc){
  if(!doc)return null;if(!doc.auditEnvelope)return structuredClone(doc);
  if(doc.auditEnvelope.version!==1||Object.keys(doc).some(k=>!ROUTE.includes(k)&&k!=='auditEnvelope'))throw Error('Unsupported audit envelope');
  const e=doc.auditEnvelope;const dec=createDecipheriv('aes-256-gcm',await this.key(doc.userId),Buffer.from(e.iv,'base64'));dec.setAAD(aad(doc));dec.setAuthTag(Buffer.from(e.tag,'base64'));
  const value=JSON.parse(Buffer.concat([dec.update(Buffer.from(e.body,'base64')),dec.final()]).toString('utf8'));
  if(!value||value.auditEnvelope||ROUTE.some(k=>value[k]!==doc[k]))throw Error('Audit routing mismatch');return value;
 }
 async all(name){return name==='audit'?Promise.all((await this.raw.all(name)).map(d=>this.decode(d))):this.raw.all(name);}
 async get(name,id){const d=await this.raw.get(name,id);return name==='audit'?this.decode(d):d;}
 async findBy(name,match){if(name!=='audit')return this.raw.findBy(name,match);const route=Object.fromEntries(Object.entries(match).filter(([k])=>ROUTE.includes(k)));return(await Promise.all((await this.raw.findBy(name,route)).map(d=>this.decode(d)))).filter(d=>Object.entries(match).every(([k,v])=>d[k]===v));}
 async find(name,predicate){return(await this.all(name)).filter(predicate);}
 async findOne(name,predicate){return(await this.all(name)).find(predicate)||null;}
 async insert(name,doc){if(name==='auditKeys')throw Error('Retained audit key insert requires separate key workflow');if(name!=='audit')return this.raw.insert(name,doc);if(!this.raw.inTransaction)throw Error('Audit transaction required');await this.raw.insert(name,await this.encode(doc));return doc;}
 async mutate(work){return this.raw.mutate(tx=>work(new RetainedAuditStore(tx,this.box,{writeEncrypted:this.writeEncrypted})));}
 async update(name,id,patch){if(name==='audit')throw Error('Audit is append-only');if(name==='auditKeys')throw Error('Retained audit key update requires separate rotation workflow');return this.raw.update(name,id,patch);}
 async remove(name,predicate){if(name==='audit'||name==='auditKeys')throw Error('Retained audit removal requires separate retention workflow');return this.raw.remove(name,predicate);}
 async upsertBy(name,match,doc){if(name==='audit'||name==='auditKeys')throw Error('Retained audit upsert denied');return this.raw.upsertBy(name,match,doc);}
 async insertOnce(name,match,doc){if(name==='audit'||name==='auditKeys')throw Error('Retained audit insertOnce denied');return this.raw.insertOnce(name,match,doc);}
}
// Offline synthetic acceptance helper. Full-chain verification is deliberate;
// production-scale verification/migration coordination is not implemented.
export async function rewriteAuditBatch(raw,box,{migrationId,encrypt,batchSize=25}={}){
 if(typeof migrationId!=='string'||!/^audit-[a-z0-9-]{1,80}$/.test(migrationId)||typeof encrypt!=='boolean'||!Number.isInteger(batchSize)||batchSize<1||batchSize>50)throw Error('Explicit bounded audit migration required');
 return raw.mutate(async tx=>{
  if(!tx.scanAfter||!tx.replace)throw Error('Transactional audit replacement required');
  const reader=new RetainedAuditStore(tx,box),writer=new RetainedAuditStore(tx,box,{writeEncrypted:encrypt});
  if(!(await new AuditLog(reader).verify()).ok)throw Error('Audit chain invalid before migration');
  let state=await tx.get('auditMigrations',migrationId);
  if(state&&(state.version!==1||state.encrypt!==encrypt||!Number.isSafeInteger(state.cursor)||state.cursor<0||!Number.isSafeInteger(state.rewritten)||state.rewritten<0||typeof state.done!=='boolean'))throw Error('Audit migration definition/checkpoint invalid');
  if(state?.done)return state;
  state=state||{id:migrationId,version:1,encrypt,cursor:0,rewritten:0,done:false};
  const rows=await tx.scanAfter('audit',state.cursor,batchSize);
  for(const row of rows){const doc=await reader.decode(row.doc),replacement=await writer.encode(doc);await reader.decode(replacement);await tx.replace('audit',doc.id,replacement);state={...state,cursor:row.cursor,rewritten:state.rewritten+1};}
  if(!(await new AuditLog(reader).verify()).ok)throw Error('Audit chain invalid after migration');
  state={...state,done:rows.length<batchSize};await tx.upsertBy('auditMigrations',{id:migrationId},state);return state;
 });
}
// Rewrap only, leaves encrypted entries/hash chain untouched. All keys must
// unwrap successfully before transaction commit. No live entrypoint.
export async function rewrapAuditKeys(raw,oldBox,newBox){
 if(oldBox.ephemeral||newBox.ephemeral)throw Error('Persistent retention keys required');
 return raw.mutate(async tx=>{const rows=await tx.all('auditKeys');for(const row of rows){if(row.version!==1)throw Error('Unknown audit key version');await tx.update('auditKeys',row.id,{wrappedDek:newBox.wrapDek(oldBox.unwrapDek(row.wrappedDek))});}return{rewrapped:rows.length};});
}
