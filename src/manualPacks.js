import {heuristicExtract} from './reader.js';
import {redactForInference} from './llm/provider.js';
// Manual-input packs: no connector access, external retrieval or model calls.
export function prepareManualPack(kind,text) {
 if(!['study','repo','meeting'].includes(kind) || typeof text!=='string' || !text.trim() || text.length>12000)throw Error('Choose a pack and enter 1 to 12000 characters');
 const ex=heuristicExtract(text);
 if(ex.injectionSuspected)return {quarantined:true,note:'Input was held back because it tried to direct the assistant. No plan prepared.'};
 const lines=text.split(/\n|(?<=[.!?])\s+/).map(s=>s.trim()).filter(Boolean).slice(0,30).map(s=>redactForInference(s).slice(0,350));
 const asks=lines.filter(s=>/\b(todo|fix|test|review|submit|complete|prepare|study|read|implement|deadline|due|question|discuss|decide)\b/i.test(s));
 const checklist=(asks.length?asks:lines).slice(0,12).map((line,i)=>({id:i+1,text:line,confirmed:false}));
 return {quarantined:false,kind,checklist,deadline:ex.deadline,questions:kind==='study'?['Which milestone will you tackle first?','How much time can you give this?']:kind==='repo'?['Which changes need review or tests?','Are there blockers or unmerged changes missing from this paste?']:['What decision do you need from this meeting?','Which facts need checking before you attend?'],note:'Local preparation from your pasted text only. No research, repository access, scheduling or verified facts. Checklist lines and dates are unconfirmed; nothing is saved or sent to a model.'};
}
export function wellnessSuggestions(availability) {
 if(!availability || availability.status==='not_checked')return {checked:false,suggestions:[],note:'Calendar busy windows were not checked. No break suggestion is inferred.'};
 const ranges=[...(availability.todayBusy||[])].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
 const suggestions=[];
 for(let i=0;i<ranges.length;i++){
  const current=ranges[i];const duration=(Date.parse(current.end)-Date.parse(current.start))/60000;
  if(duration>=90)suggestions.push({after:current.end,text:'A long busy block ends here. Consider a break if it suits your day.'});
  const next=ranges[i+1];if(next){const gap=(Date.parse(next.start)-Date.parse(current.end))/60000;if(gap>0 && gap<15)suggestions.push({after:current.end,text:'A short gap between busy blocks. Consider leaving some recovery time.'});}
 }
 return {checked:true,suggestions:suggestions.slice(0,5),note:'Optional on-open suggestions from busy windows only, not health advice, reminders or calendar changes. Overlapping blocks may already be merged.'};
}
