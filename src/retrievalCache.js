// Short-lived process-local encrypted result cache. Every lookup is keyed by a
// fresh owner-filtered source snapshot, not by query alone. No provider reads.
import{createHash}from'node:crypto';
export function createRetrievalCache({box,maxEntries=64,maxBytes=2000000,ttlMs=60000,clock=()=>Date.now()}={}){
 if(!Number.isInteger(maxEntries)||maxEntries<1||!Number.isInteger(maxBytes)||maxBytes<1||!Number.isFinite(ttlMs)||ttlMs<1)throw Error('Invalid retrieval cache limits');
 const entries=new Map();let bytes=0;
 function drop(key){const old=entries.get(key);if(old){bytes-=old.bytes;entries.delete(key);}}
 function prune(){for(const[k,v]of entries)if(v.until<=clock())drop(k);}
 async function run({userId,dek,query,mode,snapshot,build}){
  if(!userId||!dek)return{...await build(),cache:{status:'bypassed',note:'No private encryption key available'}};
  prune();const key=createHash('sha256').update(JSON.stringify([userId,query,mode,snapshot])).digest('hex'),old=entries.get(key);
  if(old){try{return{...JSON.parse(box.decrypt(dek,old.ciphertext)),cache:{status:'hit',note:'Reused encrypted process-local result only after hashing freshly read saved inputs. No provider freshness implied.'}};}catch{drop(key);}}
  const result=await build(),ciphertext=box.encrypt(dek,JSON.stringify(result)),size=Buffer.byteLength(ciphertext);
  if(size<=maxBytes){while(entries.size>=maxEntries||bytes+size>maxBytes)drop(entries.keys().next().value);entries.set(key,{ciphertext,bytes:size,until:clock()+ttlMs});bytes+=size;}
  return{...result,cache:{status:'miss',note:'Built from current saved inputs. Encrypted process-local cache expires after one minute; no provider freshness implied.'}};
 }
 return{run,clear:()=>{entries.clear();bytes=0;},stats:()=>{prune();return{entries:entries.size,bytes};}};
}
