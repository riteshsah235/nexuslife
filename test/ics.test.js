import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIcsBusy, MAX_ICS_CHARS } from '../src/ics.js';

const NOW = Date.parse('2026-11-23T04:00:00Z');
const wrap = body => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}END:VCALENDAR\r\n`;
const ev = lines => `BEGIN:VEVENT\r\n${lines.join('\r\n')}\r\nEND:VEVENT\r\n`;
const parse = body => parseIcsBusy(wrap(body), { now: NOW });

test('UTC, TZID and floating times become exact UTC busy ranges', () => {
  const r = parse(
    ev(['UID:a', 'DTSTART:20261124T090000Z', 'DTEND:20261124T100000Z', 'SUMMARY:Secret title']) +
    ev(['UID:b', 'DTSTART;TZID=Asia/Kolkata:20261125T150000', 'DTEND;TZID=Asia/Kolkata:20261125T160000']) +
    ev(['UID:c', 'DTSTART;TZID=America/New_York:20261125T100000', 'DTEND;TZID=America/New_York:20261125T110000']) +
    ev(['UID:d', 'DTSTART:20261126T100000', 'DTEND:20261126T110000']));
  const starts = r.busy.map(b => b.start);
  assert.ok(starts.includes('2026-11-24T09:00:00.000Z'));
  assert.ok(starts.includes('2026-11-25T09:30:00.000Z'));
  assert.ok(starts.includes('2026-11-25T15:00:00.000Z'));
  assert.ok(starts.includes('2026-11-26T04:30:00.000Z'));
  assert.equal(r.complete, true);
});

test('titles, attendees and locations never leave the parser', () => {
  const r = parse(ev(['DTSTART:20261124T090000Z', 'DTEND:20261124T100000Z', 'SUMMARY:Therapy with Dr Private', 'LOCATION:Home', 'ATTENDEE:mailto:x@example.invalid', 'DESCRIPTION:secret notes']));
  assert.ok(!JSON.stringify(r).match(/Therapy|Private|Home|secret|example/));
  assert.deepEqual(Object.keys(r.busy[0]), ['start', 'end']);
});

test('folded lines, cancelled, transparent and all-day items are handled and counted', () => {
  const r = parse(
    ev(['DTSTART:20261124T0900', ' 00Z', 'DTEND:20261124T100000Z']) +
    ev(['DTSTART:20261124T110000Z', 'DTEND:20261124T120000Z', 'STATUS:CANCELLED']) +
    ev(['DTSTART:20261124T130000Z', 'DTEND:20261124T140000Z', 'TRANSP:TRANSPARENT']) +
    ev(['DTSTART;VALUE=DATE:20261125', 'DTEND;VALUE=DATE:20261126']));
  assert.equal(r.busy.length, 1);
  assert.equal(r.stats.cancelledIgnored, 1);
  assert.equal(r.stats.transparentIgnored, 1);
  assert.equal(r.stats.allDayIgnored, 1);
});

test('overlapping and adjacent ranges merge; out-of-window events are dropped', () => {
  const r = parse(
    ev(['DTSTART:20261124T090000Z', 'DTEND:20261124T100000Z']) +
    ev(['DTSTART:20261124T093000Z', 'DTEND:20261124T110000Z']) +
    ev(['DTSTART:20261124T110000Z', 'DTEND:20261124T113000Z']) +
    ev(['DTSTART:20250101T090000Z', 'DTEND:20250101T100000Z']) +
    ev(['DTSTART:20270101T090000Z', 'DTEND:20270101T100000Z']));
  assert.deepEqual(r.busy, [{ start: '2026-11-24T09:00:00.000Z', end: '2026-11-24T11:30:00.000Z' }]);
});

test('weekly recurrence with BYDAY, COUNT, EXDATE and a moved instance', () => {
  const r = parse(
    ev(['UID:w', 'DTSTART:20261123T100000Z', 'DTEND:20261123T110000Z', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4', 'EXDATE:20261125T100000Z']) +
    ev(['UID:w', 'RECURRENCE-ID:20261130T100000Z', 'DTSTART:20261130T140000Z', 'DTEND:20261130T150000Z']));
  const s = r.busy.map(b => b.start);
  assert.ok(s.includes('2026-11-23T10:00:00.000Z'));
  assert.ok(!s.includes('2026-11-25T10:00:00.000Z'), 'excluded date');
  assert.ok(!s.includes('2026-11-30T10:00:00.000Z'), 'replaced instance');
  assert.ok(s.includes('2026-11-30T14:00:00.000Z'), 'moved instance');
  assert.ok(s.includes('2026-12-02T10:00:00.000Z'));
  assert.equal(r.complete, true);
});

test('daily recurrence honours UNTIL and wall-clock time across a DST change', () => {
  const r = parseIcsBusy(wrap(ev(['UID:d', 'DTSTART;TZID=America/New_York:20261101T090000', 'DTEND;TZID=America/New_York:20261101T093000', 'RRULE:FREQ=DAILY;UNTIL=20261130T235959Z'])), { now: Date.parse('2026-10-30T00:00:00Z') });
  const starts = r.busy.map(b => b.start);
  assert.ok(starts.includes('2026-11-01T13:00:00.000Z') || starts.includes('2026-11-01T14:00:00.000Z'));
  assert.ok(starts.includes('2026-11-02T14:00:00.000Z'), '9am Eastern after DST ends is 14:00Z');
});

test('unsupported recurrence is not guessed: only the first instance is kept and the result is marked incomplete', () => {
  const r = parse(ev(['UID:y', 'DTSTART:20261124T090000Z', 'DTEND:20261124T100000Z', 'RRULE:FREQ=MONTHLY;BYDAY=2TU']));
  assert.equal(r.complete, false);
  assert.equal(r.stats.unsupportedRecurring, 1);
});

test('unknown timezone names and broken events are flagged incomplete', () => {
  const r = parse(ev(['DTSTART;TZID=Nowhere/Land:20261124T090000', 'DTEND;TZID=Nowhere/Land:20261124T100000']) + ev(['DTSTART:garbage', 'DTEND:garbage']));
  assert.equal(r.complete, false);
  assert.equal(r.busy.length, 0);
});

test('non-calendar and oversized input is refused', () => {
  assert.throws(() => parseIcsBusy('hello', { now: NOW }), /does not look like/);
  assert.throws(() => parseIcsBusy('BEGIN:VCALENDAR' + 'x'.repeat(MAX_ICS_CHARS), { now: NOW }), /too large/);
  assert.throws(() => parseIcsBusy(12345, { now: NOW }));
});

test('event-count ceiling stops a hostile file', () => {
  const body = ev(['DTSTART:20261124T090000Z', 'DTEND:20261124T100000Z']).repeat(5001);
  assert.throws(() => parse(body), /too many events/);
});
