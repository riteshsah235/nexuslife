// Staged adapter only, not wired into the server. Routing metadata remains
// visible. AES-GCM binds each ciphertext to collection, id and owner.
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
export const CONTENT_COLLECTIONS=Object.freeze(['events','runs','approvals','actions']);
const ROUTING=Object.freeze(['id','userId','externalId','eventId','runId','approvalId']);
const enabled=name=>CONTENT_COLLECTIONS.includes(name);
const aad=(name,doc)=>Buffer.from(JSON.stringify([1,name,...ROUTING.map(k=>doc[k]??null)]));
export class ContentStore {
 constructor(raw,box,{writeEncrypted=false}={}){
  if(box.ephemeral)throw Error('Persistent master key required');
  this.raw=raw;this.box=box;this.writeEncrypted=writeEncrypted;
 }
 async key(userId){
  if(typeof userId!=='string'||!userId)throw Error('Content owner required');
  const user=await this.raw.get('users',userId);
  if(!user?.wrappedDek)throw Error('Content key unavailable');
  return this.box.unwrapDek(user.wrappedDek);
 }
 async encode(name,doc){
  if(!enabled(name)||!this.writeEncrypted)return structuredClone(doc);
  if(doc.contentEnvelope)throw Error('Reserved content envelope');
  const route=Object.fromEntries(ROUTING.filter(k=>Object.hasOwn(doc,k)).map(k=>[k,doc[k]]));
  if(typeof route.id!=='string'||!route.id)throw Error('Content id required');
  const key=await this.key(doc.userId);const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(aad(name,route));
  const body=Buffer.concat([cipher.update(JSON.stringify(doc),'utf8'),cipher.final()]);
  return {...route,contentEnvelope:{version:1,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),body:body.toString('base64')}};
 }
 async decode(name,doc){
  if(!doc)return null;
  if(!doc.contentEnvelope)return structuredClone(doc);
  if(!enabled(name))throw Error('Unexpected content envelope');
  const e=doc.contentEnvelope;
  if(e.version!==1||Object.keys(doc).some(k=>!ROUTING.includes(k)&&k!=='contentEnvelope'))throw Error('Unsupported content envelope');
  const dec=createDecipheriv('aes-256-gcm',await this.key(doc.userId),Buffer.from(e.iv,'base64'));
  dec.setAAD(aad(name,doc));dec.setAuthTag(Buffer.from(e.tag,'base64'));
  const value=JSON.parse(Buffer.concat([dec.update(Buffer.from(e.body,'base64')),dec.final()]).toString('utf8'));
  if(!value||typeof value!=='object'||Array.isArray(value)||value.contentEnvelope||ROUTING.some(k=>value[k]!==doc[k]))throw Error('Content routing mismatch');
  return value;
 }
 async all(name){return Promise.all((await this.raw.all(name)).map(d=>this.decode(name,d)));}
 async get(name,id){return this.decode(name,await this.raw.get(name,id));}
 async findBy(name,match){
  // Only route predicates are safe before decryption. Never silently drop an
  // encrypted non-route predicate from the caller's requested match.
  if(!enabled(name))return this.raw.findBy(name,match);
  const route=Object.fromEntries(Object.entries(match).filter(([k])=>ROUTING.includes(k)));
  const docs=await Promise.all((await this.raw.findBy(name,route)).map(d=>this.decode(name,d)));
  return docs.filter(d=>Object.entries(match).every(([k,v])=>d[k]===v));
 }
 async find(name,predicate){return(await this.all(name)).filter(predicate);}
 async findOne(name,predicate){return(await this.all(name)).find(predicate)||null;}
 async insert(name,doc){await this.raw.insert(name,await this.encode(name,doc));return structuredClone(doc);}
 async mutate(work){return this.raw.mutate(tx=>work(new ContentStore(tx,this.box,{writeEncrypted:this.writeEncrypted})));}
 async update(name,id,patch){return this.mutate(async tx=>{
  const old=await tx.get(name,id);if(!old)return null;
  const next={...old,...(typeof patch==='function'?patch(old):patch),id};
  if(enabled(name)&&next.userId!==old.userId)throw Error('Content owner cannot change');
  const stored=await tx.encode(name,next);
  // Raw update merges fields. Replacement must explicitly remove plaintext
  // through the PostgreSQL replacement primitive, never a merge.
  if(enabled(name)){if(!tx.raw.replace)throw Error('Transactional replacement required');await tx.raw.replace(name,id,stored);}
  else await tx.raw.update(name,id,next);
  return next;
 });}
 async insertOnce(name,match,doc){return this.mutate(async tx=>{const old=(await tx.findBy(name,match))[0];return old?[old,false]:[await tx.insert(name,doc),true];});}
 async upsertBy(name,match,doc){return this.mutate(async tx=>{const old=(await tx.findBy(name,match))[0];return old?tx.update(name,old.id,doc):tx.insert(name,doc);});}
 async remove(name,predicate){return this.mutate(async tx=>{const ids=new Set((await tx.find(name,predicate)).map(d=>d.id));return tx.raw.remove(name,d=>ids.has(d.id));});}
}
// Offline, explicit call only. No server route, environment flag or scheduler.
// PgStore transaction rolls back all records when any decryption/validation fails.
export async function rewriteContent(store,box,{encrypt,collections=CONTENT_COLLECTIONS}={}){
 if(typeof encrypt!=='boolean'||collections.some(n=>!enabled(n)))throw Error('Explicit supported migration direction required');
 return store.mutate(async raw=>{
  if(!raw.replace)throw Error('Transactional replacement required');
  const reader=new ContentStore(raw,box);const writer=new ContentStore(raw,box,{writeEncrypted:encrypt});let rewritten=0;
  for(const name of collections)for(const row of await raw.all(name)){
   const doc=await reader.decode(name,row);
   const replacement=await writer.encode(name,doc);
   // Verify the candidate before replacing the original.
   await reader.decode(name,replacement);
   await raw.replace(name,row.id,replacement);rewritten++;
  }
  return {rewritten,encrypted:encrypt};
 });
}

// Bounded, resumable offline alternative. Every batch and its checkpoint commit
// together. Call only during coordinated maintenance with compatible readers.
export async function rewriteContentBatch(store,box,{migrationId,encrypt,batchSize=25}={}){
 if(typeof migrationId!=='string'||!/^content-[a-z0-9-]{1,80}$/.test(migrationId)||typeof encrypt!=='boolean'||!Number.isInteger(batchSize)||batchSize<1||batchSize>50)throw Error('Explicit bounded migration parameters required');
 return store.mutate(async raw=>{
  if(!raw.scanAfter||!raw.replace)throw Error('Transactional bounded store required');
  let state=await raw.get('contentMigrations',migrationId);
  if(state&&(state.version!==1||state.encrypt!==encrypt))throw Error('Migration definition mismatch');
  if(state&&(!Number.isInteger(state.collectionIndex)||state.collectionIndex<0||state.collectionIndex>CONTENT_COLLECTIONS.length||!Number.isSafeInteger(state.cursor)||state.cursor<0||!Number.isSafeInteger(state.rewritten)||state.rewritten<0||typeof state.done!=='boolean'||state.done!==(state.collectionIndex===CONTENT_COLLECTIONS.length)))throw Error('Invalid migration checkpoint');
  if(state?.done)return state;
  state=state||{id:migrationId,version:1,encrypt,collectionIndex:0,cursor:0,rewritten:0,done:false};
  const reader=new ContentStore(raw,box);const writer=new ContentStore(raw,box,{writeEncrypted:encrypt});
  const name=CONTENT_COLLECTIONS[state.collectionIndex];
  if(!name)throw Error('Invalid migration checkpoint');
  const rows=await raw.scanAfter(name,state.cursor,batchSize);
  for(const row of rows){
   const doc=await reader.decode(name,row.doc);const replacement=await writer.encode(name,doc);
   await reader.decode(name,replacement);await raw.replace(name,doc.id,replacement);
   state={...state,cursor:row.cursor,rewritten:state.rewritten+1};
  }
  if(rows.length<batchSize)state={...state,collectionIndex:state.collectionIndex+1,cursor:0,done:state.collectionIndex+1===CONTENT_COLLECTIONS.length};
  await raw.upsertBy('contentMigrations',{id:migrationId},state);return state;
 });
}
