import{assessReplyQuality}from'./replyQuality.js';
import{messageChecklist}from'./messageChecklist.js';
// Orchestrator: runs the vertical-slice DAG for one event.
//   extract (quarantined reader)
//   -> calendar check (Chronos)
//   -> draft (Drafter)
//   -> verify (Verifier, re-queries the source of truth)
//   -> policy (Policy Guard)
//   -> approval card or auto execution with undo window
// Every step is recorded on the run document so a restart can resume.

import { runReadOnlyGraph } from './workflowPipeline.js';
import { randomId } from './config.js';
import { AuditLog } from './audit.js';
import { extractStructured } from './reader.js';
import { draftReply } from './drafter.js';
import { verifyDraft } from './verify.js';
import { decide } from './policy.js';
import { detectConflicts, findFreeSlots, mergeBusy } from './chronos.js';

const SCHEDULING_WORDS = /\b(?:meet(?:ing)?|call|slot|available|availability|schedul\w*|viva|interview|appointment|works? for you|free at|catch up|sync)\b/i;

export async function getBusyRanges(services, event) {
  if (services.getBusy) return services.getBusy(event);
  return [];
}

export async function runEvent({ store, audit, config, services, event, jobContext }) {
  const existing = (await store.findBy('runs', {eventId:event.id,userId:event.userId}))[0];
  if (existing?.workflow || (config.enableWorkflowGraph && !existing)) {
    if (!config.enableWorkflowGraph) throw new Error('Workflow graph is paused by feature flag');
    const version=existing?.workflow?.version || (config.enableAdaptiveWorkflow?3:config.enableParallelWorkflow?2:1);
    if(version===3&&!config.enableAdaptiveWorkflow)throw Error('Workflow v3 is paused by feature flag');
    if(version===2&&!config.enableParallelWorkflow)throw Error('Workflow v2 is paused by feature flag');
    return runReadOnlyGraph({store,config,services,event,jobContext,version});
  }
  const [run, created] = await store.insertOnce('runs', { eventId: event.id, userId: event.userId }, {
    id: randomId('run-'),
    eventId: event.id,
    userId: event.userId,
    state: 'extract',
    steps: [],
    createdAt: new Date().toISOString(),
    costTokens: 0
  });
  if (!created) return run; // another request owns this run, including in-flight work

  const step = async (name, data) => {
    run.steps.push({ name, at: new Date().toISOString(), ...data });
    await store.update('runs', run.id, { steps: run.steps, state: name });
    await audit.append(event.userId, `run.${name}`, { runId: run.id, eventId: event.id, ok: data.ok });
  };

  try {
    // 1. Quarantined read of untrusted content.
    const { extraction, extractor } = await extractStructured(config, event.bodyText || event.snippet || '');
    await step('extract', { ok: true, extractor, injectionSuspected: extraction.injectionSuspected });
    await store.update('events', event.id, { extraction });

    if (extraction.injectionSuspected) {
      await store.update('runs', run.id, { state: 'blocked' });
      await audit.append(event.userId, 'run.quarantined', { runId: run.id, eventId: event.id });
      return await store.get('runs', run.id);
    }

    // 2. Calendar: conflicts for sender-proposed times + alternative slots.
    const isDemo = config.mode() === 'demo';
    const cal = services.calendarStatus ? await services.calendarStatus(event) : { available: isDemo || config.enableCalendar !== false, label: isDemo ? 'sample busy data' : 'your live calendar', complete: true };
    const calendarAvailable = Boolean(cal.available);
    const calendarLabel = cal.label || (isDemo ? 'sample busy data' : 'your live calendar');
    const now = new Date();
    const windowEnd = new Date(now.getTime() + 7 * 86400000);
    const busy = calendarAvailable ? mergeBusy(await getBusyRanges(services, event)) : [];
    const conflicts = detectConflicts(extraction.proposedTimes, busy);
    // A time in a bill or newsletter ("renews on Sat 12 Dec 09:00") is not a
    // meeting request, so proposed times only count with scheduling words.
    const wantsSchedule = extraction.requestedAction === 'schedule' || (extraction.proposedTimes.length > 0 && SCHEDULING_WORDS.test(`${event.subject || ''} ${event.bodyText || event.snippet || ''}`));
    const freeSlots = wantsSchedule && calendarAvailable ?
    findFreeSlots({
      busy,
      durationMin: 30,
      windowStart: now.toISOString(),
      windowEnd: windowEnd.toISOString(),
      tzOffsetMin: config.tzOffsetMinutes,
      count: 3
    }) :
    [];
    await step('calendar', { ok: calendarAvailable, available: calendarAvailable, source: cal.source || (isDemo ? 'sample' : 'live'), complete: cal.complete !== false, busyCount: busy.length, conflicts: conflicts.length, slotsFound: freeSlots.length });

    // 3. Draft the reply (only when a reply is warranted).
    if (!['reply', 'schedule', 'other'].includes(extraction.requestedAction)) {
      await step('done', { ok: true, note: 'no reply needed' });
      await store.update('runs', run.id, { state: 'done' });
      return await store.get('runs', run.id);
    }
    const threadParticipants = [event.from, ...(event.participants || [])].filter(Boolean);
    const draft = await draftReply(config, {
      extraction,
      conflicts,
      freeSlots,
      calendarDerived: calendarAvailable && !isDemo,
      senderEmail: event.from,
      senderName: event.fromName,
      subject: event.subject,
      userName: (await store.get('users', event.userId))?.name || '',
      tzOffsetMin: config.tzOffsetMinutes
    });
    await step('draft', { ok: true, generator: draft.generator });

    // 4. Verify against live data.
    const freshBusy = calendarAvailable ? mergeBusy(await getBusyRanges(services, event)) : [];
    const verification = verifyDraft({
      draft, extraction, busy: freshBusy, threadParticipants, freeSlots,
      calendarAvailable, calendarComplete: cal.complete !== false, calendarNote: cal.note, busyLabel: calendarLabel
    });
    await step('verify', { ok: verification.ok, checks: verification.checks });

    // 5. Policy.
    const delegations = (await store.findOne('delegations', (d) => d.userId === event.userId))?.levels || {};
    const actionType = 'draft.create';
    const decision = decide({
      actionType,
      delegations,
      sendEnabled: config.sendEnabled,
      demo: isDemo,
      payload: { to: draft.to },
      allowedRecipients: threadParticipants
    });
    if (!isDemo && config.enableDrafts === false && decision.verdict === 'auto') { decision.verdict = 'approval'; decision.reasons = ['Read-only trial: text stays in this app; Gmail draft writing is not connected']; }
    await step('policy', { ok: decision.verdict !== 'blocked', verdict: decision.verdict, reasons: decision.reasons });

    if (decision.verdict === 'blocked') {
      await store.update('runs', run.id, { state: 'blocked', policy: decision });
      await audit.append(event.userId, 'action.blocked', { runId: run.id, reasons: decision.reasons });
      return await store.get('runs', run.id);
    }

    // 6. Approval card.
    const [card] = await store.insertOnce('approvals', { runId: run.id }, {
      id: randomId('appr-'),
      runId: run.id,
      userId: event.userId,
      status: decision.verdict === 'auto' ? 'approved_auto' : 'pending',
      actionType,
      draft,
      extractionSummary: {
        summary: extraction.summary,
        deadline: extraction.deadline,
        requestedAction: extraction.requestedAction,
        injectionSuspected: extraction.injectionSuspected
      },
      replyQuality:assessReplyQuality({draft,extraction,sourceChecklist:messageChecklist(event)}),
      verification,
      policy: decision,
      conflicts,
      freeSlots,
      sourceEvent: {
        id: event.id, from: event.from, subject: event.subject,
        date: event.date, snippet: (event.snippet || '').slice(0, 300),
        demo: Boolean(event.demo)
      },
      createdAt: new Date().toISOString()
    });

    if (decision.verdict === 'auto' && !(config.mode() === 'live' && !config.enableDrafts)) {
      await executeApproval({ store, audit, config, services, cardId: card.id, approvedBy: 'auto-L3' });
    } else {
      await store.update('runs', run.id, { state: 'approval_pending', approvalId: card.id });
    }
    return await store.get('runs', run.id);
  } catch (err) {
    await store.update('runs', run.id, { state: 'failed', error: String(err.message || err) });
    await audit.append(event.userId, 'run.failed', { runId: run.id, error: String(err.message || err).slice(0, 200) });
    return await store.get('runs', run.id);
  }
}

// Approve (or auto-execute) a card: creates a Gmail draft in live mode, or
// records the exact payload in demo mode. Idempotent by approval id.
export async function executeApproval({ store, audit, config, services, cardId, approvedBy, editedDraft }) {
  // Persist the claim before contacting Google. A repeated or interrupted call
  // must never issue a second external draft write without reconciliation.
  if (config.mode() === 'live' && config.enableDrafts === false) throw new Error('Gmail draft writing is not connected for this read-only trial');
  const claim = await store.mutate(async tx => {
    const card = await tx.get('approvals', cardId);
    if (!card) throw new Error('approval not found');
    if (approvedBy !== card.userId && approvedBy !== 'auto-L3') throw new Error('approval owner mismatch');
    if (card.status === 'rejected') throw new Error('approval was rejected');
    if (config.mode() === 'live' && !(await tx.findOne('connections', c => c.userId === card.userId && c.status === 'active'))) throw new Error('Live approval requires an active Google connection');
    if (card.status === 'executed') return { card, claimed: false };
    const previous = await tx.findOne('actions', a => a.idempotencyKey === `approve:${card.id}`);
    if (previous || !['pending', 'approved_auto'].includes(card.status)) throw new Error('Action already claimed. Check Gmail before retrying; automatic retry is disabled.');
    if (card.actionType !== 'draft.create') throw new Error('Unsupported action');
    const draft = editedDraft || card.draft;
    const action = await tx.insert('actions', {
      id: randomId('act-'), approvalId: card.id, runId: card.runId,
      userId: card.userId, tool: card.actionType, payload: draft,
      idempotencyKey: `approve:${card.id}`, status: 'executing', approvedBy,
      createdAt: new Date().toISOString()
    });
    await tx.update('approvals', card.id, { status: 'executing' });
    await new AuditLog(tx)._append(card.userId, 'action.claimed', { approvalId: card.id, actionId: action.id });
    return { card, action, draft, claimed: true };
  });
  if (!claim.claimed) return claim.card;
  const { card, action, draft } = claim;
  try {
    let result;
    if (config.mode() === 'live') {
      if (!services.createDraft) throw new Error('Live draft service unavailable');
      const event = await store.get('events', (await store.get('runs', card.runId))?.eventId);
      const external = await services.createDraft(card.userId, draft, event);
      if (!external?.id) throw new Error('Google did not confirm a draft identifier');
      result = { draftId: external.id };
    } else {
      result = { demo: true, note: 'demo mode: draft payload recorded, nothing sent to Google' };
    }
    return await store.mutate(async tx => {
      await tx.update('actions', action.id, { status: 'done', result });
      const updated = await tx.update('approvals', card.id, { status: 'executed', executedAt: new Date().toISOString(), approvedBy, draft });
      await tx.update('runs', card.runId, { state: 'done' });
      await new AuditLog(tx)._append(card.userId, result.demo ? 'demo.draft.recorded' : 'gmail.draft.created', { approvalId: card.id, draftId: result.draftId || null });
      return updated;
    });
  } catch (err) {
    // Even a timeout may mean Google accepted the write. Retain the payload
    // and claim, surface uncertainty, and never retry this action automatically.
    await store.mutate(async tx => {
      await tx.update('actions', action.id, { status: 'uncertain', error: String(err.message || err).slice(0, 200) });
      await tx.update('approvals', card.id, { status: 'uncertain' });
      await new AuditLog(tx)._append(card.userId, 'action.uncertain', { actionId: action.id, approvalId: card.id });
    });
    throw new Error('Draft result is uncertain. Check Gmail before any retry. Automatic retry is disabled.');
  }
}

export async function recoverInterruptedActions({ store }) {
  return store.mutate(async tx => {
    const interrupted = await tx.find('actions', a => ['executing', 'queued'].includes(a.status));
    for (const action of interrupted) {
      await tx.update('actions', action.id, { status: 'uncertain', error: 'Process restarted before external result was confirmed' });
      await tx.update('approvals', action.approvalId, { status: 'uncertain' });
      await new AuditLog(tx)._append(action.userId, 'action.recovery_required', { actionId: action.id, approvalId: action.approvalId });
    }
    return interrupted.length;
  });
}

// Resume interrupted runs after a restart.
export async function resumeRuns({ store, audit, config, services }) {
  const stuck = await store.find('runs', (r) => !['done', 'failed', 'blocked', 'approval_pending'].includes(r.state));
  for (const run of stuck) {
    const event = await store.get('events', run.eventId);
    if (!event) {await store.update('runs', run.id, { state: 'failed', error: 'event missing on resume' });continue;}
    if (run.workflow) {
      if (config.enableWorkflowGraph) await runEvent({store,audit,config,services,event});
      continue;
    }
    await store.remove('runs', (r) => r.id === run.id);
    await audit.append(run.userId, 'run.resumed', { runId: run.id });
    await runEvent({ store, audit, config, services, event });
  }
  return stuck.length;
}
