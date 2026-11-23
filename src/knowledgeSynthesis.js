// Source-linked synthesis by deterministic rules, not a generated commitment.
import {searchKnowledge} from './knowledge.js';
import {messageChecklist} from './messageChecklist.js';
import {heuristicExtract} from './reader.js';
import {redactForInference} from './llm/provider.js';
export function synthesizeKnowledge({userId,query,events=[],memories=[]}){
 const safeEvents=events.filter(e=>e.userId===userId).slice(-500).filter(e=>!e.extraction?.injectionSuspected&&!heuristicExtract(String(e.bodyText||e.snippet||'').slice(0,20000)).injectionSuspected);
 const safeMemories=memories.filter(m=>m.userId===userId).slice(-200).filter(m=>!heuristicExtract(String(m.text||'')).injectionSuspected);
 const found=searchKnowledge({userId,query,events:safeEvents,memories:safeMemories});
 const sources=[],checklist=[],milestones=[];
 for(const hit of found.results.slice(0,8)){
  const source={id:hit.id,kind:hit.kind,title:hit.title,excerpt:hit.excerpt,date:hit.date};sources.push(source);
  if(hit.kind!=='message')continue;
  const event=safeEvents.find(e=>e.id===hit.id),lines=messageChecklist(event);
  for(const item of lines.items.slice(0,4)){if(checklist.length>=20)break;checklist.push({text:item.text,sourceId:hit.id,sourceStart:item.sourceStart,sourceEnd:item.sourceEnd,unconfirmed:true});}
  const deadline=heuristicExtract(String(event.bodyText||event.snippet||'').slice(0,20000)).deadline;
  if(deadline&&milestones.length<8)milestones.push({date:deadline,label:redactForInference(String(event.subject||'Date found in source')).slice(0,220),sourceId:hit.id,unconfirmed:true});
 }
 return {query:redactForInference(query),sources,checklist,milestones,heldBack:events.filter(e=>e.userId===userId).slice(-500).length-safeEvents.length,limits:{sources:8,checklist:20,milestones:8},note:'Rule-based brief from up to eight matching saved sources. Excerpts and possible action lines are not verified facts or commitments. Dates are found in saved message text, may conflict and are not a schedule. Source IDs link each message item to its saved snapshot. Memory entries are context only, never task authority. No model, web search, new sync, saved changes or actions. Search can miss relevant sources; check originals.'};
}
