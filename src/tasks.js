import {redactForInference} from './llm/provider.js';
// Tasks and briefing: read-only derivations over mail the workspace already
// synced. Nothing here re-reads an inbox, invents a date, or treats an
// extracted line as a confirmed commitment. Deadlines come from message
// text and stay labelled as unconfirmed until the user checks the source.

// Relevance gate. A task is a thing the sender asked the user to do, not
// any message excerpt. Signals are content-based, never a sender blocklist:
//
// - reply/schedule intent from the extractor, or a deadline found in text,
//   keeps the message (deadlines stay labelled unconfirmed).
// - Otherwise the message text must carry a direct ask (confirm, submit,
//   pay, review the attached, ...). Purely informational mail, newsletters
//   and FYI alerts with \"no action needed\" phrasing make no task.
// - Actionable alerts survive: a verify/confirm/reset request is a direct
//   ask and passes, even from an automated sender. A conditional security
//   notice (\"if this was you, no action needed\") does not.
const DIRECT_ASK = /\b(reply|respond|rsvp|let me know|get back to|confirm|submit|send (the|your|me|us)|sign (the|a|an|your|this|up)|complete|fill (in|out)|register|pay|payment|invoice|approve|verify|reset|unlock|book|schedule|upload|action required|please (see|find|check|review|confirm|complete|fill)|(can|could|would) you)\b/i;
const NO_ACTION_NEEDED = /no action (is )?(required|needed|necessary)|don['’]?t need to do anything|no further action|for your (information|records)|\bfyi\b/i;
// Bulk/automated mail signals: footer boilerplate or a machine sender
// address. Bulk senders are not blocked: their messages still become tasks
// for transactional asks (invoice due, verify your account) or a date found
// in text; generic \"reply with feedback\" newsletter intent does not.
const BULK_MAIL = /\bunsubscribe\b|\bnewsletter\b|view (this|it) in (your )?browser|mailing list|manage (your )?(subscription|email preferences)/i;
const AUTOMATED_SENDER = /(?:^|[._-])(no[-_]?reply|donotreply|mailer[-_]?daemon|postmaster|newsletter)(?:[._-]|@)/i;
const AUTOMATED_LOCAL = /^(updates|news|notifications?|marketing|promo|bulk|list)@/i;
const AUTOMATED_DOMAIN = /@(mail|email|e|news|promo|updates)\./i;
// Transactional asks survive bulk demotion: these are real requests even
// when they come from an automated address.
const TRANSACTIONAL_ASK = /\b(verify|confirm|reset|unlock|pay|payment|invoice)\b|action required/i;

function isActionableEvent(event, ex, request, summary) {
  const subject = typeof event.subject === 'string' ? event.subject : '';
  const text = [subject, request, summary].filter(Boolean).join(' ');
  if (!text.trim()) return false;
  const from = typeof event.from === 'string' ? event.from : '';
  const snippet = typeof event.snippet === 'string' ? event.snippet : '';
  const body = typeof event.bodyText === 'string' ? event.bodyText : '';
  const hasDeadline = Boolean(ex.deadline && Number.isFinite(Date.parse(ex.deadline)));
  // Strip no-action phrasing before looking for asks: \"no action required\"
  // must not count as the ask \"action required\". Global: it can repeat.
  const NO_ACTION_GLOBAL = new RegExp(NO_ACTION_NEEDED.source, 'gi');
  const askText = text.replace(NO_ACTION_GLOBAL, '');
  const transactional = TRANSACTIONAL_ASK.test(askText);
  const bulk = AUTOMATED_SENDER.test(from) || AUTOMATED_LOCAL.test(from) || AUTOMATED_DOMAIN.test(from)
    || BULK_MAIL.test(text) || BULK_MAIL.test(`${snippet} ${body}`);
  // \"No action required\" demotes even past the ask list: that phrase
  // itself contains \"action required\", so it must be checked first.
  if (NO_ACTION_NEEDED.test(text) && !transactional) return false;
  if (bulk && !transactional && !hasDeadline) return false;
  if (ex.requestedAction === 'reply' || ex.requestedAction === 'schedule') return true;
  if (hasDeadline) return true;
  return DIRECT_ASK.test(askText);
}

// A task exists for a processed message whose extraction establishes an
// actual action item (see the gate above). Quarantined (injection-suspected)
// messages never produce tasks: their text is untrusted by definition.
// A heuristic "request" is sometimes just the date fragment ("deadline to
// Wed, 09 Dec", "due: INR 649"). Those make poor titles, so fall back to the
// email subject, which the student recognises.
const DATE_FRAGMENT = /^(?:the\s+)?(?:deadline|due|by|on|before|until|date|amount)\b/i;
export function cleanSubject(subject) {
  let s = String(subject || '').trim();
  for (let i = 0; i < 5; i++) {
    const next = s.replace(/^(?:\[[^\]]{1,20}\]\s*|(?:re|fwd?|fw)\s*:\s*)/i, '').trim();
    if (next === s) break; s = next;
  }
  return s;
}
export function taskTitle(request, summary, subject) {
  const r = String(request || '').trim();
  if (r && !DATE_FRAGMENT.test(r) && r.split(/\s+/).length >= 2) return r;
  const subj = cleanSubject(subject);
  if (subj && subj !== '(no subject)') return subj;
  return r || String(summary || '').trim() || 'Review this message';
}

export function deriveTasks(events, taskStates, runs = [], now = new Date()) {
  const stateByTask = new Map((taskStates || []).map((s) => [s.taskId, s]));
  const extractorByEvent = new Map();
  for (const run of runs) {
    const step = (run.steps || []).find((s) => s.name === 'extract');
    if (step?.extractor) extractorByEvent.set(run.eventId, step.extractor);
  }
  const tasks = [];
  let quarantined = 0;
  for (const event of events) {
    const ex = event.extraction;
    if (!ex) continue;
    if (ex.injectionSuspected) { quarantined += 1; continue; }
    const request = typeof ex.request === 'string' ? ex.request.trim() : '';
    const summary = typeof ex.summary === 'string' ? ex.summary.trim() : '';
    if (!isActionableEvent(event, ex, request, summary)) continue;
    const id = `task-${event.id}`;
    const stateDoc = stateByTask.get(id);
    const deadline = ex.deadline && Number.isFinite(Date.parse(ex.deadline)) ? (/^\d{4}-\d{2}-\d{2}$/.test(ex.deadline) ? ex.deadline : new Date(ex.deadline).toISOString()) : null;
    tasks.push({
      id,
      eventId: event.id,
      userId: event.userId,
      title: redactForInference(taskTitle(request, summary, event.subject)).slice(0, 180),
      requestedAction: ex.requestedAction || 'review',
      deadline,
      // Honesty rule: a parsed deadline is a date found in message text,
      // not a confirmed commitment. Null stays null; no date is invented.
      deadlineUnconfirmed: Boolean(deadline),
      extractor: extractorByEvent.get(event.id) === 'groq' ? 'groq' : 'heuristic',
      status: ['done', 'dismissed'].includes(stateDoc?.state) ? stateDoc.state : 'open',
      stateUpdatedAt: stateDoc?.updatedAt || null,
      source: {
        subject: event.subject || '(no subject)',
        from: event.fromName || event.from || '',
        date: event.date || event.receivedAt || null,
        demo: Boolean(event.demo)
      },
      createdAt: event.receivedAt || event.date || null
    });
  }
  const open = tasks.filter((t) => t.status === 'open')
    .sort((a, b) => (a.deadline ? a.deadline : '9999') < (b.deadline ? b.deadline : '9999') ? -1 : 1);
  const closed = tasks.filter((t) => t.status !== 'open')
    .sort((a, b) => String(b.stateUpdatedAt || '').localeCompare(String(a.stateUpdatedAt || '')));
  return { tasks: [...open, ...closed], openCount: open.length, quarantined };
}

// Today's busy ranges in the configured timezone, plus free windows inside
// working hours. Pure date math; the caller supplies ranges or a failure.
export function briefAvailability(busy, { now = new Date(), tzOffsetMin = 330, workStart = 9, workEnd = 21 } = {}) {
  const localNow = new Date(now.getTime() + tzOffsetMin * 60000);
  const dayStartUtc = Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate()) - tzOffsetMin * 60000;
  const dayEndUtc = dayStartUtc + 86400000;
  const todayBusy = mergeRanges(busy)
    .map((r) => ({ start: Math.max(Date.parse(r.start), dayStartUtc), end: Math.min(Date.parse(r.end), dayEndUtc) }))
    .filter((r) => r.end > dayStartUtc && r.start < dayEndUtc && r.end > r.start)
    .sort((a, b) => a.start - b.start)
    .map((r) => ({ start: new Date(r.start).toISOString(), end: new Date(r.end).toISOString() }));
  const workStartMs = dayStartUtc + workStart * 3600000;
  const workEndMs = Math.min(dayStartUtc + workEnd * 3600000, dayEndUtc);
  const free = [];
  let cursor = Math.max(now.getTime(), workStartMs);
  for (const b of todayBusy) {
    const bs = Math.min(Date.parse(b.start),workEndMs); const be = Math.min(Date.parse(b.end),workEndMs);
    if (bs - cursor >= 30 * 60000) free.push({ start: new Date(cursor).toISOString(), end: new Date(bs).toISOString() });
    cursor = Math.max(cursor, be);
    if (free.length >= 3) break;
  }
  if (free.length < 3 && workEndMs - cursor >= 30 * 60000) free.push({ start: new Date(cursor).toISOString(), end: new Date(workEndMs).toISOString() });
  return { todayBusy, freeToday: free.slice(0, 3) };
}

function mergeRanges(ranges) {
  const sorted=(Array.isArray(ranges)?ranges:[])
    .filter(r=>r&&Number.isFinite(Date.parse(r.start))&&Number.isFinite(Date.parse(r.end))&&Date.parse(r.end)>Date.parse(r.start))
    .map(r=>({start:Date.parse(r.start),end:Date.parse(r.end)})).sort((a,b)=>a.start-b.start);
  const merged=[];
  for(const r of sorted){const prev=merged.at(-1);if(prev&&r.start<=prev.end)prev.end=Math.max(prev.end,r.end);else merged.push({...r});}
  return merged.map(r=>({start:new Date(r.start).toISOString(),end:new Date(r.end).toISOString()}));
}

// Compose the briefing payload from already-loaded workspace data.
export function buildBrief({ tasksResult, pendingApprovals, availability, lastJob, now = new Date() }) {
  const horizon = now.getTime() + 48 * 3600000;
  const open = tasksResult.tasks.filter((t) => t.status === 'open');
  const localDay = new Date(now.getTime()+330*60000).toISOString().slice(0,10);
  const overdue = open.filter((t) => t.deadline && (/^\d{4}-\d{2}-\d{2}$/.test(t.deadline) ? t.deadline < localDay : Date.parse(t.deadline) < now.getTime()));
  const dueSoon = open.filter((t) => t.deadline && !overdue.includes(t) && Date.parse(t.deadline) <= horizon);
  return {
    generatedAt: now.toISOString(),
    note: 'Generated when you opened this page. It is not a scheduled morning delivery, and dates found in message text are unconfirmed until you check the source.',
    pendingApprovals: { count: pendingApprovals.length, top: pendingApprovals.slice(0, 3) },
    deadlines: { overdue, dueSoon, openCount: open.length, datedOpenCount: open.filter((t) => t.deadline).length, quarantinedCount: tasksResult.quarantined },
    availability,
    background: lastJob ? { kind: lastJob.kind, status: lastJob.status, finishedAt: lastJob.finishedAt || null, error: lastJob.error || null } : null
  };
}
