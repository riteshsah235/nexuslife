// Task titles avoid bare date fragments, and times found in bills do not
// trigger meeting-slot suggestions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { taskTitle, cleanSubject } from '../src/tasks.js';

test('a real request stays the title', () => {
  assert.equal(taskTitle('Confirm the alice slot', '', 'Re: slot'), 'Confirm the alice slot');
});

test('date fragments fall back to the cleaned subject', () => {
  assert.equal(taskTitle('deadline to Wed, 09 Dec 2026 09:00:00 GMT', '', 'Hackathon submission deadline moved'), 'Hackathon submission deadline moved');
  assert.equal(taskTitle('due: INR 649', '', 'Invoice: your subscription renewal'), 'Invoice: your subscription renewal');
  assert.equal(taskTitle('Deadline is 2026-12-09', '', '[SAMPLE] Assignment checklist'), 'Assignment checklist');
});

test('subject cleaning strips tags and reply prefixes only', () => {
  assert.equal(cleanSubject('Re: Fwd: [SAMPLE] Viva slot'), 'Viva slot');
  assert.equal(cleanSubject('Invoice: renewal'), 'Invoice: renewal');
});

test('with no subject the original text is kept, never invented', () => {
  assert.equal(taskTitle('due: INR 649', '', ''), 'due: INR 649');
  assert.equal(taskTitle('', '', ''), 'Review this message');
});
