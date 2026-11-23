// Bounded review planning only. No model-selected tools, obligations or effects.
// Source dates can conflict; never collapse them into one promised deadline.
export function buildSourcePlan({sources=[],checklist=[],milestones=[]}){
 const linked=new Map(sources.map(s=>[s.id,s]));
 const dates=[...new Set(milestones.map(m=>m.date).filter(Boolean))].sort();
 const conflicts=dates.length>1?[{kind:'multiple-source-dates',dates,note:'Multiple dates found. They may refer to different work or revisions. Confirm their meaning before choosing a deadline.'}]:[];
 const gaps=[];
 if(!sources.length)gaps.push({kind:'sources',question:'Which source material should this plan cover? No source matched this keyword query.'});
 if(conflicts.length)gaps.push({kind:'date-choice',question:'Which dated source applies to this work, and are the other dates separate milestones or outdated?'});
 if(!milestones.length)gaps.push({kind:'no-date',question:'Is there a deadline? None was found in the matching source rules.'});
 const steps=[],dedup=new Set();
 for(const item of checklist){
  if(steps.length>=12)break;
  const source=linked.get(item.sourceId)||sources.find(s=>s.eventId===item.sourceId);
  if(!source)continue;
  const key=JSON.stringify([item.sourceId,item.sourceLocation,item.sourceStart,item.sourceEnd]);if(dedup.has(key))continue;dedup.add(key);
  const possibleDates=milestones.filter(m=>m.sourceId===item.sourceId&&(m.sourceLocation||null)===(item.sourceLocation||null)).map(m=>m.date);
  steps.push({id:'review-step-'+(steps.length+1),instruction:'Check this possible action against its source',sourceText:item.text,sourceId:item.sourceId,sourceLocation:item.sourceLocation||null,sourceStart:item.sourceStart,sourceEnd:item.sourceEnd,ephemeral:item.ephemeral===true,savedPdf:item.savedPdf===true,possibleDates:[...new Set(possibleDates)],status:'needs-source-review',unconfirmed:true});
 }
 if(sources.length&&!steps.length)gaps.push({kind:'no-actions',question:'What outcome do you want from these sources? No complete action line was found.'});
 // Date evidence only sorts review priority. It never schedules actual work.
 steps.sort((a,b)=>(a.possibleDates[0]||'9999').localeCompare(b.possibleDates[0]||'9999'));
 return{mode:'source-review-only',steps,gaps,conflicts,counts:{sources:sources.length,possibleActions:checklist.length,shownSteps:steps.length},limits:{steps:12},note:'A deterministic review order adapted to matching source evidence and missing information. It is not an execution plan, confirmed task list, dependency graph or schedule. Steps copy untrusted source text and cannot authorize tools, spending, sharing or messages. Nothing saved, executed or sent to AI. Rerun after the source or your query changes.'};
}
