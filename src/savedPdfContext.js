// Owner-bound encrypted PDF snapshots, never a provider read or instruction source.
import{heuristicExtract}from'./reader.js';
export async function savedPdfContext({store,userId,box,dek,events}){
 const byId=new Map(events.filter(e=>e.userId===userId).slice(-500).map(e=>[e.id,e]));
 const rows=(await store.findBy('attachmentReviews',{userId})).slice(-20);
 const documents=[];let characters=0,heldBack=0;
 for(const row of rows){
  const event=byId.get(row.eventId),a=event?.attachments?.[row.index];
  if(row.userId!==userId||row.status!=='ready'||!event||event.demo||event.source!=='gmail'||!a||event.extraction?.injectionSuspected)continue;
  try{
   const r=JSON.parse(box.decrypt(dek,row.encReview));
   if(r.quarantined||r.source?.eventId!==event.id||r.source?.messageId!==event.externalId||a.attachmentId&&r.source?.attachmentId!==a.attachmentId||a.partId&&r.source?.partId!==a.partId||!Array.isArray(r.pages)||r.pages.length>10)continue;
   if(r.pages.some(p=>typeof p.text!=='string'||!Number.isInteger(p.page)||p.page<1||p.page>10)||heuristicExtract(r.pages.map(p=>p.text).join('\n')).injectionSuspected){heldBack++;continue;}
   for(const page of r.pages){
    if(documents.length>=20||characters+page.text.length>24000)break;
    characters+=page.text.length;documents.push({id:row.id+'-page-'+page.page,kind:'saved-pdf',text:page.text,page:page.page,eventId:event.id,attachmentIndex:row.index,filename:r.source.filename,createdAt:row.createdAt,sha256:r.source.sha256});
   }
  }catch{heldBack++;}
 }
 return{documents,heldBack,limits:{reviews:20,pages:20,characters:24000}};
}
