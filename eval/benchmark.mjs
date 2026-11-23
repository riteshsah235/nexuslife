// Deterministic templated benchmark, separate from the 30 labelled regression cases.
// Repetitions vary dates/phrasing, not independent real-world samples.
import {heuristicExtract} from '../src/reader.js';
import {detectConflicts} from '../src/chronos.js';
import {performance} from 'node:perf_hooks';
const now=new Date('2026-11-01T10:00:00Z');let deadlines=0,conflicts=0;const durations=[];
for(let i=0;i<150;i++){
 const day=String(2+i%25).padStart(2,'0');const date=`2026-11-${day}`;
 const text=[`Please submit the report. Deadline is ${date}.`,`Please review the plan, due ${date}.`,`Complete the checklist by ${date}.`][i%3];
 const t=performance.now();const ex=heuristicExtract(text,{now});durations.push(performance.now()-t);if(ex.deadline===date)deadlines++;
 const base=Date.UTC(2026,10,2+i%25,9);const busy=[{start:new Date(base).toISOString(),end:new Date(base+3600000).toISOString()}];
 const overlap=i%2===0;const start=base+(overlap?1800000:3600000);const p=[{start:new Date(start).toISOString(),end:new Date(start+1800000).toISOString()}];
 if((detectConflicts(p,busy).length>0)===overlap)conflicts++;
}
durations.sort((a,b)=>a-b);
console.log(JSON.stringify({cases:150,deadlineExactMatch:deadlines,deadlineRecall:deadlines/150,calendarClassificationCorrect:conflicts,calendarAccuracy:conflicts/150,medianRulesExtractionMs:durations[75],limits:'Templated synthetic date/conflict benchmark only, not four-class triage accuracy, model quality, beta acceptance, production latency or independent security testing.'},null,2));
if(deadlines!==150||conflicts!==150)process.exitCode=1;
