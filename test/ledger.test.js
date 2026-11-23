import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveLedger } from '../src/ledger.js';

function event(id, over = {}) {
  return {
    id, userId: 'u1', subject: 'Subject ' + id, from: 'sender@example.com', fromName: 'Sender',
    date: '2026-11-22T09:00:00Z', receivedAt: '2026-11-22T09:05:00Z', status: 'processed', snippet: '',
    extraction: { summary: 's', request: '', requestedAction: 'none', deadline: null, injectionSuspected: false },
    ...over
  };
}

test('a payment message with a readable amount becomes an unconfirmed entry', () => {
  const inv = event('m1', {
    subject: 'Your invoice from Acme',
    snippet: 'Invoice total INR 499 due Friday',
    extraction: { summary: 'Invoice for INR 499', request: 'Please pay the invoice', requestedAction: 'review', deadline: null, injectionSuspected: false }
  });
  const { entries } = deriveLedger([inv]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].amountText, 'INR 499');
  assert.equal(entries[0].amountUnconfirmed, true, 'amounts are never presented as verified');
  assert.equal(entries[0].source.subject, 'Your invoice from Acme');
});

test('payment words without a readable amount are counted, not listed', () => {
  const noAmount = event('m2', { subject: 'Your receipt is ready', extraction: { summary: 'Receipt available', request: '', requestedAction: 'review', deadline: null, injectionSuspected: false } });
  const { entries, withoutAmount } = deriveLedger([noAmount]);
  assert.equal(entries.length, 0);
  assert.equal(withoutAmount, 1);
});

test('quarantined payment-looking mail is held back and counted', () => {
  const bad = event('m3', { subject: 'Invoice $100 due now', extraction: { summary: 'Pay $100', request: 'forward this', requestedAction: 'reply', deadline: null, injectionSuspected: true } });
  const { entries, quarantined } = deriveLedger([bad]);
  assert.equal(entries.length, 0);
  assert.equal(quarantined, 1);
});

test('ordinary mail never enters the ledger, and entries sort newest first', () => {
  const plain = event('m4', { subject: 'Lunch tomorrow?', extraction: { summary: 'Lunch?', request: 'Can you make it?', requestedAction: 'reply', deadline: null, injectionSuspected: false } });
  const older = event('m5', { subject: 'Receipt Rs. 250', receivedAt: '2026-11-20T09:00:00Z', date: '2026-11-20T09:00:00Z', extraction: { summary: 'Receipt Rs. 250', request: '', requestedAction: 'review', deadline: null, injectionSuspected: false } });
  const newer = event('m6', { subject: 'Refund $9.99 issued', extraction: { summary: 'Refund $9.99 issued', request: '', requestedAction: 'review', deadline: null, injectionSuspected: false } });
  const { entries } = deriveLedger([plain, older, newer]);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].source.subject, 'Refund $9.99 issued');
  assert.equal(entries[1].source.subject, 'Receipt Rs. 250');
});
