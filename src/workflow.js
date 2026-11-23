// Bounded workflow checkpoints. Graph definitions and handlers are trusted code,
// never message/model output. Outputs stay private alongside existing run data.
import{isDeepStrictEqual}from'node:util';
import{adaptiveNodes}from'./adaptiveGraph.js';
import {withInferenceContext} from './inferenceContext.js';
import { createHash, randomUUID } from 'node:crypto';
import {runParallelStage} from './parallelStage.js';
import { AuditLog } from './audit.js';
export const GRAPH_VERSION = 1;
export const GRAPH = Object.freeze([
  { id: 'extract', needs: [] }, { id: 'calendar', needs: ['extract'] },
  { id: 'draft', needs: ['extract','calendar'] },
  { id: 'verify', needs: ['extract','calendar','draft'] },
  { id: 'policy', needs: ['draft','verify'] },
  { id: 'review', needs: ['extract','calendar','draft','verify','policy'] }
]);
export const GRAPH_V2=Object.freeze([...GRAPH.slice(0,2),{id:'checklist',needs:['extract']},...GRAPH.slice(2,-1),{id:'review',needs:['extract','calendar','checklist','draft','verify','policy']}]);
export const terminal = r => ['done','blocked','approval_pending','cancelled'].includes(r.state);
export class WorkflowBusy extends Error {}
export class WorkflowFenced extends Error {}
export async function executeGraph({ store, event, handlers, now = () => Date.now(), leaseMs = 300000, jobContext, version=1 }) {
  if(![1,2,3].includes(version))throw Error('Unsupported workflow version');
  let nodes=version===2?GRAPH_V2:GRAPH;
  const selectNodes=outputs=>version===3&&outputs.extract?adaptiveNodes(outputs.extract.extraction):null;
  if (!event.id || !event.userId) throw new Error('Workflow owner and event required');
  const token = randomUUID();
  const fingerprint = e => createHash('sha256').update(JSON.stringify([e.id,e.userId,e.bodyText,e.snippet,e.from,e.fromName,e.subject,e.participants])).digest('hex');
  const inputHash = fingerprint(event);
  const checkJob = async tx => {
    if (!jobContext) return;
    const job = await tx.get('jobs',jobContext.id);
    if (!job || job.userId!==event.userId || job.status!=='running' || job.claimId!==jobContext.claimId || Date.parse(job.leaseUntil)<=now()) throw new WorkflowFenced('Workflow queue claim expired');
  };
  const run = await store.mutate(async tx => {
    await checkJob(tx);
    const storedEvent = await tx.get('events', event.id);
    if (!storedEvent || storedEvent.userId !== event.userId || fingerprint(storedEvent)!==inputHash) throw new Error('Workflow event owner mismatch');
    let r = (await tx.findBy('runs', { eventId: event.id, userId: event.userId }))[0];
    if (r && !r.workflow) return r; // Never rewrite legacy history.
    if (r && r.workflow.version !== version) throw new Error('Unsupported workflow version');
    if (r && r.workflow.inputHash!==inputHash) throw new Error('Workflow source changed; manual review required');
    if (r && terminal(r)) return r;
    if (r?.workflow.claim && r.workflow.leaseUntil > now()) throw new WorkflowBusy('Workflow already running');
    if (!r) r = await tx.insert('runs', { id: 'run-' + randomUUID(), eventId: event.id, userId: event.userId,
      state: 'extract', steps: [], createdAt: new Date(now()).toISOString(), costTokens: 0,
      workflow: { version, inputHash, outputs: {}, completed: [], attempts: 0 } });
    if (r.workflow.attempts >= 3) return tx.update('runs', r.id, { state: 'failed', error: 'Workflow retry limit reached' });
    return tx.update('runs', r.id, { error: null, workflow: { ...r.workflow, claim: token,
      leaseUntil: now() + leaseMs, attempts: r.workflow.attempts + 1 } });
  });
  if (!run.workflow || terminal(run) || run.workflow.claim!==token) return run;
  const owned = async tx => {
    await checkJob(tx);
    const r = await tx.get('runs', run.id);
    const e = await tx.get('events', event.id);
    if (!r || r.userId !== event.userId || !e || e.userId !== event.userId ||
        r.workflow?.version!==version || r.workflow?.claim !== token || r.workflow.leaseUntil <= now() || fingerprint(e)!==inputHash || terminal(r)) throw new WorkflowFenced('Workflow claim no longer valid');
    return r;
  };
  try {
    let latest=run;
    const commitNode=async(node,result,startedAtMs)=>{
      return store.mutate(async tx => {
        const current = await owned(tx);
        if(node.needs.some(id=>!current.workflow.completed.includes(id))||current.workflow.completed.includes(node.id))throw Error('Workflow checkpoint dependency invalid');
        const handler=handlers[node.id];
        if(!handler?.validate(result)||Buffer.byteLength(JSON.stringify(result))>48000)throw Error('Invalid workflow output');
        // Local effects and checkpoint share one transaction in PostgreSQL.
        const effect = handler.commit ? await handler.commit(tx, result, current) : {};
        const patch = effect || {};
        const complete = [...current.workflow.completed, node.id];
        const selected=version===3&&node.id==='extract'?selectNodes({extract:result}):null;
        if(selected&&selected.nodes.length===1&&!patch.state)patch.state='done';
        const done = patch.state && ['done','blocked','approval_pending'].includes(patch.state);
        const next = await tx.update('runs', run.id, { ...patch,
          state: patch.state || node.id, ...(done?{finishedAt:new Date(now()).toISOString(),elapsedMs:Math.max(0,now()-Date.parse(current.createdAt))}:{}), steps: [...current.steps, { name: node.id, at: new Date(now()).toISOString(), ok: true, durationMs:Math.max(0,now()-startedAtMs), ...(handler.metadata ? handler.metadata(result) : {}) }],
          workflow: { ...current.workflow,...(selected?{plan:selected.plan,nodes:selected.nodes}:{}), outputs: { ...current.workflow.outputs, [node.id]: result }, completed: complete,
            claim: done ? null : token, leaseUntil: done ? null : now() + leaseMs } });
        await new AuditLog(tx)._append(event.userId, 'workflow.checkpoint', { runId: run.id, step: node.id, version });
        return next;
      });
    };
    if(version===2){
      if(!Array.isArray(run.workflow.completed)||new Set(run.workflow.completed).size!==run.workflow.completed.length||run.workflow.completed.length!==Object.keys(run.workflow.outputs).length||run.workflow.completed.some(id=>!Object.hasOwn(run.workflow.outputs,id)))throw Error('Invalid saved workflow completion set');
      const wrapped=Object.fromEntries(nodes.map(node=>[node.id,{
        validate:handlers[node.id]?.validate,
        run:async inputs=>{
          await store.mutate(async tx=>{const r=await owned(tx);await tx.update('runs',r.id,{workflow:{...r.workflow,leaseUntil:now()+leaseMs}});});
          const result=await withInferenceContext({userId:event.userId,eventId:event.id,runId:run.id,stage:node.id},()=>handlers[node.id].run(inputs));return result;
        }
      }]));
      const started=new Map();
      for(const node of nodes){const original=wrapped[node.id].run;wrapped[node.id].run=async inputs=>{started.set(node.id,now());return original(inputs);};}
      await runParallelStage({nodes,handlers:wrapped,saved:run.workflow.outputs,concurrency:2,stopped:()=>terminal(latest),checkpoint:async(id,result)=>{
        latest=await commitNode(nodes.find(n=>n.id===id),result,started.get(id));
      }});
      if(terminal(latest))return latest;
    }else{
    let visited=0;
    while(visited++<8){
      const currentRun=await store.get('runs',run.id);
      if(version===3){const selected=selectNodes(currentRun.workflow.outputs);nodes=selected?.nodes||[{id:'extract',needs:[]}];if(selected&&(!isDeepStrictEqual(currentRun.workflow.nodes,nodes)||!isDeepStrictEqual(currentRun.workflow.plan,selected.plan)))throw Error('Saved adaptive graph mismatch');}
      if(!Array.isArray(currentRun.workflow.completed)||new Set(currentRun.workflow.completed).size!==currentRun.workflow.completed.length||Object.keys(currentRun.workflow.outputs).length!==currentRun.workflow.completed.length)throw Error('Invalid saved workflow completion set');
      for(const id of currentRun.workflow.completed){const savedNode=nodes.find(n=>n.id===id);if(!savedNode||!handlers[id]?.validate(currentRun.workflow.outputs[id])||savedNode.needs.some(dep=>!currentRun.workflow.completed.includes(dep)))throw Error('Invalid saved workflow output');}
      const node=nodes.find(n=>!currentRun.workflow.completed.includes(n.id));
      if(!node)break;
      const r = await store.mutate(async tx => {
        const r = await owned(tx);
        return tx.update('runs', r.id, { workflow: { ...r.workflow, leaseUntil: now() + leaseMs } });
      });
      if (r.workflow.completed.includes(node.id)) {
        if (!handlers[node.id]?.validate(r.workflow.outputs[node.id])) throw new Error('Invalid saved workflow output');
        continue;
      }
      if (node.needs.some(id => !r.workflow.completed.includes(id))) throw new Error('Workflow dependency missing');
      const handler = handlers[node.id];
      if (!handler?.run || !handler.validate) throw new Error('Workflow handler missing');
      const startedAtMs=now();
      const result = await withInferenceContext({userId:event.userId,eventId:event.id,runId:run.id,stage:node.id},()=>handler.run(structuredClone(r.workflow.outputs)));
      if (!handler.validate(result) || Buffer.byteLength(JSON.stringify(result)) > 48000) throw new Error('Invalid workflow output');
      const updated=await commitNode(node,result,startedAtMs);
      if (terminal(updated)) return updated;

    }
    }
    throw new Error('Workflow missing terminal state');
  } catch (err) {
    if (err instanceof WorkflowFenced) throw err;
    await store.mutate(async tx => {
      const r = await tx.get('runs', run.id);
      if (r?.workflow?.claim === token) await tx.update('runs', r.id, { state: 'failed', error: 'Workflow processing failed',
        workflow: { ...r.workflow, claim: null, leaseUntil: null } });
    });
    throw err;
  }
}
export async function cancelWorkflows(store, userId) {
  return store.mutate(async tx => {
    for (const r of await tx.findBy('runs', { userId })) if (r.workflow && !terminal(r))
      await tx.update('runs', r.id, { state: 'cancelled', workflow: { ...r.workflow, claim: null, leaseUntil: null } });
  });
}
