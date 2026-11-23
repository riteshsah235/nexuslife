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
  const badDate = event('e4', { extraction: { summary: 's', request: 'Please check the attached draft', requestedAction: 'review', deadline: 'not-a-date', injectionSuspected: false } });
  const { tasks } = deriveTasks([noDate, badDate], [], [], NOW);
  assert.equal(tasks.length, 2);
  for (const t of tasks) { assert.equal(t.deadline, null); assert.equal(t.deadlineUnconfirmed, false); }
});

test('a parsed deadline is always marked unconfirmed', () => {
  const { tasks } = deriveTasks([event('e1')], [], [], NOW);
  assert.equal(tasks[0].deadline, '2026-11-25T09:00:00.000Z');
  assert.equal(tasks[0].deadlineUnconfirmed, true);
});

test('informational security notifications make no task', () => {
  const signin = event('n1', {
    subject: 'Security alert',
    extraction: {
      summary: 'We noticed a new sign-in to your Google Account on a Linux device.',
      request: 'If this was you, you don\'t need to do anything.',
      requestedAction: 'review', deadline: null, injectionSuspected: false
    }
  });
  assert.equal(deriveTasks([signin], [], [], NOW).tasks.length, 0);
});

test('automated delivery-failure notices make no task', () => {
  const bounce = event('n2', {
    subject: 'Delivery Status Notification (Failure)',
    fromName: 'Mail Delivery Subsystem',
    extraction: {
      summary: 'There was a problem delivering your message. DNS Error.',
      request: 'Gmail will retry for 19 more hours.',
      requestedAction: 'review', deadline: null, injectionSuspected: false
    }
  });
  assert.equal(deriveTasks([bounce], [], [], NOW).tasks.length, 0);
});

test('newsletters without an ask make no task', () => {
  const news = event('n3', {
    subject: 'This week in tech',
    extraction: {
      summary: 'California kicked Waymo off the freeway',
      request: 'GTA VI just had gaming\'s biggest launch ever',
      requestedAction: 'review', deadline: null, injectionSuspected: false
    }
  });
  assert.equal(deriveTasks([news], [], [], NOW).tasks.length, 0);
});

test('actionable alerts are preserved: direct verify/confirm asks become tasks', () => {
  const verify = event('n4', {
    subject: 'Confirm your account',
    extraction: {
      summary: 'Welcome. Confirm this sign-in was you to keep your account secure.',
      request: 'Please confirm this sign-in was you',
      requestedAction: 'review', deadline: null, injectionSuspected: false
    }
  });
  const { tasks } = deriveTasks([verify], [], [], NOW);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].requestedAction, 'review');
});

test('plain asks without extractor intent still become tasks', () => {
  const ask = event('n5', {
    extraction: { summary: 's', request: 'Can you review the attached contract?', requestedAction: 'review', deadline: null, injectionSuspected: false }
  });
  assert.equal(deriveTasks([ask], [], [], NOW).tasks.length, 1);
});

test('newsletter reply-intent is not a task, but a bulk transactional ask is', () => {
  const newsletter = event('n6', {
    subject: 'Technology News',
    bodyText: 'Top stories this week. Reply with feedback! Unsubscribe from this mailing list at any time.',
    extraction: { summary: 'GTA VI launch', request: 'Reply with your feedback', requestedAction: 'reply', deadline: null, injectionSuspected: false }
  });
  assert.equal(deriveTasks([newsletter], [], [], NOW).tasks.length, 0);
  const invoice = event('n7', {
    subject: 'Your invoice',
    bodyText: 'Invoice attached. Unsubscribe from billing emails.',
    extraction: { summary: 'Invoice for November', request: 'Please pay the attached invoice', requestedAction: 'review', deadline: '2026-11-28T09:00:00Z', injectionSuspected: false }
  });
  assert.equal(deriveTasks([invoice], [], [], NOW).tasks.length, 1);
});

test('automated senders only produce tasks for transactional asks', () => {
  const newsletterFromMachine = event('n8', {
    subject: 'This week in tech', from: 'technology-newsletter@mail.beehiiv.com',
    extraction: { summary: 'Big launch', request: 'by stopping freeway rides', requestedAction: 'schedule', deadline: null, injectionSuspected: false }
  });
  assert.equal(deriveTasks([newsletterFromMachine], [], [], NOW).tasks.length, 0);
  const verifyFromMachine = event('n9', {
    subject: 'Verify your email', from: 'noreply@example.firebaseapp.com',
    extraction: { summary: 'Follow the link', request: 'Follow the link to verify your email address.', requestedAction: 'none', deadline: null, injectionSuspected: false }
  });
  assert.equal(deriveTasks([verifyFromMachine], [], [], NOW).tasks.length, 1);
  const noActionFromMachine = event('n10', {
    subject: 'You shared some Google Account data', from: 'noreply-accounts@google.com',
    extraction: { summary: 'Sign-in summary email, no action required.', request: 'No action required.', requestedAction: 'none', deadline: null, injectionSuspected: false }
  });
  assert.equal(deriveTasks([noActionFromMachine], [], [], NOW).tasks.length, 0);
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
  const dateless = event('e5', { extraction: { summary: 's', request: 'Please check this when free', requestedAction: 'review', deadline: null, injectionSuspected: false } });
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

test('buildBrief counts dated open tasks separately from all open tasks', () => {
  const tasksResult = deriveTasks([
    event('dated', { extraction: { summary: 's', request: 'Please confirm the slot', requestedAction: 'reply', deadline: '2026-11-24T09:00:00Z', injectionSuspected: false } }),
    event('plain', { extraction: { summary: 's', request: 'Please check the attached file', requestedAction: 'review', deadline: null, injectionSuspected: false } })
  ], [], [], NOW);
  const brief = buildBrief({ tasksResult, pendingApprovals: [], availability: { status: 'not_checked', todayBusy: [], freeToday: [] }, lastJob: null, now: NOW });
  assert.equal(brief.deadlines.openCount, 2);
  assert.equal(brief.deadlines.datedOpenCount, 1);
  const none = buildBrief({ tasksResult: deriveTasks([event('plain2', { extraction: { summary: 's', request: 'Please check this', requestedAction: 'review', deadline: null, injectionSuspected: false } })], [], [], NOW), pendingApprovals: [], availability: { status: 'not_checked', todayBusy: [], freeToday: [] }, lastJob: null, now: NOW });
  assert.equal(none.deadlines.datedOpenCount, 0, 'date-less tasks must not count as dates found');
});

test('date-only deadlines survive task derivation without midnight or default hours',()=>{
 const result=deriveTasks([{id:'date-only',userId:'u',subject:'Assignment',extraction:{summary:'Submit assignment',request:'Please submit',requestedAction:'review',deadline:'2026-11-26',injectionSuspected:false}}],[],[]);
 assert.equal(result.tasks[0].deadline,'2026-11-26');
});
test('brief free windows stop at work end even when the next busy block is later',()=>{
 const r=briefAvailability([{start:'2026-11-23T22:00:00+05:30',end:'2026-11-23T23:00:00+05:30'}],{now:new Date('2026-11-23T20:00:00+05:30'),tzOffsetMin:330});
 assert.equal(r.freeToday.length,1);assert.equal(r.freeToday[0].end,new Date('2026-11-23T21:00:00+05:30').toISOString());
 const past=briefAvailability([],{now:new Date('2026-11-23T22:00:00+05:30'),tzOffsetMin:330});assert.equal(past.freeToday.length,0);
});
test('brief merges nested and adjacent busy ranges before deriving free windows',()=>{
 const r=briefAvailability([{start:'2026-11-23T11:00:00+05:30',end:'2026-11-23T14:00:00+05:30'},{start:'2026-11-23T12:00:00+05:30',end:'2026-11-23T13:00:00+05:30'},{start:'2026-11-23T14:00:00+05:30',end:'2026-11-23T15:00:00+05:30'}],{now:new Date('2026-11-23T10:00:00+05:30'),tzOffsetMin:330});assert.equal(r.todayBusy.length,1);assert.equal(r.freeToday.length,2);assert.equal(r.freeToday[1].start,new Date('2026-11-23T15:00:00+05:30').toISOString());
});
