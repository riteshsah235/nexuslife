import test from 'node:test';
import assert from 'node:assert/strict';
import { PACKS, PENDING_PACKS, validPackIds, deriveStudyPlan, deriveTravel, packOutput, buildEveningReview } from '../src/packs.js';

const NOW = new Date('2026-11-23T10:00:00+05:30'); // 04:30 UTC

function task(id, title, deadline, status = 'open') {
  return { id, title, deadline, status, source: { subject: 'About ' + title, from: 'prof@example.edu' } };
}

test('pack registry has unique ids and pending packs carry honest reasons', () => {
  const ids = PACKS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const p of PENDING_PACKS) {
    assert.ok(p.reason && p.reason.length > 20, `${p.id} needs a real reason`);
    assert.ok(!ids.includes(p.id), 'pending pack must not also be built');
  }
});

test('validPackIds accepts only known built packs', () => {
  assert.equal(validPackIds(['study-planner']), true);
  assert.equal(validPackIds(['study-planner', 'travel-parser']), true);
  assert.equal(validPackIds([]), true);
  assert.equal(validPackIds(['scout-briefs']), false); // pending, not built
  assert.equal(validPackIds(['nonsense']), false);
  assert.equal(validPackIds('study-planner'), false);
});

test('study planner orders open dated tasks and counts the undated ones', () => {
  const tasksResult = {
    tasks: [
      task('t1', 'Later assignment', '2026-11-30T09:00:00Z'),
      task('t2', 'Sooner quiz', '2026-11-25T03:30:00Z'),
      task('t3', 'Undated reading', null),
      task('t4', 'Done work', '2026-11-24T09:00:00Z', 'done')
    ],
    quarantined: 0
  };
  const out = deriveStudyPlan(tasksResult, NOW);
  assert.deepEqual(out.plan.map((p) => p.taskId), ['t2', 't1']);
  assert.equal(out.undatedOpen, 1);
  assert.equal(out.plan[0].daysLeft, 2);
  assert.equal(out.plan[0].unconfirmed, true);
});

test('study planner flags dates already past instead of hiding them', () => {
  const out = deriveStudyPlan({ tasks: [task('t9', 'Old report', '2026-11-20T09:00:00Z')], quarantined: 0 }, NOW);
  assert.equal(out.plan[0].overdue, true);
});

function travelEvent(id, subject, body, injection = false) {
  return {
    id, userId: 'u', subject, snippet: body.slice(0, 120), bodyText: body,
    fromName: 'Airline', from: 'no-reply@airline.example', date: '2026-11-20T06:00:00Z',
    extraction: { summary: 's', request: 'r', requestedAction: 'none', deadline: null, proposedTimes: [], injectionSuspected: injection }
  };
}

test('travel parser finds booking reference and route text, labelled unconfirmed', () => {
  const events = [travelEvent('e1', 'Your flight booking confirmation', 'Your flight is confirmed. PNR: K7X2PL. Route DEL -> BOM. Have a nice trip.')];
  const out = deriveTravel(events);
  assert.equal(out.entries.length, 1);
  assert.equal(out.entries[0].kind, 'flight');
  assert.match(out.entries[0].refText, /PNR/);
  assert.ok(out.entries[0].routeText.includes('DEL'));
  assert.equal(out.entries[0].unconfirmed, true);
});

test('travel parser ignores non-travel mail and never reads quarantined mail', () => {
  const events = [
    travelEvent('e2', 'Weekly newsletter', 'New courses in machine learning are available now.'),
    travelEvent('e3', 'Hotel reservation', 'Hotel check-in confirmed. Reservation code: Z9Q8W7.', true)
  ];
  const out = deriveTravel(events);
  assert.equal(out.entries.length, 0);
  assert.equal(out.quarantined, 1);
});

test('packOutput dispatches only built packs', () => {
  assert.equal(packOutput('study-planner', { events: [], tasksResult: { tasks: [] }, now: NOW }).plan.length, 0);
  assert.equal(packOutput('travel-parser', { events: [], tasksResult: { tasks: [] }, now: NOW }).entries.length, 0);
  assert.equal(packOutput('unknown', { events: [], tasksResult: { tasks: [] }, now: NOW }), null);
});

test('evening review counts only today and stays honest about what it is', () => {
  const events = [
    { id: 'p1', processedAt: NOW.toISOString(), extraction: { injectionSuspected: false } },
    { id: 'p2', processedAt: NOW.toISOString(), extraction: { injectionSuspected: true } },
    { id: 'p3', processedAt: '2026-11-21T10:00:00Z', extraction: { injectionSuspected: false } }
  ];
  const states = [
    { taskId: 't1', state: 'done', updatedAt: NOW.toISOString() },
    { taskId: 't2', state: 'done', updatedAt: '2026-11-20T10:00:00Z' }
  ];
  const tasksResult = { tasks: [task('t1', 'a', null, 'done'), task('t2', 'b', null)], quarantined: 0 };
  const r = buildEveningReview({ events, tasksResult, states, now: NOW });
  assert.equal(r.processedToday, 2);
  assert.equal(r.quarantinedToday, 1);
  assert.equal(r.completedToday, 1);
  assert.equal(r.stillOpen, 1);
  assert.match(r.note, /Not a scheduled delivery/);
});
