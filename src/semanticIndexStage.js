// Staged only, not imported by the server. Explicit source-bound encrypted
// embedding index. No provider read, query persistence or tool authority.
import{createHash}from'node:crypto';import{heuristicExtract}from'./reader.js';import{redactForInference}from'./llm/provider.js';
export const SEMANTIC_MODEL='Xenova/all-MiniLM-L6-v2@751bff37182d3f1213fa05d7196b954e230abad9:q8:mean:normalize:384';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function semanticSources(userId,rows){
 if(!userId||!Array.isArray(rows)||rows.length>200)throw Error('Bounded source snapshot required');
 const sources=[],keys=new Set();let heldBack=0;
 for(const row of rows){
  if(row.userId!==userId)throw Error('Semantic source owner mismatch');
  if(typeof row.id!=='string'||!row.id||row.id.length>200||!['message','memory','context','decision','saved-pdf'].includes(row.kind)||typeof row.text!=='string'||row.text.length>16000||typeof row.title!=='string'||row.title.length>180)throw Error('Invalid semantic source');
  const key=row.kind+':'+row.id;if(keys.has(key))throw Error('Duplicate semantic source');keys.add(key);
  if(row.quarantined||(['context','decision'].includes(row.kind)&&row.status!=='active')||row.status==='superseded'||heuristicExtract(row.title+'\n'+row.text).injectionSuspected){heldBack++;continue;}
  if(row.kind==='saved-pdf'&&(!Number.isInteger(row.page)||row.page<1||row.page>10||typeof row.eventId!=='string'))throw Error('PDF source binding required');
  sources.push({id:row.id,kind:row.kind,title:row.title,text:row.text,...(row.kind==='saved-pdf'?{eventId:row.eventId,page:row.page}:{})});
 }
 const parents=new Set(sources.filter(s=>s.kind==='message').map(s=>s.id));
 for(let i=sources.length-1;i>=0;i--)if(sources[i].kind==='saved-pdf'&&!parents.has(sources[i].eventId)){sources.splice(i,1);heldBack++;}
 sources.sort((a,b)=>(a.kind+':'+a.id).localeCompare(b.kind+':'+b.id));
 return{sources,heldBack,digest:hash([userId,SEMANTIC_MODEL,sources])};
}
function chunksOf(sources){const chunks=[];for(const s of sources)for(let start=0;start<s.text.length;start+=360){if(chunks.length>=128)throw Error('Semantic chunk bound exceeded');const end=Math.min(s.text.length,start+400);if(s.text.slice(start,end).trim())chunks.push({id:s.id,kind:s.kind,start,end});if(end===s.text.length)break;}return chunks;}
export function validVectors(v,count){return Array.isArray(v)&&v.length===count&&v.every(a=>Array.isArray(a)&&a.length===384&&a.every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=1.001)&&Math.abs(a.reduce((s,n)=>s+n*n,0)-1)<.02);}
export async function buildSemanticIndex({store,userId,box,dek,loadSources,embed}){
 if(userId==='demo-user'||!dek)throw Error('Private semantic key required');
 const snapshot=semanticSources(userId,await loadSources(store)),chunks=chunksOf(snapshot.sources);
 const texts=chunks.map(c=>snapshot.sources.find(s=>s.id===c.id&&s.kind===c.kind).text.slice(c.start,c.end));
 const vectors=texts.length?await embed(texts):[];if(!validVectors(vectors,chunks.length))throw Error('Invalid semantic vectors');
 const payload={version:1,userId,model:SEMANTIC_MODEL,digest:snapshot.digest,chunks,vectors};const plain=JSON.stringify(payload);if(Buffer.byteLength(plain)>1500000)throw Error('Semantic index too large');
 const encIndex=box.encrypt(dek,plain);
 await store.mutate(async tx=>{const current=semanticSources(userId,await loadSources(tx));if(current.digest!==snapshot.digest)throw Error('Semantic sources changed during build');await tx.upsertBy('semanticIndexes',{userId},{id:'semantic-'+userId,userId,encIndex,updatedAt:new Date().toISOString()});});
 return{status:'built',chunks:chunks.length,sources:snapshot.sources.length,heldBack:snapshot.heldBack,model:SEMANTIC_MODEL};
}
export async function searchSemanticIndex({store,userId,box,dek,loadSources,embed,query}){
 if(typeof query!=='string'||query.trim().length<2||query.length>160)throw Error('Enter 2 to 160 characters');
 const snapshot=semanticSources(userId,await loadSources(store)),rows=await store.findBy('semanticIndexes',{userId});
 const unavailable=reason=>({status:'unavailable',reason,results:[],heldBack:snapshot.heldBack});
 if(rows.length!==1||rows[0].userId!==userId||!dek)return unavailable('Build a private source-bound index first');
 if(typeof rows[0].encIndex!=='string'||!rows[0].encIndex.startsWith('v1:')||rows[0].encIndex.length>2100000)return unavailable('Index size invalid; rebuild required');
 let p;try{p=JSON.parse(box.decrypt(dek,rows[0].encIndex));}catch{return unavailable('Index unreadable; rebuild required');}
 if(!p||typeof p!=='object'||p.version!==1||p.userId!==userId||p.model!==SEMANTIC_MODEL||p.digest!==snapshot.digest)return unavailable('Sources or model changed; rebuild required');
 const chunks=chunksOf(snapshot.sources);if(hash(chunks)!==hash(p.chunks)||!validVectors(p.vectors,chunks.length))return unavailable('Index validation failed; rebuild required');
 let q;try{q=await embed([query]);if(!validVectors(q,1))throw Error('Invalid query vector');}catch{return unavailable('Local embedding unavailable');}
 // A source can be deleted/quarantined while the query model runs. Recheck
 // after inference before using any excerpt or persisted vector.
 const current=semanticSources(userId,await loadSources(store));if(current.digest!==snapshot.digest)return unavailable('Sources changed during search; retry');
 const results=chunks.map((c,i)=>{const s=current.sources.find(s=>s.id===c.id&&s.kind===c.kind),score=p.vectors[i].reduce((sum,n,j)=>sum+n*q[0][j],0);return{id:c.id,kind:c.kind,title:redactForInference(s.title),sourceStart:c.start,sourceEnd:c.end,excerpt:redactForInference(s.text.slice(c.start,c.end)),...(s.kind==='saved-pdf'?{eventId:s.eventId,page:s.page}:{}),similarity:Math.round(score*1000)/1000,unconfirmed:true};}).sort((a,b)=>b.similarity-a.similarity).slice(0,12);
 return{status:'ranked',results,heldBack:current.heldBack,model:SEMANTIC_MODEL,note:'Local MiniLM similarity ranking, not confidence, truth, completeness or authority. Excerpts are current eligible saved source slices, pattern-redacted. English-focused model can miss multilingual meaning, negation, contradictions and important sources. Nothing is sent externally or becomes a task or grant.'};
}
