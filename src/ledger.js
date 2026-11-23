import {redactForInference} from './llm/provider.js';
// Ledger: payment-related messages read from mail the workspace already
// synced. Amounts are text found in messages and stay labelled unconfirmed;
// no totals are computed because synced mail is not a complete record of
// spending. Quarantined (injection-suspected) messages are never listed.

// Currency prefix followed by a number: ₹499, Rs. 1,299.00, INR 499, $9.99,
// USD 12, €8, £5. Matched on message text only, never invented.
const AMOUNT = /(?:₹|\bRs\.?|\bINR\b|\$|\bUSD\b|€|\bEUR\b|£|\bGBP\b)\s?\d[\d,]*(?:\.\d{1,2})?/i;

const MONEY_WORD = /\b(invoice|receipt|payment|paid|charge[ds]?|billed|billing|refund|order (confirm|placed|shipped)|subscription|purchase|debited|credited|transaction)\b/i;

export function deriveLedger(events) {
  const entries = [];
  let withoutAmount = 0;
  let quarantined = 0;
  for (const event of events) {
    const ex = event.extraction;
    if (!ex) continue;
    const text = [event.subject, event.snippet, ex.summary, ex.request]
      .filter((v) => typeof v === 'string').join(' ');
    if (!MONEY_WORD.test(text)) continue;
    if (ex.injectionSuspected) { quarantined += 1; continue; }
    const m = text.match(AMOUNT);
    if (!m) { withoutAmount += 1; continue; }
    entries.push({
      id: `ledger-${event.id}`,
      eventId: event.id,
      userId: event.userId,
      label: redactForInference(ex.summary || event.subject || 'Payment-related message').slice(0, 180),
      // The exact matched text ("INR 499"), not a parsed number: parsing
      // would imply a verified figure this view cannot give.
      amountText: m[0].trim(),
      amountUnconfirmed: true,
      source: {
        subject: event.subject || '(no subject)',
        from: event.fromName || event.from || '',
        date: event.date || event.receivedAt || null,
        demo: Boolean(event.demo)
      },
      createdAt: event.receivedAt || event.date || null
    });
  }
  entries.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return { entries, withoutAmount, quarantined };
}
