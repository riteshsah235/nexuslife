import{judgeReply}from'./replyJudge.js';
// Drafter: produces the reply the approval card will show. Recipients come
// from the event's own thread metadata (never from extracted text). LLM when
// configured; a deterministic template otherwise.

import { llmDraft } from './llm/provider.js';

function fmtSlot(iso, tzOffsetMin = 330) {
  const d = new Date(Date.parse(iso) + tzOffsetMin * 60000);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, '0');
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${days[d.getUTCDay()]} ${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${h}:${m} ${ap} UTC${tzOffsetMin>=0?'+':'-'}${String(Math.floor(Math.abs(tzOffsetMin)/60)).padStart(2,'0')}:${String(Math.abs(tzOffsetMin)%60).padStart(2,'0')}`;
}

export async function draftReply(config, { extraction, conflicts, freeSlots, calendarDerived = false, senderEmail, senderName, subject, userName = 'Ritesh', tzOffsetMin = 330 }) {
  const slotLines = freeSlots.map((s, i) => `${i + 1}. ${fmtSlot(s.start, tzOffsetMin)}`);
  const conflictNote = conflicts.length
    ? `Unfortunately ${fmtSlot(conflicts[0].start, tzOffsetMin)} clashes with an existing commitment.`
    : '';

  const facts = {
    originalSubject: subject || '',
    senderName: senderName || null,
    summary: extraction.summary,
    theirRequest: extraction.request,
    requestedAction: extraction.requestedAction,
    theirDeadline: extraction.deadline,
    // Calendar-derived availability is not part of the approved cloud-AI scope.
    // When it comes from the user's calendar, it is added by code after inference.
    conflictingProposedTime: !calendarDerived && conflicts.length ? conflicts[0].start : null,
    alternativeSlots: calendarDerived ? [] : freeSlots.map((s) => fmtSlot(s.start, tzOffsetMin)),
    signOffName: userName,
  };

  let draft = null;
  try {
    const raw = await llmDraft(config, facts);
    if (raw) {
      const jsonStart = raw.indexOf('{');
      const parsed = JSON.parse(jsonStart >= 0 ? raw.slice(jsonStart) : raw);
      if (parsed && typeof parsed.bodyText === 'string' && parsed.bodyText.trim() && parsed.bodyText.length <= 4000 && typeof parsed.subject === 'string' && parsed.subject.length <= 200 && typeof parsed.needsInput === 'boolean' && (!parsed.needsInput || (typeof parsed.questionForUser === 'string' && parsed.questionForUser.trim()))) {
        draft = { subject: parsed.subject, bodyText: parsed.needsInput ? 'Thanks for your message.' : parsed.bodyText, generator: config.llmProvider, needsInput: parsed.needsInput, questionForUser: parsed.needsInput ? parsed.questionForUser.slice(0,300) : null };
      }
    }
  } catch { draft = null; }

  // Judge only the provider/template suggestion before adding private Calendar facts.
  let modelReview=draft?await judgeReply(config,facts,draft):{version:1,status:config.enableReplyJudge?'unavailable':'disabled',findings:[]};

  if (draft && calendarDerived && !draft.needsInput && (conflictNote || slotLines.length)) {
    const extra = [];
    if (conflictNote) extra.push(conflictNote);
    if (slotLines.length) extra.push('Would any of these times work instead?', ...slotLines);
    draft = { ...draft, bodyText: draft.bodyText.replace(/\s+$/, '') + '\n\n' + extra.join('\n') };
  }

  if (!draft) {
    const greet = senderName ? `Hi ${senderName.split(' ')[0]},` : 'Hi,';
    const lines = [greet, '', `Thanks for your email${subject ? ` about "${subject}"` : ''}.`];
    if (conflictNote) lines.push('', conflictNote);
    if (slotLines.length) lines.push('', 'Would any of these times work instead?', ...slotLines);
    if (extraction.deadline) lines.push('', `I have noted the deadline of ${(/^\d{4}-\d{2}-\d{2}$/.test(extraction.deadline) ? extraction.deadline + ' (date only)' : fmtSlot(extraction.deadline, tzOffsetMin))}.`);
    lines.push('', 'Best,', userName);
    draft = {
      subject: subject ? `Re: ${subject.replace(/^Re:\s*/i, '')}` : 'Re: your email',
      bodyText: lines.join('\n'),
      generator: 'template',
    };
  }

  return {
    modelReview,
    to: [senderEmail].filter(Boolean),
    subject: draft.subject,
    bodyText: draft.bodyText,
    generator: draft.generator,
    needsInput: Boolean(draft.needsInput),
    questionForUser: draft.questionForUser || null,
  };
}
