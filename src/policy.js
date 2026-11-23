// Policy Guard: deterministic rules engine. The LLM is never the final
// authority here - allow/deny decisions come from this code.

export const LEVELS = ['L0', 'L1', 'L2', 'L3', 'L4'];

// Per action type: default autonomy and a hard ceiling the user cannot
// exceed without re-authenticating (and, for money/deletion, never above L2).
export const ACTION_TYPES = {
  'calendar.read':  { label: 'Read calendar',            defaultLevel: 'L0', maxLevel: 'L3' },
  'mail.read':      { label: 'Read mail',                defaultLevel: 'L0', maxLevel: 'L3' },
  'draft.create':   { label: 'Create Gmail draft',       defaultLevel: 'L2', maxLevel: 'L3' },
  'email.send':     { label: 'Send email',               defaultLevel: 'L2', maxLevel: 'L2' },
  'archive.email':  { label: 'Archive mail',             defaultLevel: 'L3', maxLevel: 'L3' },
  'delete.email':   { label: 'Delete mail',              defaultLevel: 'L4', maxLevel: 'L4' },
  'payment':        { label: 'Move money',               defaultLevel: 'L4', maxLevel: 'L2' },
  'share.external': { label: 'Share with new recipient', defaultLevel: 'L2', maxLevel: 'L2' },
};

export function defaultDelegations() {
  const out = {};
  for (const [type, meta] of Object.entries(ACTION_TYPES)) out[type] = meta.defaultLevel;
  return out;
}

function levelAtLeast(level, other) {
  return LEVELS.indexOf(level) >= LEVELS.indexOf(other);
}

// Decide what may happen with a planned action.
// Returns { verdict: 'auto'|'approval'|'blocked'|'none', reasons: [] }
export function decide({ actionType, delegations = {}, sendEnabled = false, payload = {}, allowedRecipients = [], demo = false }) {
  const meta = ACTION_TYPES[actionType];
  const label = demo && actionType === 'draft.create'
    ? 'Create draft (demo: recorded locally, nothing is sent to Gmail)'
    : meta?.label;
  const reasons = [];
  if (!meta) return { verdict: 'blocked', reasons: [`unknown action type: ${actionType}`] };

  if (actionType === 'email.send' && !sendEnabled) {
    return { verdict: 'blocked', reasons: ['sending is disabled in this deployment (SEND_ENABLED=false); approvals create Gmail drafts instead'] };
  }

  let level = delegations[actionType] || meta.defaultLevel;
  if (!LEVELS.includes(level)) level = meta.defaultLevel;
  if (level === 'L4') return {verdict:'blocked',reasons:[`${label} is set to Never (L4)`]};
  if (levelAtLeast(level, meta.maxLevel)) level = meta.maxLevel;

  // Taint tracking: values derived from untrusted mail/PDF text may never
  // pick new recipients. Replies stay inside the original thread unless the
  // user explicitly approves a new recipient on the card.
  if (payload.to) {
    const to = [].concat(payload.to).map((r) => String(r).toLowerCase());
    const allowed = new Set((allowedRecipients || []).map((r) => String(r).toLowerCase()));
    const outsiders = to.filter((r) => !allowed.has(r));
    if (outsiders.length) {
      reasons.push(`recipient outside the original thread: ${outsiders.join(', ')}`);
      if (payload.taintedRecipient) {
        return { verdict: 'blocked', reasons: [...reasons, 'recipient was extracted from untrusted content; only the user may add recipients'] };
      }
      return { verdict: 'approval', reasons: [...reasons, 'requires explicit approval for a first-time external recipient'] };
    }
  }

  if (level === 'L4') return { verdict: 'blocked', reasons: [`${label} is set to Never (L4)`] };
  if (level === 'L0' || level === 'L1') return { verdict: 'none', reasons: [`${label} runs read-only at ${level}; nothing to execute`] };
  if (level === 'L2') return { verdict: 'approval', reasons: [`${label} requires one-tap approval (L2)`] };
  return { verdict: 'auto', reasons: [`${label} runs automatically with an undo window (L3)`] };
}

// PII minimization for text about to leave the machine (LLM inference).
// Redact only what the task does not need: cards, OTPs, long IDs.
export function minimizePII(text) {
  return String(text)
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[card-redacted]')
    .replace(/\b\d{6,8}\b(?=.*(?:otp|code|verification))/gi, '[otp-redacted]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\b/g, (m) => m); // emails stay: the task needs them
}
