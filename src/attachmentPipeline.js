import {createHash} from 'node:crypto';
import {reviewSavedPdf} from './attachmentReview.js';
const stamp=e=>JSON.stringify([e.externalId,e.threadId,e.attachments,e.bodyText,e.snippet,e.extraction?.injectionSuspected]);
// Per-sync budget, never scans older saved mail or sends PDF text to AI.
export async function processNewAttachments({store,event,box,dek,getMessage,getAttachment,budget,jobContext,now=()=>Date.now()}){
 const settings=async tx=>(await tx.findBy('processing',{userId:event.userId}))[0];
 if(!(await settings(store))?.attachmentsEnabled||!dek)return{processed:0,skipped:true};
 const check=async tx=>{
  if(jobContext){const job=await tx.get('jobs',jobContext.id);if(!job||job.userId!==event.userId||job.status!=='running'||job.claimId!==jobContext.claimId||Date.parse(job.leaseUntil)<=now())throw Error('Attachment queue claim fenced');}
  const prefs=await settings(tx),fresh=await tx.get('events',event.id);
  const conn=(await tx.findBy('connections',{userId:event.userId,provider:'google',status:'active'}))[0];
  if(!prefs?.attachmentsEnabled||!fresh||fresh.userId!==event.userId||stamp(fresh)!==stamp(event)||!conn?.scopes?.includes('https://www.googleapis.com/auth/gmail.readonly'))throw Error('Attachment processing stopped');
 };
 let processed=0;
 for(const [index,a]of(event.attachments||[]).entries()){
  if(budget.remaining<=0)break;
  if(a.mimeType!=='application/pdf'||!Number.isSafeInteger(a.size)||a.size<1||a.size>512000)continue;
  const id='pdf-'+createHash('sha256').update(JSON.stringify([event.userId,event.id,index,a])).digest('hex');
  if(await store.get('attachmentReviews',id))continue;
  await check(store);budget.remaining--;
  let review,status='ready';
  try{review=await reviewSavedPdf({event,userId:event.userId,index,getMessage,getAttachment,checkActive:()=>check(store)});if(review.quarantined)status='quarantined';review.note=review.quarantined?'Entire PDF held back for suspicious instructions. No extracted text saved or sent to AI.':'Encrypted saved review of the bound Gmail PDF. Extracted text may be incomplete or out of order. Dates and action lines are unconfirmed. No OCR, model input, links or automatic actions.';}
  catch{await check(store);status='unavailable';review={note:'PDF was not read within supported limits. Review the original attachment.',pages:[]};}
  // All extracted source text, metadata and dates are encrypted together.
  await store.mutate(async tx=>{await check(tx);if(await tx.get('attachmentReviews',id))return;await tx.insert('attachmentReviews',{id,userId:event.userId,eventId:event.id,index,status,createdAt:new Date(now()).toISOString(),encReview:box.encrypt(dek,JSON.stringify(review))});});processed++;
 }
 return{processed};
}
