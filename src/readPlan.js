// Trusted finite branch selection for the private read-only workflow. Source
// values can select fewer reads, never destinations, scopes, recipients or tools.
export function buildReadPlan(extraction){
 const reply=['reply','schedule','other'].includes(extraction?.requestedAction);
 const calendar=reply&&(extraction?.requestedAction==='schedule'||(extraction?.proposedTimes||[]).length>0);
 const blocked=extraction?.injectionSuspected===true;
 return{version:1,mode:'bounded-read-only',route:blocked?'stop':!reply?'source-only':calendar?'scheduling-review':'reply-review',calendarRead:!blocked&&calendar,draft:!blocked&&reply,
 limits:{calendarStagesPerAttempt:calendar&&!blocked?3:0,draftStagesPerAttempt:reply&&!blocked?1:0,replans:0},
 reason:blocked?'Suspicious source stops this workflow.':!reply?'No reply classified; stop after source review.':calendar?'Scheduling evidence permits bounded primary-calendar free/busy checks.':'No scheduling evidence classified; calendar is not read.',
 note:'Deterministic branch from validated extraction, not a general-purpose planner or proof of source intent. No model-selected tools, new access, cached availability, writes or automatic decisions. Misclassification can miss a scheduling request; review the original source.'};
}
