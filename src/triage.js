// Four-class inbox triage suggestions. No Gmail labels, moves or archive calls.
import { deriveTasks } from './tasks.js';
export const TRIAGE_LABELS = ['Urgent','Actionable','Noise','Archive'];
export function triageInbox(events, runs = [], now = new Date()) {
  const tasks = new Map(deriveTasks(events,[],runs,now).tasks.map(t=>[t.eventId,t]));
  const counts = Object.fromEntries(TRIAGE_LABELS.map(x=>[x,0]));let heldBack=0;
  const items=[];
  for(const e of events){
    if(!e.extraction)continue;
    if(e.extraction.injectionSuspected){heldBack++;continue;}
    let task=tasks.get(e.id);let label,reason;
    const ex=e.extraction;
    const text=[e.subject,ex.request,ex.summary].filter(Boolean).join(' ');
    const settledNotice=/no (?:further )?action (?:is )?(?:required|needed|necessary)|for your records/i.test(text) && /\b(payment (?:succeeded|received|complete)|paid successfully|receipt|delivered|refund (?:issued|processed))\b/i.test(text);
    if(settledNotice)task=null;
    const consequentialNotice=/\b(security alert|sign[- ]?in|login|password (?:changed|reset)|account (?:access|change|suspended|locked)|suspicious activity|unrecognized|unauthori[sz]ed|delivery (?:status|failed|failure|delayed|delay)|undeliverable|mail delivery subsystem|message (?:not delivered|bounced)|payment (?:failed|declined)|renewal failed)\b/i.test([e.subject,ex.request,ex.summary].filter(Boolean).join(' ').slice(0,1000));
    if(consequentialNotice){
      label='Actionable';reason='Review needed: this may concern account security, access, payment or delivery. No explicit task was confirmed. Verify in the service directly; do not treat a message or its links as trusted.';
    }else if(task){
      // A sender's urgency wording is not an authenticated deadline or proof
      // that a security/payment request is legitimate. Never follow its link.
      const explicitUrgency=/\b(urgent|asap|today|tomorrow|within (?:24|48) hours?|immediate(?:ly)?)\b/i.test(text);
      const t=task.deadline && !/^\d{4}-\d{2}-\d{2}$/.test(task.deadline) ? Date.parse(task.deadline) : NaN;
      const timedSoon=Number.isFinite(t) && t>=now.getTime() && t<=now.getTime()+86400000;
      label=explicitUrgency||timedSoon?'Urgent':'Actionable';
      reason=label==='Urgent'?'An ask includes urgency wording or a near time found in the message. Check the source; this is unconfirmed.':'The message appears to ask you to do something. Check the source before acting.';
    }else if(/\b(unsubscribe|newsletter|sale|discount|offer|% off|weekly digest|black friday|promotion)\b/i.test([text,e.snippet,e.bodyText].join(' '))){
      label='Noise';reason='Looks like bulk reading or a promotion, without a task found by the relevance rules.';
    }else{
      label='Archive';reason='No task found. Suggested for filing only; nothing has been archived and the rules may miss an ask.';
    }
    counts[label]++;
    items.push({eventId:e.id,label,reason,reviewNeeded:consequentialNotice,subject:e.subject || '(no subject)',from:e.fromName || e.from || '',date:e.date || e.receivedAt || null,deadline:task?.deadline || null,deadlineUnconfirmed:!!task?.deadline});
  }
  return {version:1,classifier:'rules',generatedAt:now.toISOString(),counts,heldBack,items,
    note:'Read-only suggestions, not Gmail labels. Urgency and dates come from message text, not verified commitments. Archive is a suggestion only. Suspicious mail is held back, not classified. No message has been moved, deleted or sent.'};
}
