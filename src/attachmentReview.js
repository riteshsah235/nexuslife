// An attachment is bound to one saved owner/message. No model or persistence.
import {createHash} from 'node:crypto';
import {readPdfSources} from './pdf.js';
import {heuristicExtract} from './reader.js';
import {messageChecklist} from './messageChecklist.js';
import {redactForInference} from './llm/provider.js';
export function selectSavedPdf(event,index,current){
 if(event.source!=='gmail'||event.demo||!Number.isInteger(index)||index<0)throw Error('Unsupported attachment source');
 const saved=event.attachments?.[index];
 if(!saved||saved.mimeType!=='application/pdf'||!Number.isSafeInteger(saved.size)||saved.size<1||saved.size>512000)throw Error('Choose a PDF attachment under 500 KB');
 if(current.id!==event.externalId||current.threadId!==event.threadId)throw Error('Message source changed');
 const matches=(current.attachments||[]).filter(a=>a.filename===saved.filename&&a.mimeType===saved.mimeType&&a.size===saved.size&&(!saved.attachmentId||a.attachmentId===saved.attachmentId)&&(!saved.partId||a.partId===saved.partId));
 if(matches.length!==1||!matches[0].attachmentId)throw Error('Attachment source is missing or ambiguous. Sync a new snapshot before retrying');
 return matches[0];
}
export async function reviewSavedPdf({event,userId,index,getMessage,getAttachment,checkActive=async()=>{},parse=readPdfSources}){
 if(!event||event.userId!==userId)throw Error('Attachment owner mismatch');
 if(event.extraction?.injectionSuspected||heuristicExtract(event.bodyText||event.snippet||'').injectionSuspected)throw Error('Message held back for safety');
 // Validate before any provider call, then bind against current provider metadata.
 const saved=event.attachments?.[index];
 if(event.source!=='gmail'||event.demo||!Number.isInteger(index)||index<0||saved?.mimeType!=='application/pdf'||!Number.isSafeInteger(saved.size)||saved.size<1||saved.size>512000)throw Error('Choose a PDF attachment under 500 KB');
 await checkActive();const current=await getMessage(event.externalId);const attachment=selectSavedPdf(event,index,current);
 await checkActive();const bytes=await getAttachment(event.externalId,attachment.attachmentId);
 if(bytes.length!==attachment.size||bytes.length>512000)throw Error('Attachment size changed');
 const digest=createHash('sha256').update(bytes).digest('hex');
 const parsed=await parse(bytes.toString('base64'));
 const source={eventId:event.id,messageId:event.externalId,partId:attachment.partId||null,attachmentId:attachment.attachmentId,sha256:digest,filename:redactForInference(saved.filename).slice(0,200)};
 await checkActive();
 if(heuristicExtract(parsed.text).injectionSuspected)return{source,quarantined:true,pages:[],note:'Entire PDF held back because its text tried to direct the assistant. Nothing saved or sent to AI.'};
 return{source,quarantined:false,pages:parsed.sources.map(p=>({page:p.page,text:redactForInference(p.text),checklist:messageChecklist({bodyText:p.text}).items,deadline:heuristicExtract(p.text).deadline})),note:'Read from the exact Gmail message and attachment shown above. Extracted text can be incomplete or out of order. Dates and action lines are unconfirmed, never authority to act. Text-only PDF, no OCR. No model, external links, saved changes or mail actions.'};
}
