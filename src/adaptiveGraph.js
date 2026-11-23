// Trusted finite task planner. Untrusted fields select only an allowlisted read
// route, never node names, recipients, providers, scopes or effects.
import{buildReadPlan}from'./readPlan.js';
export function adaptiveNodes(extraction){
 const plan=buildReadPlan(extraction),nodes=[{id:'extract',needs:[]}];
 if(plan.route==='stop'||plan.route==='source-only')return{plan,nodes};
 if(plan.calendarRead)nodes.push({id:'calendar',needs:['extract']});
 nodes.push({id:'checklist',needs:['extract']});
 const context=['extract','checklist',...(plan.calendarRead?['calendar']:[])];
 nodes.push({id:'draft',needs:context},{id:'verify',needs:[...context,'draft']},{id:'policy',needs:['draft','verify']},{id:'review',needs:[...context,'draft','verify','policy']});
 return{plan:{...plan,version:2,graphVersion:3,limits:{...plan.limits,nodes:8,replans:0}},nodes};
}
