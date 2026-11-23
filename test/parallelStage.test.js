import test from 'node:test';import assert from 'node:assert/strict';import{runParallelStage,validateParallelGraph}from'../src/parallelStage.js';
const nodes=[{id:'extract',needs:[]},{id:'calendar',needs:['extract']},{id:'checklist',needs:['extract']},{id:'review',needs:['calendar','checklist']}];
const handlers=()=>Object.fromEntries(nodes.map(n=>[n.id,{run:async()=>({ok:true}),validate:v=>v?.ok===true}]));
test('definition rejects cycles, duplicates, missing dependencies and multiple terminals',()=>{
 for(const graph of [[],[{id:'review',needs:['absent']}],[{id:'a',needs:['review']},{id:'review',needs:['a']}],[{id:'review',needs:[]},{id:'review',needs:[]}],[{id:'a',needs:[]},{id:'review',needs:[]}]])assert.throws(()=>validateParallelGraph(graph));assert.equal(validateParallelGraph(nodes),nodes);
});
test('independent siblings overlap, dependents wait, checkpoint callbacks serialize',async()=>{
 const h=handlers();let active=0,maxActive=0,committing=false;const order=[];let both;const gate=new Promise(r=>both=r);
 for(const id of ['calendar','checklist'])h[id].run=async input=>{assert.deepEqual(Object.keys(input),['extract']);assert.ok(!('checklist'in input));active++;maxActive=Math.max(maxActive,active);if(active===2)both();await gate;active--;return{ok:true};};
 const result=await runParallelStage({nodes,handlers:h,checkpoint:async id=>{assert.equal(committing,false);committing=true;await new Promise(r=>setTimeout(r,1));order.push(id);committing=false;}});assert.equal(maxActive,2);assert.equal(order[0],'extract');assert.equal(order.at(-1),'review');assert.equal(Object.keys(result).length,4);
});
test('a failed sibling waits for the slow successful sibling and resumes from its checkpoint',async()=>{
 const h=handlers();const saved={};let release,started;const gate=new Promise(r=>release=r),start=new Promise(r=>started=r);h.calendar.run=async()=>{started();await gate;return{ok:true};};h.checklist.run=async()=>{throw Error('synthetic stop');};let settled=false;
 const running=runParallelStage({nodes,handlers:h,checkpoint:async(id,v)=>{saved[id]=v;}}).catch(e=>{settled=true;throw e;});await start;await new Promise(r=>setImmediate(r));assert.equal(settled,false);release();await assert.rejects(running,/stop/);assert.ok(saved.calendar);assert.equal(saved.checklist,undefined);
 const resumed=handlers();resumed.extract.run=async()=>{throw Error('must reuse');};resumed.calendar.run=async()=>{throw Error('must reuse');};await runParallelStage({nodes,handlers:resumed,saved,checkpoint:async(id,v)=>{saved[id]=v;}});assert.ok(saved.review);
});
test('invalid persisted closure/results and malformed worker outputs cannot reach review',async()=>{
 for(const saved of [{review:{ok:true}},{extract:{ok:false}},{unknown:{ok:true}}])await assert.rejects(runParallelStage({nodes,handlers:handlers(),saved,checkpoint:async()=>{throw Error('must not commit');}}),/saved/);
 const h=handlers();h.calendar.run=async()=>({ok:false});let review=false;h.review.run=async()=>{review=true;return{ok:true};};await assert.rejects(runParallelStage({nodes,handlers:h,checkpoint:async()=>{}}),/output/);assert.equal(review,false);
});
test('fenced checkpoint failure waits for sibling and leaves dependent uncommitted',async()=>{
 const h=handlers();const committed=[];await assert.rejects(runParallelStage({nodes,handlers:h,checkpoint:async id=>{if(id==='calendar')throw Error('fenced');committed.push(id);}}),/fenced/);assert.ok(!committed.includes('review'));
});
test('node inputs and saved output are detached copies, stage is not in live dispatcher',async()=>{
 const saved={extract:{ok:true,nested:{n:1}}};const h=handlers();h.calendar.run=async input=>{input.extract.nested.n=9;return{ok:true};};await runParallelStage({nodes,handlers:h,saved,checkpoint:async()=>{}});assert.equal(saved.extract.nested.n,1);
 const fs=await import('node:fs');for(const file of ['server.js','orchestrator.js','workflow.js'])assert.ok(!fs.readFileSync(new URL('../src/'+file,import.meta.url),'utf8').includes('parallelStage'));
});
