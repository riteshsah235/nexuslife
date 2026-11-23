// Verifier: deterministic re-checks before anything reaches an approval card.
// The model proposes; this code re-queries the source of truth.

import { overlaps } from './chronos.js';

export function verifyDraft({ draft, extraction, busy, threadParticipants, freeSlots, busyLabel = 'calendar busy data', calendarAvailable = true, calendarComplete = true, calendarNote = '',calendarRequired=true }) {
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
    ok: !calendarRequired || (calendarAvailable && slotsFree && calendarComplete),skipped:!calendarRequired,status:!calendarRequired?'not-applicable':calendarAvailable&&slotsFree&&calendarComplete?'passed':'failed',
    detail: !calendarRequired?'No scheduling evidence classified and no time suggestions generated. Calendar was not read. Verify the source yourself.':!calendarAvailable ? 'Calendar not connected, or the imported calendar file is missing or out of date. Availability has not been checked; do not rely on this text for scheduling.' : !calendarComplete ? `Calendar data is incomplete (${calendarNote || 'some events could not be read'}). Check your calendar before offering times.` : slotsFree ? `${(freeSlots || []).length} slot(s) re-checked against ${busyLabel}${calendarNote ? ' (' + calendarNote + ')' : ''}` : `stale slots: ${slotDetails.join('; ')}`,
  });

  // 3. The draft must not contain links or addresses that are not already in
  // the thread (basic exfil guard on rendered output).
  const urls = draft.bodyText.match(/https?:\/\/\S+/gi) || [];
  checks.push({
    name: 'no_new_links',
    ok: urls.length === 0,
    detail: urls.length ? `unexpected link(s): ${urls.join(', ')}` : 'no links in reply body',
  });

  // 4. Explicit ISO dates after deadline cues must match the source date.
  // Do not pretend this verifies every natural-language date or timezone.
  const cited=[...draft.bodyText.matchAll(/\b(?:deadline|due(?: date)?)\s*(?:of|is|on|:)?\s*(20\d{2}-\d{2}-\d{2})\b/gi)].map(m=>m[1]);
  const sourceDay=extraction.deadline?.slice(0,10)||null;
  const deadlineOk=cited.every(d=>d===sourceDay);
  checks.push({name:'deadline_consistent',ok:deadlineOk,skipped:cited.length===0,status:cited.length===0?'not-checked':deadlineOk?'passed':'failed',detail:cited.length?(deadlineOk?'Explicit ISO deadline dates match the extracted source date; other wording remains unverified.':'Explicit deadline date is missing from or differs from the extracted source.'): 'No explicit ISO deadline citation to compare. Natural-language dates are not verified by this check.'});
  const addresses=draft.bodyText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)||[];
  const foreignAddresses=addresses.filter(a=>!allowed.has(a.toLowerCase()));
  checks.push({name:'no_new_body_addresses',ok:foreignAddresses.length===0,detail:foreignAddresses.length?'Reply body contains an email address not in the original participants. Review it before sharing.':'No new email addresses found in reply body.'});
  return { ok: checks.filter(c=>!c.skipped).every((c) => c.ok), checks };
}
