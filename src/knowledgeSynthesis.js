import{sourceRelations}from'./sourceRelations.js';
// Source-linked synthesis by deterministic rules, not a generated commitment.
import {buildSourcePlan} from './sourcePlan.js';
import {searchKnowledge} from './knowledge.js';
import {messageChecklist} from './messageChecklist.js';
import {heuristicExtract} from './reader.js';
import {redactForInference} from './llm/provider.js';
export function synthesizeKnowledge({userId,query,events=[],memories=[],documents=[],savedDocuments=[],contexts=[]}){
 const safeEvents=events.filter(e=>e.userId===userId).slice(-500).filter(e=>!e.extraction?.injectionSuspected&&!heuristicExtract(String(e.bodyText||e.snippet||'').slice(0,20000)).injectionSuspected);
 const safeMemories=memories.filter(m=>m.userId===userId).slice(-200).filter(m=>!heuristicExtract(String(m.text||'')).injectionSuspected);
 const found=searchKnowledge({userId,query,events:safeEvents,memories:safeMemories,contexts:contexts.filter(c=>!heuristicExtract(c.text).injectionSuspected)});
 if(!Array.isArray(documents)||documents.length>11||documents.some(d=>!['note','pdf'].includes(d.kind)||typeof d.text!=='string')||documents.reduce((n,d)=>n+d.text.length,0)>24000)throw Error('Manual source limits exceeded');
 const safeDocuments=documents.filter(d=>!heuristicExtract(d.text).injectionSuspected);
 const sources=[],checklist=[],milestones=[];
 const summary=text=>redactForInference(String(text).trim().split(/(?<=[.!?])\s+|\n/).filter(Boolean).slice(0,2).join(' ')).slice(0,600);
 for(const hit of found.results.slice(0,8)){
  const source={id:hit.id,kind:hit.kind,title:hit.title,excerpt:hit.excerpt,date:hit.date};source.summary=summary(hit.kind==='message'?safeEvents.find(e=>e.id===hit.id)?.bodyText||hit.excerpt:hit.excerpt);sources.push(source);
  if(hit.kind!=='message')continue;
  const event=safeEvents.find(e=>e.id===hit.id),lines=messageChecklist(event);
  for(const item of lines.items.slice(0,4)){if(checklist.length>=20)break;checklist.push({text:item.text,sourceId:hit.id,sourceStart:item.sourceStart,sourceEnd:item.sourceEnd,unconfirmed:true});}
  const deadline=heuristicExtract(String(event.bodyText||event.snippet||'').slice(0,20000)).deadline;
  if(deadline&&milestones.length<8)milestones.push({date:deadline,label:redactForInference(String(event.subject||'Date found in source')).slice(0,220),sourceId:hit.id,unconfirmed:true});
 }

 const terms=[...new Set(query.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu)||[])].slice(0,12);
 let savedPdfHeldBack=0;
 for(const doc of savedDocuments.slice(0,20)){
  if(sources.length>=16)break;
  if(doc.kind!=='saved-pdf'||typeof doc.text!=='string'||!safeEvents.some(e=>e.id===doc.eventId))continue;
  if(heuristicExtract(doc.text).injectionSuspected){savedPdfHeldBack++;continue;}
  if(!terms.every(t=>doc.text.toLocaleLowerCase().includes(t)))continue;
  const first=Math.min(...terms.map(t=>doc.text.toLocaleLowerCase().indexOf(t))),start=Math.max(0,first-70);
  const location='Saved PDF '+String(doc.filename||'attachment').slice(0,200)+', page '+doc.page;
  sources.push({id:doc.id,kind:'saved-pdf',title:redactForInference(location),location:redactForInference(location),eventId:doc.eventId,page:doc.page,attachmentIndex:doc.attachmentIndex,sha256:doc.sha256,date:doc.createdAt,excerpt:redactForInference(doc.text.slice(start,start+600)),summary:summary(doc.text)});
  for(const item of messageChecklist({bodyText:doc.text}).items.slice(0,4)){if(checklist.length>=20)break;checklist.push({...item,sourceId:doc.eventId,sourceLocation:redactForInference(location),savedPdf:true});}
  const date=heuristicExtract(doc.text).deadline;
  if(date&&milestones.length<8)milestones.push({date,label:redactForInference(location),sourceId:doc.eventId,sourceLocation:redactForInference(location),savedPdf:true,unconfirmed:true});
 }

 // Supplied notes and PDF pages are ephemeral context. They cannot become
 // workspace memory or executable tasks through this read-only endpoint.
 for(const [index,doc] of safeDocuments.entries()){
  if(sources.length>=16)break;
  if(!terms.every(t=>doc.text.toLocaleLowerCase().includes(t)))continue;
  const first=Math.min(...terms.map(t=>doc.text.toLocaleLowerCase().indexOf(t))),start=Math.max(0,first-70);
  const id='transient-'+index,location=doc.kind==='pdf'?'Uploaded PDF, page '+doc.page:'Pasted notes';
  sources.push({id,kind:doc.kind,title:location,location,excerpt:redactForInference(doc.text.slice(start,start+600)),summary:summary(doc.text),ephemeral:true});
  for(const item of messageChecklist({bodyText:doc.text}).items.slice(0,4)){
   if(checklist.length>=20)break;
   checklist.push({...item,sourceId:id,sourceLocation:location,ephemeral:true});
  }
  const date=heuristicExtract(doc.text).deadline;
  if(date&&milestones.length<8)milestones.push({date,label:location,sourceId:id,sourceLocation:location,ephemeral:true,unconfirmed:true});
 }
 return {query:redactForInference(query),relations:sourceRelations({sources,contexts:contexts.filter(c=>c.userId===userId)}),reviewPlan:buildSourcePlan({sources,checklist,milestones}),savedPdfHeldBack,sources,checklist,milestones,heldBack:events.filter(e=>e.userId===userId).slice(-500).length-safeEvents.length,manualHeldBack:documents.length-safeDocuments.length,limits:{savedSources:8,totalSources:16,checklist:20,milestones:8},note:'Rule-based brief from up to eight matching saved sources plus matching encrypted saved PDF snapshots, pasted notes and uploaded PDF pages. Saved PDFs link to their message and page, not current provider state. Literal opening summaries are copied context, not generated conclusions. Excerpts and possible action lines are not verified facts or commitments. Dates are found in source text, may conflict and are not a schedule. Source IDs link each message item to its saved snapshot. Memory and owner-authored context/decision records are context only, never task authority. Manual notes/PDF text exist only for this request and are not saved. No model, web search, new sync, saved changes or actions. Search can miss relevant sources; check originals.'};
}
