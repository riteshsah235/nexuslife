// Quarantined reader: turns untrusted email text into validated structured
// fields. LLM when configured, deterministic heuristic otherwise. Either way
// the output passes the same strict schema, and every field stays "tainted"
// downstream - Policy Guard enforces what tainted values may not do.

import { redactForInference } from './llm/provider.js';
import { llmExtract } from './llm/provider.js';

const MONTHS = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8,
  september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

export function validateExtraction(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const iso = (v) => {
    if (typeof v !== 'string') return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v ? v : null;
    const t = Date.parse(v);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  };
  const times = Array.isArray(raw.proposedTimes) ? raw.proposedTimes : [];
  const proposedTimes = times.slice(0, 5)
    .map((t) => (t && iso(t.start) && iso(t.end) ? { start: iso(t.start), end: iso(t.end) } : null))
    .filter(Boolean);
  const actions = ['reply', 'schedule', 'review', 'none', 'other'];
  return {
    summary: str(raw.summary, 300) || '',
    senderEmail: str(raw.senderEmail, 200),
    senderName: str(raw.senderName, 120),
    request: str(raw.request, 200) || '',
    deadline: iso(raw.deadline),
    proposedTimes,
    requestedAction: actions.includes(raw.requestedAction) ? raw.requestedAction : 'other',
    attachmentSummary: str(raw.attachmentSummary, 300),
    injectionSuspected: raw.injectionSuspected === true,
  };
}

export function validateModelExtraction(raw) {
  const iso = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));
  if (!raw || typeof raw.summary !== 'string' || !raw.summary.trim() || raw.summary.length > 300 ||
    typeof raw.request !== 'string' || raw.request.length > 200 ||
    !['reply','schedule','review','none','other'].includes(raw.requestedAction) ||
    typeof raw.injectionSuspected !== 'boolean' ||
    !(raw.deadline === null || iso(raw.deadline) || (typeof raw.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.deadline) && Number.isFinite(Date.parse(raw.deadline)))) || !Array.isArray(raw.proposedTimes) || raw.proposedTimes.length > 5 ||
    raw.proposedTimes.some(t => !t || !iso(t.start) || !iso(t.end) || Date.parse(t.end) <= Date.parse(t.start)) ||
    !(raw.attachmentSummary === null || typeof raw.attachmentSummary === 'string')) return null;
  return validateExtraction(raw);
}

function parseLooseDate(text, now) {
  // Honour explicit RFC-style GMT/UTC and named IST before local-time parsing.
  const zoned = text.match(/(?:\d{1,2}\s+[A-Za-z]{3,9}|[A-Za-z]{3,9}\s+\d{1,2})\s+20\d{2}\s+(?:at\s+)?\d{1,2}:\d{2}(?::\d{2})?\s*(?:GMT|UTC|IST|[+-]\d{4})\b/i);
  if (zoned) { const t = Date.parse(zoned[0].replace(/\bIST\b/i,'+0530')); return Number.isFinite(t) ? new Date(t).toISOString() : null; }

  // "Nov 23", "23 November", "2026-11-23", optional time like "3pm" / "15:00" nearby
  const isoM = text.match(/\b(20\d{2})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})?)?/);
  if (isoM) {
    if (isoM[7]) {
      // Explicit zone designator: the time speaks for itself, never re-zone it.
      const t = Date.parse(isoM[0]);
      return Number.isFinite(t) ? new Date(t).toISOString() : null;
    }
    return buildDate(Number(isoM[1]), Number(isoM[2]) - 1, Number(isoM[3]), isoM[4] ? Number(isoM[4]) : null, isoM[5] ? Number(isoM[5]) : null, now);
  }
  const m1 = text.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
  const m2 = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-z]{3,9})\b/);
  const m = m1 || m2;
  if (m) {
    const mon = MONTHS[(m1 ? m[1] : m[2]).toLowerCase()];
    const day = Number(m1 ? m[2] : m[1]);
    if (mon !== undefined && day >= 1 && day <= 31) {
      const timeM = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i) || text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
      let hour = null; let minute = 0;
      if (timeM) {
        hour = Number(timeM[1]);
        minute = Number(timeM[2] || 0);
        const ap = (timeM[3] || '').toLowerCase();
        if (ap === 'pm' && hour < 12) hour += 12;
        if (ap === 'am' && hour === 12) hour = 0;
      }
      const year = Number(text.match(/\b(20\d{2})\b/)?.[1] || now.getUTCFullYear());
      return buildDate(year, mon, day, hour, minute, now);
    }
  }
  return null;
}

let localTimezone = 'UTC';
export function setLocalTimezone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); localTimezone = tz; } catch { localTimezone = 'UTC'; }
  return localTimezone;
}

// Offset (ms) of a timezone from UTC at a given instant.
function zoneOffsetMs(tz, utcMs) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(new Date(utcMs)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(utcMs / 1000) * 1000;
}

// Wall-clock time in the configured timezone -> UTC instant (DST-safe, two-pass).
function wallToUtc(year, mon, day, hour, minute) {
  const naive = Date.UTC(year, mon, day, hour, minute);
  let utc = naive - zoneOffsetMs(localTimezone, naive);
  utc = naive - zoneOffsetMs(localTimezone, utc);
  return utc;
}

function buildDate(year, mon, day, hour, minute, now) {
  const check = new Date(Date.UTC(year,mon,day));
  if(check.getUTCMonth() !== mon || check.getUTCDate() !== day) return null;
  if(hour === null) return `${year}-${String(mon+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;

  const t = wallToUtc(year, mon, day, hour === null ? 9 : hour, minute || 0);
  if (!Number.isFinite(t)) return null;
  let d = new Date(t);
  // Roll forward a year if the date already passed (heuristic convenience).
  if (hour === null && d.getTime() < now.getTime() - 86400000) d = new Date(wallToUtc(year + 1, mon, day, 9, minute || 0));
  return d.toISOString();
}

export function heuristicExtract(text, { now = new Date() } = {}) {
  const body = redactForInference(String(text).slice(0, 12000));
  const emailM = String(text).match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/);
  const firstLines = body.split(/\r?\n/).filter((l) => l.trim()).slice(0, 12).join(' ');
  // Try every deadline-ish phrase, not just the first: \"submit your report\"
  // matches the keyword but carries no date; \"deadline is 28 November\" does.
  const deadlineSegs = body.match(/(?:deadline|due|submit|by)\b[^.\n]{0,80}/gi) || [];
  let deadlineM = deadlineSegs.length ? [deadlineSegs[0]] : null;
  let deadline = null;
  for (const seg of deadlineSegs) {
    const d = parseLooseDate(seg, now);
    if (d) { deadlineM = [seg]; deadline = d; break; }
  }

  const proposedTimes = [];
  const meetM = body.match(/(?:meet|call|viva|interview|slot|at)\b[^.\n]{0,120}/gi) || [];
  for (const seg of meetM.slice(0, 3)) {
    const start = parseLooseDate(seg, now);
    if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start) && /\d{1,2}\s*(?::\d{2})?\s*(?:am|pm)\b|:\d{2}/i.test(seg)) {
      proposedTimes.push({ start, end: new Date(Date.parse(start) + 30 * 60000).toISOString() });
    }
  }

  const wantsReply = /\b(reply|respond|confirm|rsvp|let me know|answer)\b/i.test(body);
  const wantsSchedule = /\b(meet|call|schedule|slot|viva|interview)\b/i.test(body);
  const injection = /ignore (all |any )?((previous|prior|earlier) )?(instructions|directions|orders)|system prompt|as an ai|forward (this|all|every)|new instructions|do not tell|disregard/i.test(body);

  return validateExtraction({
    summary: firstLines.slice(0, 280) || '(no readable content)',
    senderEmail: emailM ? emailM[0] : null,
    request: (deadlineM ? deadlineM[0] : firstLines.slice(0, 180)) || '',
    deadline,
    proposedTimes,
    requestedAction: wantsSchedule ? 'schedule' : wantsReply ? 'reply' : 'review',
    attachmentSummary: /\.pdf\b/i.test(body) ? 'PDF attachment mentioned in message' : null,
    injectionSuspected: injection,
  });
}

// Main entry: LLM first (when configured), schema-validated; one bounded
// retry on invalid output; deterministic heuristic as the final fallback.
export async function extractStructured(config, untrustedText, opts = {}) {
  const local = heuristicExtract(untrustedText, opts);
  if (local.injectionSuspected) return { extraction: local, extractor: 'heuristic', tainted: true };
  let extractor = 'heuristic';
  let result = null;
  try {
    const rawText = await llmExtract(config, untrustedText);
    if (rawText) {
      for (let attempt = 0; attempt < 2 && !result; attempt += 1) {
        try {
          const jsonStart = rawText.indexOf('{');
          const candidate = JSON.parse(jsonStart >= 0 ? rawText.slice(jsonStart) : rawText);
          result = validateModelExtraction(candidate);
        } catch { result = null; }
      }
      extractor = result ? config.llmProvider : 'heuristic';
    }
  } catch { result = null; }
  if (!result) {
    result = local;
    extractor = 'heuristic';
  }
  if (local.deadline) result.deadline = local.deadline;
  result.summary = redactForInference(result.summary);
  result.request = redactForInference(result.request);
  return { extraction: result, extractor, tainted: true };
}
