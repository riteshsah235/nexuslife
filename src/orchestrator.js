// Orchestrator: runs the vertical-slice DAG for one event.
//   extract (quarantined reader)
//   -> calendar check (Chronos)
//   -> draft (Drafter)
//   -> verify (Verifier, re-queries the source of truth)
//   -> policy (Policy Guard)
//   -> approval card or auto execution with undo window
// Every step is recorded on the run document so a restart can resume.

import { randomId } from './config.js';
import { extractStructured } from './reader.js';
import { draftReply } from './drafter.js';
import { verifyDraft } from './verify.js';
import { decide } from './policy.js';
import { detectConflicts, findFreeSlots, mergeBusy } from './chronos.js';

export async function getBusyRanges(services, event) {
  if (services.getBusy) return services.getBusy(event);
  return [];
}

export async function runEvent({ store, audit, config, services, event }) {
  const [run, created] = store.insertOnce('runs', { eventId: event.id, userId: event.userId }, {
    id: randomId('run-'),
    eventId: event.id,
    userId: event.userId,
    state: 'extract',
    steps: [],
    createdAt: new Date().toISOString(),
    costTokens: 0,
  });
  if (!created && ['approval_pending', 'done', 'failed', 'blocked'].includes(run.state)) return run;

  const step = (name, data) => {
    run.steps.push({ name, at: new Date().toISOString(), ...data });
    store.update('runs', run.id, { steps: run.steps, state: name });
    audit.append(event.userId, `run.${name}`, { runId: run.id, eventId: event.id, ok: data.ok });
  };

  try {
    // 1. Quarantined read of untrusted content.
    const { extraction, extractor } = await extractStructured(config, event.bodyText || event.snippet || '');
    step('extract', { ok: true, extractor, injectionSuspected: extraction.injectionSuspected });
    store.update('events', event.id, { extraction });

    // 2. Calendar: conflicts for sender-proposed times + alternative slots.
    const now = new Date();
    const windowEnd = new Date(now.getTime() + 7 * 86400000);
    const busy = mergeBusy(await getBusyRanges(services, event));
    const conflicts = detectConflicts(extraction.proposedTimes, busy);
    const wantsSchedule = extraction.requestedAction === 'schedule' || extraction.proposedTimes.length > 0;
    const freeSlots = wantsSchedule
      ? findFreeSlots({
          busy,
          durationMin: 30,
          windowStart: now.toISOString(),
          windowEnd: windowEnd.toISOString(),
          tzOffsetMin: config.tzOffsetMinutes,
          count: 3,
        })
      : [];
    step('calendar', { ok: true, busyCount: busy.length, conflicts: conflicts.length, slotsFound: freeSlots.length });

    // 3. Draft the reply (only when a reply is warranted).
    if (!['reply', 'schedule', 'other'].includes(extraction.requestedAction)) {
      step('done', { ok: true, note: 'no reply needed' });
      store.update('runs', run.id, { state: 'done' });
      return store.get('runs', run.id);
    }
    const threadParticipants = [event.from, ...(event.participants || [])].filter(Boolean);
    const draft = await draftReply(config, {
      extraction,
      conflicts,
      freeSlots,
      senderEmail: event.from,
      senderName: event.fromName,
      subject: event.subject,
      tzOffsetMin: config.tzOffsetMinutes,
    });
    step('draft', { ok: true, generator: draft.generator });

    // 4. Verify against live data.
    const freshBusy = mergeBusy(await getBusyRanges(services, event));
    const isDemo = config.mode() === 'demo';
    const verification = verifyDraft({
      draft, extraction, busy: freshBusy, threadParticipants, freeSlots,
      busyLabel: isDemo ? 'sample busy data' : 'your live calendar',
    });
    step('verify', { ok: verification.ok, checks: verification.checks });

    // 5. Policy.
    const delegations = store.findOne('delegations', (d) => d.userId === event.userId)?.levels || {};
    const actionType = 'draft.create';
    const decision = decide({
      actionType,
      delegations,
      sendEnabled: config.sendEnabled,
      demo: isDemo,
      payload: { to: draft.to },
      allowedRecipients: threadParticipants,
    });
    step('policy', { ok: decision.verdict !== 'blocked', verdict: decision.verdict, reasons: decision.reasons });

    if (decision.verdict === 'blocked') {
      store.update('runs', run.id, { state: 'blocked', policy: decision });
      audit.append(event.userId, 'action.blocked', { runId: run.id, reasons: decision.reasons });
      return store.get('runs', run.id);
    }

    // 6. Approval card.
    const [card] = store.insertOnce('approvals', { runId: run.id }, {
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
        injectionSuspected: extraction.injectionSuspected,
      },
      verification,
      policy: decision,
      conflicts,
      freeSlots,
      sourceEvent: {
        id: event.id, from: event.from, subject: event.subject,
        date: event.date, snippet: (event.snippet || '').slice(0, 300),
        demo: Boolean(event.demo),
      },
      createdAt: new Date().toISOString(),
    });

    if (decision.verdict === 'auto') {
      await executeApproval({ store, audit, config, services, cardId: card.id, approvedBy: 'auto-L3' });
    } else {
      store.update('runs', run.id, { state: 'approval_pending', approvalId: card.id });
    }
    return store.get('runs', run.id);
  } catch (err) {
    store.update('runs', run.id, { state: 'failed', error: String(err.message || err) });
    audit.append(event.userId, 'run.failed', { runId: run.id, error: String(err.message || err).slice(0, 200) });
    return store.get('runs', run.id);
  }
}

// Approve (or auto-execute) a card: creates a Gmail draft in live mode, or
// records the exact payload in demo mode. Idempotent by approval id.
export async function executeApproval({ store, audit, config, services, cardId, approvedBy, editedDraft }) {
  const card = store.get('approvals', cardId);
  if (!card) throw new Error('approval not found');
  if (approvedBy !== card.userId && approvedBy !== 'auto-L3') throw new Error('approval owner mismatch');
  if (card.status === 'rejected') throw new Error('approval was rejected');
  if (config.mode() === 'live' && !store.findOne('connections', c => c.userId === card.userId && c.status === 'active')) throw new Error('Live approval requires an active Google connection');
  if (card.status === 'executed') return card;

  const draft = editedDraft || card.draft;
  const [action, created] = store.insertOnce('actions', { idempotencyKey: `approve:${card.id}` }, {
    id: randomId('act-'),
    approvalId: card.id,
    runId: card.runId,
    userId: card.userId,
    tool: card.actionType,
    payload: draft,
    idempotencyKey: `approve:${card.id}`,
    status: 'queued',
    approvedBy,
    createdAt: new Date().toISOString(),
  });
  if (!created && action.status !== 'queued') return card;

  if (card.actionType === 'draft.create') {
    if (config.mode() === 'live') {
      if (!services.createDraft) throw new Error('Live draft service unavailable');
      const result = await services.createDraft(card.userId, draft, store.get('events', store.get('runs', card.runId)?.eventId));
      store.update('actions', action.id, { status: 'done', result: { draftId: result?.id || null } });
      audit.append(card.userId, 'gmail.draft.created', { approvalId: card.id, draftId: result?.id || null });
    } else {
      store.update('actions', action.id, {
        status: 'done',
        result: { demo: true, note: 'demo mode: draft payload recorded, nothing sent to Google' },
      });
      audit.append(card.userId, 'demo.draft.recorded', { approvalId: card.id, to: draft.to });
    }
  }

  const updated = store.update('approvals', card.id, {
    status: 'executed',
    executedAt: new Date().toISOString(),
    approvedBy,
    draft,
  });
  store.update('runs', card.runId, { state: 'done' });
  return updated;
}

// Resume interrupted runs after a restart.
export async function resumeRuns({ store, audit, config, services }) {
  const stuck = store.find('runs', (r) => !['done', 'failed', 'blocked', 'approval_pending'].includes(r.state));
  for (const run of stuck) {
    const event = store.get('events', run.eventId);
    if (!event) { store.update('runs', run.id, { state: 'failed', error: 'event missing on resume' }); continue; }
    store.remove('runs', (r) => r.id === run.id);
    audit.append(run.userId, 'run.resumed', { runId: run.id });
    await runEvent({ store, audit, config, services, event });
  }
  return stuck.length;
}
