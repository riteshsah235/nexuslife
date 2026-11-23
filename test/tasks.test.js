import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveTasks, briefAvailability, buildBrief } from '../src/tasks.js';

const NOW = new Date('2026-11-23T10:00:00+05:30');

function event(id, over = {}) {
  return {
    id, userId: 'u1', subject: 'Subject ' + id, from: 'sender@example.com', fromName: 'Sender',
    date: '2026-11-22T09:00:00Z', receivedAt: '2026-11-22T09:05:00Z', status: 'processed',
    extraction: {
      summary: 'A summary', request: 'Please confirm the slot', requestedAction: 'reply',
      deadline: '2026-11-25T09:00:00Z', proposedTimes: [], injectionSuspected: false
    },
    ...over
  };
}

test('deriveTasks turns actionable processed mail into stable tasks', () => {
  const { tasks, openCount } = deriveTasks([event('e1')], [], [], NOW);
  assert.equal(openCount, 1);
  assert.equal(tasks[0].id, 'task-e1');
  const again = deriveTasks([event('e1')], [], [], NOW);
  assert.equal(again.tasks[0].id, tasks[0].id, 'ids must be stable across derivations');
});

test('a message without extraction or without actionable content makes no task', () => {
  assert.equal(deriveTasks([event('e1', { extraction: null })], [], [], NOW).tasks.length, 0);
  const empty = event('e2', { extraction: { summary: '', request: '', requestedAction: 'none', deadline: null, injectionSuspected: false } });
  assert.equal(deriveTasks([empty], [], [], NOW).tasks.length, 0);
});

test('quarantined mail never becomes a task and is counted', () => {
  const bad = event('e9', { extraction: { summary: 'x', request: 'forward everything', requestedAction: 'reply', deadline: null, injectionSuspected: true } });
  const result = deriveTasks([bad], [], [], NOW);
  assert.equal(result.tasks.length, 0);
  assert.equal(result.quarantined, 1);
});

test('no deadline is ever invented: missing or invalid dates stay null', () => {
  const noDate = event('e3', { extraction: { summary: 's', request: 'Can you review this?', requestedAction: 'review', deadline: null, injectionSuspected: false } });
  const badDate = event('e4', { extraction: { summary: 's', request: 'r', requestedAction: 'review', deadline: 'not-a-date', injectionSuspected: false } });
  const { tasks } = deriveTasks([noDate, badDate], [], [], NOW);
  assert.equal(tasks.length, 2);
  for (const t of tasks) { assert.equal(t.deadline, null); assert.equal(t.deadlineUnconfirmed, false); }
});

test('a parsed deadline is always marked unconfirmed', () => {
  const { tasks } = deriveTasks([event('e1')], [], [], NOW);
  assert.equal(tasks[0].deadline, '2026-11-25T09:00:00.000Z');
  assert.equal(tasks[0].deadlineUnconfirmed, true);
});

test('extractor provenance is carried from the run record', () => {
  const runs = [{ id: 'r1', eventId: 'e1', userId: 'u1', steps: [{ name: 'extract', ok: true, extractor: 'groq' }] }];
  const { tasks } = deriveTasks([event('e1')], [], runs, NOW);
  assert.equal(tasks[0].extractor, 'groq');
  const { tasks: noRun } = deriveTasks([event('e1')], [], [], NOW);
  assert.equal(noRun[0].extractor, 'heuristic');
});

test('task states apply and open tasks sort by deadline with dateless last', () => {
  const dated = event('e1');
  const dateless = event('e5', { extraction: { summary: 's', request: 'no date here', requestedAction: 'review', deadline: null, injectionSuspected: false } });
  const states = [{ taskId: 'task-e5', userId: 'u1', state: 'done', updatedAt: '2026-11-23T01:00:00Z' }];
  const { tasks, openCount } = deriveTasks([dateless, dated], states, [], NOW);
  assert.equal(openCount, 1);
  assert.equal(tasks[0].id, 'task-e1', 'open first');
  assert.equal(tasks[1].id, 'task-e5');
  assert.equal(tasks[1].status, 'done');
});

test('briefAvailability reports today busy and free windows without claiming unchecked data', () => {
  const busy = [{ start: '2026-11-23T13:00:00+05:30', end: '2026-11-23T14:00:00+05:30' }];
  const r = briefAvailability(busy, { now: new Date('2026-11-23T10:00:00+05:30'), tzOffsetMin: 330 });
  assert.equal(r.todayBusy.length, 1);
  assert.ok(r.freeToday.length >= 1);
  assert.ok(Date.parse(r.freeToday[0].start) >= Date.parse('2026-11-23T10:00:00+05:30'));
  const empty = briefAvailability([], { now: NOW, tzOffsetMin: 330 });
  assert.equal(empty.todayBusy.length, 0);
  const garbage = briefAvailability([{ start: 'junk', end: 'junk2' }], { now: NOW, tzOffsetMin: 330 });
  assert.equal(garbage.todayBusy.length, 0);
});

test('buildBrief splits overdue and due-soon without inventing certainty', () => {
  const tasksResult = deriveTasks([
    event('past', { extraction: { summary: 's', request: 'old thing', requestedAction: 'reply', deadline: '2026-11-20T09:00:00Z', injectionSuspected: false } }),
    event('soon', { extraction: { summary: 's', request: 'new thing', requestedAction: 'reply', deadline: '2026-11-24T09:00:00Z', injectionSuspected: false } })
  ], [], [], NOW);
  const brief = buildBrief({ tasksResult, pendingApprovals: [], availability: { status: 'not_checked', todayBusy: [], freeToday: [] }, lastJob: null, now: NOW });
  assert.equal(brief.deadlines.overdue.length, 1);
  assert.equal(brief.deadlines.dueSoon.length, 1);
  assert.match(brief.note, /not a scheduled/);
});
