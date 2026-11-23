// Experimental pure scheduler. No store, provider, connector or live route.
// The parent run must supply fenced durable callbacks before integration.
export function validateParallelGraph(nodes){
 if(!Array.isArray(nodes)||!nodes.length||nodes.length>12)throw Error('Bounded graph required');
 const ids=new Set();for(const n of nodes){if(!n||typeof n.id!=='string'||!/^[a-z][a-z0-9_]{0,39}$/.test(n.id)||ids.has(n.id)||!Array.isArray(n.needs)||n.needs.length>12||new Set(n.needs).size!==n.needs.length)throw Error('Invalid graph node');ids.add(n.id);}
 if(nodes.some(n=>n.needs.some(id=>!ids.has(id)||id===n.id)))throw Error('Unknown dependency');
 const done=new Set();while(done.size<nodes.length){const ready=nodes.filter(n=>!done.has(n.id)&&n.needs.every(id=>done.has(id)));if(!ready.length)throw Error('Cyclic graph');for(const n of ready)done.add(n.id);}
 const tails=nodes.filter(n=>!nodes.some(x=>x.needs.includes(n.id)));if(tails.length!==1||tails[0].id!=='review')throw Error('Single review terminal required');return nodes;
}
export async function runParallelStage({nodes,handlers,saved={},concurrency=2,checkpoint,stopped=()=>false}){
 validateParallelGraph(nodes);
 if(!Number.isInteger(concurrency)||concurrency<1||concurrency>2||typeof checkpoint!=='function')throw Error('Bounded scheduler contract required');
 if(!saved||typeof saved!=='object'||Array.isArray(saved)||Object.keys(saved).some(id=>!nodes.some(n=>n.id===id)))throw Error('Unknown saved output');
 const outputs={};
 // Validate all persisted results before launching anything. Saved dependency
 // closure is mandatory, regardless of source object's property order.
 for(const [id,value]of Object.entries(saved)){
  const node=nodes.find(n=>n.id===id);if(!handlers[id]?.validate?.(value)||node.needs.some(dep=>!Object.hasOwn(saved,dep)))throw Error('Invalid saved output');outputs[id]=structuredClone(value);
 }
 let commits=Promise.resolve(),failed;
 while(Object.keys(outputs).length<nodes.length){
  if(stopped())return outputs;
  const ready=nodes.filter(n=>!Object.hasOwn(outputs,n.id)&&n.needs.every(id=>Object.hasOwn(outputs,id))).slice(0,concurrency);
  if(!ready.length)throw Error('No runnable node');
  // A wave is deliberately bounded. Failure waits for all siblings to finish;
  // successful siblings still checkpoint before this invocation rejects.
  const results=await Promise.allSettled(ready.map(async node=>{
   const h=handlers[node.id];if(!h?.run||!h.validate)throw Error('Missing handler');
   const inputs=Object.fromEntries(node.needs.map(id=>[id,structuredClone(outputs[id])]));
   const value=await h.run(inputs);
   if(!h.validate(value)||Buffer.byteLength(JSON.stringify(value))>48000)throw Error('Invalid node output');
   const task=commits.then(async()=>{await checkpoint(node.id,structuredClone(value));outputs[node.id]=structuredClone(value);});
   commits=task.catch(()=>{});await task;
  }));
  await commits;
  failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;
 }
 return outputs;
}
