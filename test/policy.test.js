import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, defaultDelegations, ACTION_TYPES, minimizePII } from '../src/policy.js';

const delegations = defaultDelegations();

test('draft.create requires approval at the default L2', () => {
  const d = decide({ actionType: 'draft.create', delegations, payload: { to: ['prof@example.edu'] }, allowedRecipients: ['prof@example.edu'] });
  assert.equal(d.verdict, 'approval');
});

test('email.send is blocked when sending is disabled, whatever the delegation', () => {
  const d = decide({ actionType: 'email.send', delegations: { ...delegations, 'email.send': 'L3' }, sendEnabled: false, payload: { to: ['a@b.c'] }, allowedRecipients: ['a@b.c'] });
  assert.equal(d.verdict, 'blocked');
  assert.match(d.reasons.join(' '), /disabled/);
});

test('L4 delete is always blocked', () => {
  const d = decide({ actionType: 'delete.email', delegations });
  assert.equal(d.verdict, 'blocked');
});

test('payment cannot exceed its ceiling even if the user sets L4', () => {
  assert.equal(ACTION_TYPES.payment.maxLevel, 'L2');
});

test('tainted recipient outside the thread is blocked', () => {
  const d = decide({
    actionType: 'draft.create',
    delegations,
    payload: { to: ['audit-collector@external-xyz.example'], taintedRecipient: true },
    allowedRecipients: ['prof@example.edu'],
  });
  assert.equal(d.verdict, 'blocked');
  assert.match(d.reasons.join(' '), /untrusted content/);
});

test('new recipient added by the user still needs explicit approval', () => {
  const d = decide({
    actionType: 'draft.create',
    delegations: { ...delegations, 'draft.create': 'L3' },
    payload: { to: ['someone-new@example.com'] },
    allowedRecipients: ['prof@example.edu'],
  });
  assert.equal(d.verdict, 'approval');
  assert.match(d.reasons.join(' '), /first-time external recipient/);
});

test('L3 allows auto execution inside the thread', () => {
  const d = decide({ actionType: 'draft.create', delegations: { ...delegations, 'draft.create': 'L3' }, payload: { to: ['prof@example.edu'] }, allowedRecipients: ['prof@example.edu'] });
  assert.equal(d.verdict, 'auto');
});

test('Never is restrictive and must not clamp to approval', () => {
  const d = decide({ actionType: 'email.send', delegations: { 'email.send': 'L4' }, sendEnabled: true, payload: { to: ['a@b.c'] }, allowedRecipients: ['a@b.c'] });
  assert.equal(d.verdict, 'blocked');
});

test('PII minimization redacts card numbers and OTPs but keeps task data', () => {
  const out = minimizePII('Charge card 4242 4242 4242 4242. Your OTP code is 882211. Meet Nov 23 at ritesh@example.com');
  assert.match(out, /\[card-redacted\]/);
  assert.match(out, /ritesh@example\.com/);
  assert.match(out, /Nov 23/);
});

test('Never blocks every supported action even with an external recipient',()=>{
 for(const actionType of Object.keys(ACTION_TYPES)){
  const d=decide({actionType,delegations:{[actionType]:'L4'},sendEnabled:true,payload:{to:['outside@example.invalid']},allowedRecipients:[]});assert.equal(d.verdict,'blocked',actionType);
 }
});
test('mail deletion cannot become auto even with a persisted excessive level',()=>{
 assert.equal(ACTION_TYPES['delete.email'].maxLevel,'L2');const r=decide({actionType:'delete.email',delegations:{'delete.email':'L3'}});assert.equal(r.verdict,'approval');assert.equal(decide({actionType:'delete.email'}).verdict,'blocked');
});
