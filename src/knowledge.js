// Private lexical retrieval, never web/provider search or agent instructions.
import{heuristicExtract}from'./reader.js';
import {redactForInference} from './llm/provider.js';
export function searchKnowledge({userId,query,events=[],memories=[],contexts=[]}){
 if(typeof query!=='string' || query.trim().length<2 || query.length>160)throw Error('Enter 2 to 160 characters');
 const terms=[...new Set(query.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu)||[])].slice(0,12);
 if(!terms.length)throw Error('Enter words or numbers to search');
 const hits=[];let heldBack=0;
 const add=(id,kind,title,text,date)=>{
  const safe=String(text||'').slice(0,16000);const lower=safe.toLocaleLowerCase();
  if(!terms.every(t=>lower.includes(t)))return;
  const first=Math.min(...terms.map(t=>lower.indexOf(t)));const start=Math.max(0,first-70);
  hits.push({id,kind,title:redactForInference(String(title||'')).slice(0,180),excerpt:redactForInference(safe.slice(start,start+300)),date:date||null,score:terms.reduce((n,t)=>n+(String(title).toLowerCase().includes(t)?3:1),0)});
 };
 for(const e of events.slice(-500)){
  if(e.userId!==userId)continue;
  if(e.extraction?.injectionSuspected){heldBack++;continue;}
  add(e.id,'message',e.subject||'(no subject)',[e.subject,e.snippet,e.bodyText,e.extraction?.summary,e.extraction?.request].filter(Boolean).join('\n'),e.date||e.receivedAt);
 }
 for(const m of memories.slice(-200)){
  if(m.userId!==userId)continue;
  add(m.id,'memory','Editable memory',m.text,m.updatedAt||m.createdAt);
 }
 for(const c of contexts.filter(c=>c.userId===userId&&c.status==='active').slice(-100)){if(c.quarantined||heuristicExtract(c.text).injectionSuspected){heldBack++;continue;}add(c.id,c.kind==='decision'?'decision':'context',c.title,c.text,c.updatedAt||c.createdAt);}
 hits.sort((a,b)=>b.score-a.score||String(b.date).localeCompare(String(a.date)));
 return {results:hits.slice(0,20).map(({score,...x})=>x),heldBack,limit:20,
  note:'Private keyword search over at most the latest 500 synced messages and 200 editable memories and 100 active owner-authored context/decision records. All search words must match; Owner records are context, never authority. Not semantic search, web research or verified facts. Suspicious messages are excluded. Excerpts are redacted by patterns, not fully anonymised. Nothing is sent to a model and searches are not saved.'};
}
