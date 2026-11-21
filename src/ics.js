// Minimal, defensive iCalendar (.ics) reader for user-supplied availability.
// It extracts busy time ranges only. Titles, attendees, locations and notes are
// discarded as soon as a line is read. Anything it cannot interpret exactly is
// counted so callers can say "incomplete" instead of guessing.

export const MAX_ICS_CHARS = 500000;
const MAX_EVENTS = 5000;
const MAX_OCCURRENCES = 20000;
const DAY = 86400000;

const WINDOWS_ZONES = {
  'India Standard Time': 'Asia/Kolkata',
  'UTC': 'UTC',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Mountain Standard Time': 'America/Denver',
  'Central Standard Time': 'America/Chicago',
  'Eastern Standard Time': 'America/New_York',
  'GMT Standard Time': 'Europe/London',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Singapore Standard Time': 'Asia/Singapore'
};
const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function unfold(text) {
  return text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

function parseLine(line) {
  const colon = line.indexOf(':');
  if (colon < 1) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const [name, ...rawParams] = head.split(';');
  const params = {};
  for (const p of rawParams) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: name.toUpperCase(), params, value };
}

function zoneOffsetMs(tz, utcMs) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric'
  }).formatToParts(new Date(utcMs));
  const g = type => Number(parts.find(p => p.type === type).value);
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(utcMs / 1000) * 1000;
}

// zone is {fixedMin} or {tz} or {utc:true}
function localToUtc(c, zone) {
  const asUtc = Date.UTC(c.y, c.mo - 1, c.d, c.h, c.mi, c.s);
  if (zone.utc) return asUtc;
  if (zone.fixedMin !== undefined) return asUtc - zone.fixedMin * 60000;
  let guess = asUtc - zoneOffsetMs(zone.tz, asUtc);
  guess = asUtc - zoneOffsetMs(zone.tz, guess);
  return guess;
}

function zoneFor(params, valueIsUtc, defaultFixedMin) {
  if (valueIsUtc) return { utc: true };
  const tzid = params.TZID;
  if (!tzid) return { fixedMin: defaultFixedMin };
  const name = WINDOWS_ZONES[tzid] || tzid;
  try { new Intl.DateTimeFormat('en-US', { timeZone: name }); return { tz: name }; }
  catch { return null; }
}

function parseDateValue(raw) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(raw.trim());
  if (!m) return null;
  return { y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0), allDay: m[4] === undefined, utc: m[7] === 'Z' };
}

function parseDuration(raw) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(raw.trim());
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (((+m[2] || 0) * 7 + (+m[3] || 0)) * DAY + (+m[4] || 0) * 3600000 + (+m[5] || 0) * 60000 + (+m[6] || 0) * 1000);
}

function parseRrule(raw) {
  const rule = {};
  for (const part of raw.split(';')) {
    const [k, v] = part.split('=');
    if (k && v !== undefined) rule[k.toUpperCase()] = v.toUpperCase();
  }
  return rule;
}

function addDays(c, n) {
  const d = new Date(Date.UTC(c.y, c.mo - 1, c.d + n));
  return { ...c, y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

// Expand a recurrence into local start components. Returns null when the rule
// uses parts this reader does not implement.
function expandRule(first, rule, zone, windowEnd) {
  const supported = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'WKST']);
  if (Object.keys(rule).some(k => !supported.has(k))) return null;
  const freq = rule.FREQ;
  if (!['DAILY', 'WEEKLY', 'MONTHLY'].includes(freq)) return null;
  const interval = Math.max(1, parseInt(rule.INTERVAL || '1', 10) || 1);
  if (freq === 'WEEKLY' && interval > 1 && rule.WKST && rule.WKST !== 'SU') return null;
  const count = rule.COUNT ? parseInt(rule.COUNT, 10) : Infinity;
  if (!(count >= 1)) return null;
  let until = Infinity;
  if (rule.UNTIL) {
    const u = parseDateValue(rule.UNTIL);
    if (!u) return null;
    until = u.allDay ? Date.UTC(u.y, u.mo - 1, u.d, 23, 59, 59) : localToUtc(u, { utc: true });
  }
  let byDay = null;
  if (rule.BYDAY) {
    byDay = rule.BYDAY.split(',');
    if (freq === 'WEEKLY' && byDay.every(x => DAY_CODES.includes(x))) { /* plain weekdays */ }
    else return null;
    if (freq !== 'WEEKLY') return null;
  }
  if (freq === 'MONTHLY' && rule.BYDAY) return null;
  const out = [];
  let produced = 0;
  const firstUtc = localToUtc(first, zone);
  const push = c => {
    const utc = localToUtc(c, zone);
    if (utc < firstUtc) return true;
    if (utc > until || produced >= count) return false;
    produced += 1;
    out.push(c);
    return utc <= windowEnd && out.length < MAX_OCCURRENCES;
  };
  if (freq === 'DAILY') {
    for (let n = 0; ; n += interval) if (!push(addDays(first, n))) break;
  } else if (freq === 'WEEKLY') {
    const days = byDay || [DAY_CODES[new Date(Date.UTC(first.y, first.mo - 1, first.d)).getUTCDay()]];
    const dow0 = new Date(Date.UTC(first.y, first.mo - 1, first.d)).getUTCDay();
    const weekStart = addDays(first, -dow0); // Sunday-based week of the first event
    let go = true;
    for (let w = 0; go; w += interval) {
      for (const code of days.map(x => DAY_CODES.indexOf(x)).sort((a, b) => a - b)) {
        if (!push(addDays(weekStart, w * 7 + code))) { go = false; break; }
      }
    }
  } else {
    for (let n = 0; ; n += interval) {
      const idx = first.mo - 1 + n;
      const y = first.y + Math.floor(idx / 12);
      const mo = (idx % 12) + 1;
      const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      if (first.d > daysInMonth) { if (y > first.y + 50) break; continue; }
      if (!push({ ...first, y, mo, d: first.d })) break;
    }
  }
  return out;
}

export function parseIcsBusy(text, { now = Date.now(), horizonDays = 14, defaultOffsetMin = 330 } = {}) {
  if (typeof text !== 'string' || text.length > MAX_ICS_CHARS) throw new Error('Calendar file is too large or not text');
  if (!/^\s*BEGIN:VCALENDAR/i.test(text)) throw new Error('This does not look like an .ics calendar file');
  const windowStart = now - DAY;
  const windowEnd = now + horizonDays * DAY;
  const stats = { events: 0, busy: 0, allDayIgnored: 0, transparentIgnored: 0, cancelledIgnored: 0, unsupportedRecurring: 0, unreadable: 0 };
  const ranges = [];
  const overrides = new Set();
  const recurring = [];
  let cur = null;
  let depth = 0;

  const finish = ev => {
    stats.events += 1;
    if (stats.events > MAX_EVENTS) throw new Error('Calendar file has too many events');
    if (ev.status === 'CANCELLED') { stats.cancelledIgnored += 1; return; }
    if (ev.transp === 'TRANSPARENT') { stats.transparentIgnored += 1; return; }
    if (!ev.dtstart) { stats.unreadable += 1; return; }
    const start = parseDateValue(ev.dtstart.value);
    if (!start) { stats.unreadable += 1; return; }
    if (start.allDay) { stats.allDayIgnored += 1; return; }
    const zone = zoneFor(ev.dtstart.params, start.utc, defaultOffsetMin);
    if (!zone) { stats.unreadable += 1; return; }
    const startMs = localToUtc(start, zone);
    let length;
    if (ev.dtend) {
      const end = parseDateValue(ev.dtend.value);
      const endZone = end && zoneFor(ev.dtend.params, end.utc, defaultOffsetMin);
      if (!end || !endZone || end.allDay) { stats.unreadable += 1; return; }
      length = localToUtc(end, endZone) - startMs;
    } else if (ev.duration) {
      length = parseDuration(ev.duration);
    } else length = 0;
    if (length === null || length === undefined || !(length > 0) || length > 14 * DAY) { stats.unreadable += ev.dtend || ev.duration ? 1 : 0; return; }
    if (ev.recurrenceId) {
      const r = parseDateValue(ev.recurrenceId.value);
      const rz = r && zoneFor(ev.recurrenceId.params, r.utc, defaultOffsetMin);
      if (r && rz && ev.uid) overrides.add(ev.uid + '|' + localToUtc(r, rz));
    }
    if (ev.rrule) {
      recurring.push({ uid: ev.uid, start, zone, length, rrule: ev.rrule, exdates: ev.exdates });
      return;
    }
    ranges.push({ start: startMs, end: startMs + length });
  };

  for (const line of unfold(text)) {
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      if (p.value.toUpperCase() === 'VEVENT' && !cur) cur = { exdates: [] };
      else if (cur) depth += 1; // VALARM and other nested parts
      continue;
    }
    if (p.name === 'END') {
      if (cur && depth > 0) depth -= 1;
      else if (cur && p.value.toUpperCase() === 'VEVENT') { const ev = cur; cur = null; finish(ev); }
      continue;
    }
    if (!cur || depth > 0) continue;
    if (p.name === 'DTSTART') cur.dtstart = p;
    else if (p.name === 'DTEND') cur.dtend = p;
    else if (p.name === 'DURATION') cur.duration = p.value;
    else if (p.name === 'STATUS') cur.status = p.value.trim().toUpperCase();
    else if (p.name === 'TRANSP') cur.transp = p.value.trim().toUpperCase();
    else if (p.name === 'UID') cur.uid = p.value.trim().slice(0, 200);
    else if (p.name === 'RRULE') cur.rrule = p.value;
    else if (p.name === 'RECURRENCE-ID') cur.recurrenceId = p;
    else if (p.name === 'EXDATE') for (const v of p.value.split(',')) cur.exdates.push({ value: v, params: p.params });
    // Everything else (SUMMARY, DESCRIPTION, LOCATION, ATTENDEE...) is dropped here.
  }

  for (const r of recurring) {
    const rule = parseRrule(r.rrule);
    const occurrences = expandRule(r.start, rule, r.zone, windowEnd);
    if (!occurrences) { stats.unsupportedRecurring += 1; ranges.push({ start: localToUtc(r.start, r.zone), end: localToUtc(r.start, r.zone) + r.length }); continue; }
    const skip = new Set();
    for (const x of r.exdates) {
      const d = parseDateValue(x.value);
      const z = d && zoneFor(x.params, d.utc, defaultOffsetMin);
      if (d && z) skip.add(localToUtc(d.allDay ? { ...d, h: r.start.h, mi: r.start.mi, s: r.start.s } : d, d.allDay ? r.zone : z));
    }
    for (const c of occurrences) {
      const s = localToUtc(c, r.zone);
      if (skip.has(s) || (r.uid && overrides.has(r.uid + '|' + s))) continue;
      ranges.push({ start: s, end: s + r.length });
    }
  }

  const inWindow = ranges.filter(r => r.end > windowStart && r.start < windowEnd).sort((a, b) => a.start - b.start);
  const merged = [];
  for (const r of inWindow) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  stats.busy = merged.length;
  return {
    busy: merged.map(r => ({ start: new Date(r.start).toISOString(), end: new Date(r.end).toISOString() })),
    windowStart: new Date(now).toISOString(),
    windowEnd: new Date(windowEnd).toISOString(),
    stats,
    complete: stats.unsupportedRecurring === 0 && stats.unreadable === 0
  };
}
