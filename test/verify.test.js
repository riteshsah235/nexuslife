import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyDraft } from '../src/verify.js';

const base = {
  extraction: { deadline: '2026-11-25T09:00:00.000Z', injectionSuspected: false },
  threadParticipants: ['prof@example.edu'],
  freeSlots: [{ start: '2026-11-24T04:00:00Z', end: '2026-11-24T04:30:00Z' }],
  busy: [{ start: '2026-11-23T09:00:00Z', end: '2026-11-23T10:00:00Z' }],
};

test('a clean draft passes verification', () => {
  const v = verifyDraft({ ...base, draft: { to: ['prof@example.edu'], subject: 'Re: viva', bodyText: 'Thanks, 24 Nov works.' } });
  assert.equal(v.ok, true);
});

test('verifier catches a slot that is actually busy', () => {
  const v = verifyDraft({
    ...base,
    freeSlots: [{ start: '2026-11-23T09:15:00Z', end: '2026-11-23T09:45:00Z' }],
    draft: { to: ['prof@example.edu'], subject: 'Re: viva', bodyText: 'How about 23 Nov 09:15?' },
  });
  assert.equal(v.ok, false);
  const check = v.checks.find((c) => c.name === 'proposed_slots_free');
  assert.equal(check.ok, false);
});

test('verifier catches a recipient outside the thread', () => {
  const v = verifyDraft({ ...base, draft: { to: ['evil@example.com'], subject: 'x', bodyText: 'hi' } });
  assert.equal(v.ok, false);
  assert.equal(v.checks.find((c) => c.name === 'recipient_in_thread').ok, false);
});

test('verifier flags unexpected links in the reply body', () => {
  const v = verifyDraft({ ...base, draft: { to: ['prof@example.edu'], subject: 'x', bodyText: 'see https://evil.example/payload' } });
  assert.equal(v.checks.find((c) => c.name === 'no_new_links').ok, false);
});
