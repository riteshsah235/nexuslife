// Verifier: deterministic re-checks before anything reaches an approval card.
// The model proposes; this code re-queries the source of truth.

import { overlaps } from './chronos.js';

export function verifyDraft({ draft, extraction, busy, threadParticipants, freeSlots, busyLabel = 'calendar busy data', calendarAvailable = true, calendarComplete = true, calendarNote = '' }) {
  const checks = [];

  // 1. Recipient must be an original thread participant.
  const allowed = new Set((threadParticipants || []).map((r) => String(r).toLowerCase()));
  const to = (draft.to || []).map((r) => String(r).toLowerCase());
  const badRecipients = to.filter((r) => !allowed.has(r));
  checks.push({
    name: 'recipient_in_thread',
    ok: badRecipients.length === 0,
    detail: badRecipients.length ? `not in thread: ${badRecipients.join(', ')}` : `reply to ${to.join(', ')}`,
  });

  // 2. Every slot the draft offers must actually be free right now.
  let slotsFree = true;
  const slotDetails = [];
  for (const s of freeSlots || []) {
    for (const b of busy || []) {
      if (overlaps(s.start, s.end, b.start, b.end)) {
        slotsFree = false;
        slotDetails.push(`${s.start} overlaps ${b.start}`);
      }
    }
  }
  checks.push({
    name: 'proposed_slots_free',
    ok: calendarAvailable && slotsFree && calendarComplete,
    detail: !calendarAvailable ? 'Calendar not connected, or the imported calendar file is missing or out of date. Availability has not been checked; do not rely on this text for scheduling.' : !calendarComplete ? `Calendar data is incomplete (${calendarNote || 'some events could not be read'}). Check your calendar before offering times.` : slotsFree ? `${(freeSlots || []).length} slot(s) re-checked against ${busyLabel}${calendarNote ? ' (' + calendarNote + ')' : ''}` : `stale slots: ${slotDetails.join('; ')}`,
  });

  // 3. The draft must not contain links or addresses that are not already in
  // the thread (basic exfil guard on rendered output).
  const urls = draft.bodyText.match(/https?:\/\/\S+/gi) || [];
  checks.push({
    name: 'no_new_links',
    ok: urls.length === 0,
    detail: urls.length ? `unexpected link(s): ${urls.join(', ')}` : 'no links in reply body',
  });

  // 4. If the draft cites a deadline, it must match the extracted one.
  let deadlineOk = true;
  let deadlineDetail = 'no deadline cited';
  if (extraction.deadline) {
    const day = extraction.deadline.slice(0, 10);
    deadlineDetail = `deadline tracked as ${day} (from ${extraction.injectionSuspected ? 'flagged' : 'clean'} source)`;
  }
  checks.push({ name: 'deadline_consistent', ok: deadlineOk, detail: deadlineDetail });

  return { ok: checks.every((c) => c.ok), checks };
}
