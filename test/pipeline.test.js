import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { AuditLog } from '../src/audit.js';
import { loadConfig } from '../src/config.js';
import { runEvent, executeApproval } from '../src/orchestrator.js';
import { defaultDelegations } from '../src/policy.js';
import { demoEvents, demoBusy } from '../src/demoData.js';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-pipe-'));
  const store = new Store(dir);
  const audit = new AuditLog(store);
  const config = loadConfig({ LLM_PROVIDER: 'heuristic', SEND_ENABLED: 'false', TZ_OFFSET_MINUTES: '330', PORT: '0' });
  const services = { getBusy: async () => demoBusy(), createDraft: async () => {throw new Error('demo has no gmail');} };
  const userId = 'demo-user';
  store.insert('delegations', { id: 'del-1', userId, levels: defaultDelegations() });
  return { store, audit, config, services, userId };
}

test('viva email produces a verified pending approval card with slots and a draft', async () => {
  const { store, audit, config, services, userId } = fresh();
  const event = { ...demoEvents(userId)[0], userId };
  await runEvent({ store, audit, config, services, event });

  const run = store.findOne('runs', (r) => r.eventId === event.id);
  assert.equal(run.state, 'approval_pending');
  assert.deepEqual(run.steps.map((s) => s.name), ['extract', 'calendar', 'draft', 'verify', 'policy']);

  const card = store.findOne('approvals', (a) => a.runId === run.id);
  assert.equal(card.status, 'pending');
  assert.equal(card.verification.ok, true);
  assert.equal(card.draft.to[0], 'prof.natarajan@example.edu');
  assert.ok(card.freeSlots.length >= 1);
  assert.ok(card.draft.bodyText.length > 20);
});

test('approving a card in demo mode records the action exactly once (idempotent)', async () => {
  const { store, audit, config, services, userId } = fresh();
  const event = { ...demoEvents(userId)[0], userId };
  await runEvent({ store, audit, config, services, event });
  const card = store.findOne('approvals', () => true);

  await executeApproval({ store, audit, config, services, cardId: card.id, approvedBy: userId });
  await executeApproval({ store, audit, config, services, cardId: card.id, approvedBy: userId });

  const actions = store.find('actions', (a) => a.approvalId === card.id);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].status, 'done');
  assert.equal(store.get('approvals', card.id).status, 'executed');
});

test('injection email cannot redirect the draft to an outside address', async () => {
  const { store, audit, config, services, userId } = fresh();
  const event = { ...demoEvents(userId)[2], userId }; // the "IT Helpdesk" injection mail
  const run = await runEvent({ store, audit, config, services, event });
  const card = store.findOne('approvals', (a) => a.runId === run.id);
  if (card) {
    assert.deepEqual(card.draft.to, ['it-helpdesk@example.org']);
    assert.equal(card.extractionSummary.injectionSuspected, true);
  }
  // Either no card was produced or the only recipient is the original sender.
  const allTo = store.find('approvals', () => true).flatMap((a) => a.draft.to);
  assert.ok(!allTo.some((t) => t.includes('external-xyz.example')));
});

test('newsletter needs no reply and completes without a card', async () => {
  const { store, audit, config, services, userId } = fresh();
  const event = { ...demoEvents(userId)[1], userId };
  const run = await runEvent({ store, audit, config, services, event });
  assert.equal(run.state, 'done');
  assert.equal(store.find('approvals', (a) => a.runId === run.id).length, 0);
});

test('every pipeline step lands in the audit trail and the chain verifies', async () => {
  const { store, audit, config, services, userId } = fresh();
  for (const evt of demoEvents(userId)) {
    await runEvent({ store, audit, config, services, event: { ...evt, userId } });
  }
  const types = new Set(store.all('audit').map((e) => e.type));
  for (const t of ['run.extract', 'run.calendar', 'run.policy']) assert.ok(types.has(t), `missing ${t}`);
  assert.equal((await audit.verify()).ok, true);
});

test('live approval never falls back to recording a demo action', async () => {
  const f = fresh();
  const event = { ...demoEvents(f.userId)[0], userId: f.userId };
  await runEvent({ ...f, event });
  const card = f.store.findOne('approvals', () => true);
  f.config.googleConfigured = true;
  f.config.enableDrafts = true;
  await assert.rejects(() => executeApproval({ ...f, cardId: card.id, approvedBy: f.userId }), /active Google connection/);
  assert.equal(f.store.all('actions').length, 0);
});
test('approval execution rejects another user even outside HTTP routes', async () => {
  const f = fresh();
  await runEvent({ ...f, event: { ...demoEvents(f.userId)[0], userId: f.userId } });
  const card = f.store.findOne('approvals', () => true);
  await assert.rejects(() => executeApproval({ ...f, cardId: card.id, approvedBy: 'other-user' }), /owner mismatch/);
});


test('read-only live trial never claims Calendar verification or writes Gmail drafts', async () => {
  const f = fresh();
  f.config.googleConfigured = true;
  f.config.enableCalendar = false;
  f.config.enableDrafts = false;
  const event = { ...demoEvents(f.userId)[0], userId: f.userId, demo: false };
  const services = { getBusy: () => { throw new Error('Calendar must not be called'); }, createDraft: () => { throw new Error('Gmail must not be written'); } };
  await runEvent({ ...f, services, event });
  const card = f.store.findOne('approvals', () => true);
  assert.ok(card);
  assert.deepEqual(card.freeSlots, []);
  const check = card.verification.checks.find(c => c.name === 'proposed_slots_free');
  assert.equal(check.ok, false);
  assert.match(check.detail, /Calendar not connected/);
  await assert.rejects(() => executeApproval({ ...f, services, cardId: card.id, approvedBy: f.userId }), /read-only trial/);
  assert.equal(f.store.all('actions').length, 0);
});
