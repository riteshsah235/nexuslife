// Skill packs (blueprint Phase 4): switchable per-user bundles that read
// only the mail and derived tasks the workspace already holds. A pack never
// syncs new data, never sends, and labels what it found in message text as
// unconfirmed. Quarantined (injection-suspected) messages are never read by
// any pack.

export const PACKS = [
  {
    id: 'study-planner',
    name: 'Study planner',
    description: 'Orders your open tasks by the date found in each message, so assignment and exam work reads as a plan. Dates come from message text and stay unconfirmed.'
  },
  {
    id: 'travel-parser',
    name: 'Travel parser',
    description: 'Collects possible bookings from synced mail - ticket, PNR or confirmation text - into one list. Details are text found in messages, not verified bookings.'
  }
];

// Packs the blueprint names that cannot be built honestly with the services
// this deployment has. Listed so the gap is visible, not hidden.
export const PENDING_PACKS = [
  {
    id: 'scout-briefs',
    name: 'Connected pre-meeting briefs',
    reason: 'Automatic meeting-specific briefs are not implemented under the current primary-calendar free/busy-only design. A manual meeting-preparation checklist is available below. The app reads busy windows, not event titles, people or meeting details, so it cannot prepare meeting-specific briefs. The granted calendar.readonly OAuth scope is technically broader than the data this app uses.'
  },
  {
    id: 'wellness-rules',
    name: 'Wellness buffers',
    reason: 'On-open busy-window break suggestions are in Brief. Timely nudges are not implemented on this sleeping host; this is not a scheduled reminder service.'
  },
  {
    id: 'devops-digest',
    name: 'Repo digest',
    reason: 'A manual-input repository checklist is available below. Automatic digests need a code-hosting connector, which is not implemented. New account access or private repository retrieval needs separate approval.'
  }
];

export function validPackIds(ids) {
  return Array.isArray(ids) && ids.every((id) => PACKS.some((p) => p.id === id));
}

// Study planner: open tasks that carry a date, ordered by that date. The
// date is text found in the source message, never a confirmed commitment.
export function deriveStudyPlan(tasksResult, now = new Date()) {
  const open = (tasksResult?.tasks || []).filter((t) => t.status === 'open');
  const dated = open
    .filter((t) => t.deadline && Number.isFinite(Date.parse(t.deadline)))
    .sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline))
    .map((t) => ({
      taskId: t.id,
      title: t.title,
      deadline: t.deadline,
      daysLeft: Math.ceil((Date.parse(t.deadline) - now.getTime()) / 86400000),
      overdue: /^\d{4}-\d{2}-\d{2}$/.test(t.deadline) ? t.deadline < new Date(now.getTime()+330*60000).toISOString().slice(0,10) : Date.parse(t.deadline) < now.getTime(),
      unconfirmed: true,
      eventId: t.eventId,
      source: t.source || null
    }));
  return {
    plan: dated,
    undatedOpen: open.length - dated.length,
    note: 'Ordered by dates found in message text. Those dates are unconfirmed until you check the source message.'
  };
}

const TRAVEL_WORD = /\b(flight|airline|airways|boarding pass|pnr|booking (?:reference|confirmation)|itinerary|check-?in|hotel|train|irctc|ticket (?:number|confirmed)|departure|e-?ticket)\b/i;
const BOOKING_REF = /\b(?:PNR|booking (?:reference|ref|id|code)|confirmation (?:code|number)|reservation (?:code|number)|ticket (?:number|no\.?))\s*[:#.]?\s*[A-Z0-9]{5,10}\b/i;
const ROUTE = /\b[A-Z]{3}\s*(?:\u2192|->|-|\u2013|to)\s*[A-Z]{3}\b/;

function travelKind(text) {
  if (/\b(flight|airline|airways|boarding pass|departure)\b/i.test(text)) return 'flight';
  if (/\b(train|irctc|rail)\b/i.test(text)) return 'train';
  if (/\b(hotel|check-?in|reservation|stay)\b/i.test(text)) return 'stay';
  return 'travel';
}

// Travel parser: travel-looking messages from synced mail, with the exact
// reference or route text that was matched. Amounts and dates are not
// parsed; the source message stays the authority.
export function deriveTravel(events) {
  const entries = [];
  let quarantined = 0;
  for (const event of events) {
    const ex = event.extraction;
    if (!ex) continue;
    const text = [event.subject, event.snippet, event.bodyText].filter((v) => typeof v === 'string').join(' ').slice(0, 15000);
    if (!TRAVEL_WORD.test(text)) continue;
    if (ex.injectionSuspected) { quarantined += 1; continue; }
    const ref = text.match(BOOKING_REF);
    const route = text.match(ROUTE);
    entries.push({
      id: `travel-${event.id}`,
      eventId: event.id,
      kind: travelKind(text),
      refText: ref ? ref[0].trim() : null,
      routeText: route ? route[0].trim() : null,
      unconfirmed: true,
      source: {
        subject: event.subject || '(no subject)',
        from: event.fromName || event.from || '',
        date: event.date || event.receivedAt || null,
        demo: Boolean(event.demo)
      }
    });
  }
  entries.sort((a, b) => String(b.source.date || '').localeCompare(String(a.source.date || '')));
  return {
    entries,
    quarantined,
    note: 'Possible bookings found in message text. Nothing here is a verified reservation - open the source message before relying on it.'
  };
}

export function packOutput(packId, { events, tasksResult, now = new Date() }) {
  if (packId === 'study-planner') return deriveStudyPlan(tasksResult, now);
  if (packId === 'travel-parser') return deriveTravel(events);
  return null;
}

// Evening review: an honest end-of-day snapshot computed when the app is
// opened. It is not a scheduled delivery and nothing is sent.
export function buildEveningReview({ events, tasksResult, states, now = new Date(), tzOffsetMin = 330 }) {
  const localDay = v => { const n = Date.parse(v); return Number.isFinite(n) ? new Date(n + tzOffsetMin * 60000).toISOString().slice(0,10) : null; };
  const day = localDay(now.toISOString());
  const todays = (events || []).filter((e) => localDay(e.processedAt) === day);
  return {
    day,
    processedToday: todays.length,
    quarantinedToday: todays.filter((e) => e.extraction?.injectionSuspected).length,
    completedToday: (states || []).filter((s) => s.state === 'done' && localDay(s.updatedAt) === day).length,
    stillOpen: (tasksResult?.tasks || []).filter((t) => t.status === 'open').length,
    note: 'Counts from today in this workspace, updated when you open this page. Not a scheduled delivery.'
  };
}
