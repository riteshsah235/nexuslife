// Explicitly saved mail-evidence snapshots, never transactions or payment state.
import crypto from'node:crypto';
import{deriveLedger}from'./ledger.js';
import{heuristicExtract}from'./reader.js';
const digest=e=>crypto.createHash('sha256').update(JSON.stringify([e.subject||'',e.snippet||'',e.bodyText||''])).digest('hex');
export function ledgerSnapshot(event,{now=new Date(),timezone='UTC'}={}){
 const result=deriveLedger([event],{now,timezone}),entry=[...result.entries,...result.notices][0];
 if(!entry)throw Error('No supported payment amount or explicit dated notice in this saved message');
 return{version:1,capturedAt:now.toISOString(),sourceDigest:digest(event),entry};
}
export async function readLedgerSnapshots({store,userId,box,dek,now=new Date(),timezone='UTC'}){
 const snapshots=[];let unavailable=0;
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 for(const row of(await store.findBy('ledgerSnapshots',{userId})).slice(-100)){
  try{
   if(row.userId!==userId)throw Error();const saved=JSON.parse(box.decrypt(dek,row.encSnapshot));
   if(saved.version!==1||saved.entry?.userId!==userId||typeof saved.entry.eventId!=='string'||!Array.isArray(saved.entry.amountCandidates)||!Array.isArray(saved.entry.dateMentions))throw Error();
   const source=await store.get('events',saved.entry.eventId);
   if(source?.userId===userId&&(source.extraction?.injectionSuspected||heuristicExtract([source.subject,source.snippet,source.bodyText].filter(Boolean).join('\n').slice(0,20000)).injectionSuspected))throw Error();
   const sourceStatus=!source||source.userId!==userId?'unavailable':digest(source)!==saved.sourceDigest?'changed':'matches-saved-snapshot';
   const dateMentions=saved.entry.dateMentions.map(d=>{const days=Math.round((Date.parse(d.date)-Date.parse(today))/86400000);return{...d,status:days<0?'past-date':days===0?'today':days<=7?'within-seven-days':'later'};});
   snapshots.push({id:row.id,capturedAt:saved.capturedAt,sourceStatus,entry:{...saved.entry,dateMentions},unconfirmed:true});
  }catch{unavailable++;}
 }
 return{snapshots:snapshots.reverse(),unavailable,today,timezone,note:'Private encrypted snapshots saved by you from previously synced messages. Amounts and dates remain unconfirmed source text, not verified transactions, spending totals, paid/unpaid state or permission to pay. Source matching compares only the current saved message, never live Gmail. Dates refresh when opened, not a push reminder. Re-save from the source to replace a snapshot after checking changes. At most 100 saved snapshots.'};
}
