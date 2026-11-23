import{AuditLog}from'./audit.js';
// Read-only processing, per-workspace switches, and bounded catch-up scheduling.
import {createInferenceMeter} from './inferenceMeter.js';
import { reserveInferenceAttempt } from './inferenceBudget.js';
import { WorkQueue } from './workQueue.js';
import { runEvent } from './orchestrator.js';
import { cancelWorkflows } from './workflow.js';
import { inferenceReady } from './llm/provider.js';

export function createProcessing({ store, audit, config, services, syncGmail, now = () => Date.now(), runScope = work => work(), beforeTick = async()=>true }) {
  const settings = async userId => (await store.findBy('processing', { userId }))[0] || { userId, autoSync: false, aiEnabled: false,attachmentsEnabled:false,lowPriorityBatchEnabled:false };
  const queue = new WorkQueue({ store, now, canRun:async(job,tx)=>{
    if(job.kind!=='event')return true;
    const run=(await tx.findBy('runs',{userId:job.userId,eventId:job.payload?.eventId}))[0];
    if(!run?.workflow||['done','blocked','approval_pending','cancelled'].includes(run.state))return true;
    return Boolean(config.enableWorkflowGraph&&(run.workflow.version!==2||config.enableParallelWorkflow)&&(run.workflow.version!==3||config.enableAdaptiveWorkflow));
  }, handlers: {
    sync: async job => {
      const connection = (await store.findBy('connections', { userId: job.userId, status: 'active' }))[0];
      if (!connection) return { skipped: 'Gmail disconnected' };
      // This handler only reads Gmail and queues local event processing.
      const result = await syncGmail(job.userId,{id:job.id,claimId:job.claimId});
      await store.upsertBy('processing', { userId: job.userId }, { ...(await settings(job.userId)), id: 'processing-' + job.userId, lastSyncAt: new Date(now()).toISOString() });
      return result;
    },
    event: async job => {
      const event = await store.get('events', job.payload.eventId);
      if (!event || event.userId !== job.userId) throw new Error('Event unavailable');
      if (!event.demo && !(await store.findBy('connections', { userId: job.userId, status: 'active' })).length) return { skipped: 'Gmail disconnected' };
      const oldRun = (await store.findBy('runs', { eventId: event.id, userId: job.userId }))[0];
      if (oldRun && ['done','blocked','approval_pending','cancelled'].includes(oldRun.state)) return { runId: oldRun.id, state: oldRun.state };
      if (oldRun && !oldRun.workflow) {
        // Expired read-only processing may restart, never external actions.
        const cards = await store.findBy('approvals', { runId: oldRun.id });
        if (cards.length) return { runId: oldRun.id, state: 'review_exists' };
        if ((await store.findBy('actions', { runId: oldRun.id })).length) throw new Error('Action reconciliation required');
        await store.remove('runs', r => r.id === oldRun.id && r.userId === job.userId);
      }
      const prefs = await settings(job.userId);
      const day = new Date(now()).toISOString().slice(0,10);
      let aiAllowed = false;
      if (prefs.aiEnabled && inferenceReady(config)) {
        // Reserve quota before network I/O. Shared DB makes it durable across restarts.
        aiAllowed = await reserveInferenceAttempt(store,job.userId,day);
      }
      // Never pass the original mutable global config to a tenant's pipeline.
      const scoped = { ...config, llmProvider: aiAllowed ? config.llmProvider : 'heuristic',
        inferenceApproved: aiAllowed, reserveInferenceCall:createInferenceMeter(store,job.userId,now), enableWorkflowGraph: oldRun && !oldRun.workflow ? false : config.enableWorkflowGraph, enableDrafts: false, sendEnabled: false };
      const run = await runEvent({ store, audit, config: scoped, services: { getBusy: services.getBusy, calendarStatus: services.calendarStatus }, event, jobContext: {id:job.id,claimId:job.claimId} });
      if (run.state === 'failed') throw new Error('Processing failed');
      await store.update('events', event.id, { status: 'processed', processedAt: new Date(now()).toISOString() });
      return { runId: run.id, state: run.state };
    }
  }});
  let timer, active = false;
  async function schedule() {
    if (config.mode() !== 'live') return;
    for (const p of await store.all('processing')) {
      if (!p.autoSync) continue;
      const due = !p.lastSyncAt || now() - Date.parse(p.lastSyncAt) >= 3600000;
      if (due && (await store.findBy('connections', { userId: p.userId, status: 'active' })).length) {
        await queue.enqueue(p.userId, 'sync', 'hourly-' + Math.floor(now() / 3600000));
      }
    }
  }
  async function tick() {
    if (active) return;
    active = true;
    try { await runScope(async()=>{if(!await beforeTick())return;await schedule(); await queue.tick({ limit: 1 });}); }
    catch { /* Durable jobs remain available after a database interruption. */ }
    finally { active = false; }
  }
  return { queue, settings, tick,
    async cancel(userId) { await queue.cancel(userId); await cancelWorkflows(store,userId); },
    async save(userId, patch) {
      if(patch.lowPriorityBatchEnabled!==undefined&&typeof patch.lowPriorityBatchEnabled!=='boolean')throw Error('Invalid batch switch');
      if (patch.aiEnabled && !inferenceReady(config)) throw new Error('Private inference is not configured');
      return store.mutate(async tx=>{
        const old=(await tx.findBy('processing',{userId}))[0]||{userId,autoSync:false,aiEnabled:false,attachmentsEnabled:false,lowPriorityBatchEnabled:false};
        if(patch.lowPriorityBatchEnabled===false&&old.lowPriorityBatchEnabled){
          // Preference and release share one transaction. Retry backoff is kept.
          for(const job of await tx.findBy('jobs',{userId}))if(job.status==='queued'&&job.attempts===0&&job.batch?.kind==='low-priority-noon')await tx.update('jobs',job.id,{availableAt:new Date(now()).toISOString(),batch:null});
        }
        const value={...old,...patch,id:'processing-'+userId,userId,updatedAt:new Date(now()).toISOString()};
        await tx.upsertBy('processing',{userId},value);
        await new AuditLog(tx)._append(userId,'processing.settings.updated',{autoSync:value.autoSync,aiEnabled:value.aiEnabled,attachmentsEnabled:!!value.attachmentsEnabled,lowPriorityBatchEnabled:!!value.lowPriorityBatchEnabled});
        return value;
      });
    },
    kick() { setImmediate(() => tick()); },
    start() { if (!timer) { timer = setInterval(tick, 60000); timer.unref(); this.kick(); } },
    stop() { if (timer) clearInterval(timer); timer = null; }
  };
}
