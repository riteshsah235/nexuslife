import {heuristicExtract} from './reader.js';
import {redactForInference} from './llm/provider.js';
// Deterministic source excerpts, never a generated plan or an instruction to
// execute. Offsets point into the saved body/snippet, not into other messages.
export function messageChecklist(event){
 const body=String(event.bodyText||event.snippet||'').slice(0,20000);
 if(event.extraction?.injectionSuspected||heuristicExtract(body).injectionSuspected)return {quarantined:true,items:[],note:'Source held back. No checklist prepared.'};
 const candidates=[...body.matchAll(/[^\n]+/g)];const items=[];const seen=new Set();
 for(const match of candidates){
  const text=match[0].trim();
  if(!/(?:\bplease\s+(?:submit|complete|review|prepare|bring|upload|confirm|sign|read|study|test|fix)|\byou (?:must|need to|should)\b|^(?:[-*•]\s*|\d+[.)]\s*)?(?:submit|complete|review|prepare|bring|upload|confirm|read|study|test|fix)\b|^(?:[-*•]\s*)?sign\s+(?:the|this|your))/i.test(text)||/\b(unsubscribe|newsletter|sponsor|view (?:this|it) in|manage.*preferences)\b/i.test(text))continue;
  if(/\b(no action|no need|do not|don['’]?t)\b/i.test(text))continue;
  // Do not promote an introductory fragment into a useful-looking task.
  // Wrapped requests may be missed; preserving source text beats inventing it.
  const words=text.replace(/^[\s*•\d.)-]+/,'').replace(/[.:;,!?]+$/,'').trim();
  if(/^(?:please\s+)?(?:submit|complete|review|prepare|bring|upload|confirm|sign|read|study|test|fix)$/i.test(words)||/\b(?:the|a|an|your|to|for|with|of|and|or)$/i.test(words))continue;
  const trimmed=text.slice(0,350),safe=redactForInference(trimmed);if(seen.has(safe))continue;seen.add(safe);
  const offset=match.index+match[0].indexOf(text);
  items.push({id:items.length+1,text:safe,sourceStart:offset,sourceEnd:offset+trimmed.length,unconfirmed:true});if(items.length===12)break;
 }
 return {quarantined:false,items,sourceId:event.id,note:'Possible action lines copied from the first 20000 characters of this saved message. Pattern-based, may miss requests or include irrelevant text. Each line is unconfirmed, not advice or permission to act. Links, addresses and common secrets are masked. No model, external retrieval or saved changes.'};
}
