import{workflowCapabilities}from'./workflowCapabilities.js';
import{validModelReview}from'./replyJudge.js';
// Fixed read-only DAG adapter. No provider write service is accepted here.
import{buildReadPlan}from'./readPlan.js';
import{assessReplyQuality}from'./replyQuality.js';
import {messageChecklist} from './messageChecklist.js';
import { isDeepStrictEqual } from 'node:util';
import { executeGraph } from './workflow.js';
import { extractStructured, validateExtraction } from './reader.js';
import { draftReply } from './drafter.js';
import { verifyDraft } from './verify.js';
import { decide } from './policy.js';
import { detectConflicts, findFreeSlots, mergeBusy } from './chronos.js';
import { randomId } from './config.js';
const object = x => x && typeof x === 'object' && !Array.isArray(x);
const text = (x,n) => typeof x === 'string' && x.length <= n;
const draftValid = d => object(d) && validModelReview(d.modelReview) && Array.isArray(d.to) && d.to.length <= 10 && d.to.every(t=>text(t,320)) && text(d.bodyText,20000) && text(d.subject,1000);
const timeRange = x => object(x) && text(x.start,40) && text(x.end,40) && Number.isFinite(Date.parse(x.start)) && Date.parse(x.end)>Date.parse(x.start);
const verificationValid = v => object(v) && typeof v.ok === 'boolean' && Array.isArray(v.checks) && v.checks.length <= 30 && v.checks.every(c=>object(c) && text(c.name,100) && typeof c.ok==='boolean' && text(c.detail,2000));
const policyValid = p => object(p) && ['auto','approval','blocked','none'].includes(p.verdict) && Array.isArray(p.reasons) && p.reasons.length<=20 && p.reasons.every(r=>text(r,1000));
export async function runReadOnlyGraph({store,config,services,event,now,jobContext,version=1}) {
  if (config.enableDrafts || config.sendEnabled) throw new Error('Workflow v1 requires read-only mode');
  const capability=workflowCapabilities(services,event);services=capability.services;
  const isDemo = config.mode() === 'demo';
  const participants = [event.from,...(event.participants || [])].filter(Boolean);
  const busy = async available => available ? mergeBusy(services.getBusy ? await services.getBusy(event) : []) : [];
  const policy = async draft => {
    const levels = (await store.findOne('delegations',d=>d.userId===event.userId))?.levels || {};
    const p = decide({actionType:'draft.create',delegations:levels,sendEnabled:false,demo:isDemo,payload:{to:draft.to},allowedRecipients:participants});
    if (p.verdict === 'auto') return {...p,verdict:'approval',reasons:['Read-only workflow: review text in this app; no Gmail write']};
    return p;
  };
  const calendarDefault={plan:{calendarRead:false},available:false,complete:false,label:'not required',note:'No calendar node selected by the bounded plan',conflicts:[],freeSlots:[]};
  const inputs=o=>({...o,calendar:o.calendar||structuredClone(calendarDefault)});
  const verify = async raw => {
    const o=inputs(raw);
    const plan=buildReadPlan(o.extract.extraction);
    const calendarRequired=plan.calendarRead||!o.calendar.plan||o.calendar.freeSlots.length>0;
    const current = !calendarRequired?{available:false,complete:false,note:'Calendar not required by this bounded route.'}:services.calendarStatus ? await services.calendarStatus(event) : o.calendar;
    const result = verifyDraft({draft:o.draft,extraction:o.extract.extraction,busy:await busy(current.available),threadParticipants:participants,
    freeSlots:o.calendar.freeSlots,calendarAvailable:!!current.available,calendarComplete:current.complete!==false,calendarNote:current.note,busyLabel:current.label || o.calendar.label,calendarRequired});
    if (o.calendar.freeSlots.some(s=>Date.parse(s.start)<=graphNow())) { result.ok=false;result.checks.push({name:'slots_not_expired',ok:false,detail:'Saved suggested times have passed. Choose new times before replying.'}); }
    return result;
  };
  const graphNow = now || (()=>Date.now());
  try{return await executeGraph({store,event,now:graphNow,jobContext,version,handlers:{
    extract:{
      run:()=>extractStructured(config,event.bodyText || event.snippet || ''),
      metadata:r=>({extractor:r.extractor,injectionSuspected:r.extraction.injectionSuspected}),
      validate:r=>object(r) && object(r.extraction) && isDeepStrictEqual(validateExtraction(r.extraction),r.extraction) && text(r.extractor,120),
      commit:async(tx,r)=>{await tx.update('events',event.id,{extraction:r.extraction});return r.extraction.injectionSuspected ? {state:'blocked'} : {};}
    },
    checklist:{run:async()=>messageChecklist(event),validate:r=>object(r)&&typeof r.quarantined==='boolean'&&Array.isArray(r.items)&&r.items.length<=12&&r.items.every(i=>object(i)&&text(i.text,1000)&&Number.isInteger(i.sourceStart)&&Number.isInteger(i.sourceEnd)&&i.sourceEnd>=i.sourceStart&&i.unconfirmed===true)},
    calendar:{
      run:async o=>{
        const plan=buildReadPlan(o.extract.extraction);
        const cal = !plan.calendarRead?{available:false,complete:false,note:plan.reason}:services.calendarStatus ? await services.calendarStatus(event) : {available:isDemo || config.enableCalendar!==false,label:isDemo?'sample busy data':'your live calendar',complete:true};
        const ranges = await busy(cal.available);
        const start = graphNow();
        const wants = o.extract.extraction.requestedAction==='schedule' || o.extract.extraction.proposedTimes.length>0;
        return {plan,available:!!cal.available,complete:cal.complete!==false,label:cal.label || 'calendar',note:cal.note || '',
          conflicts:detectConflicts(o.extract.extraction.proposedTimes,ranges),
          freeSlots:wants && cal.available ? findFreeSlots({busy:ranges,durationMin:30,windowStart:new Date(start).toISOString(),windowEnd:new Date(start+7*86400000).toISOString(),tzOffsetMin:config.tzOffsetMinutes,count:3}):[]};
      },
      validate:r=>object(r) && typeof r.available==='boolean' && typeof r.complete==='boolean' && Array.isArray(r.conflicts) && r.conflicts.length<=100 && r.conflicts.every(timeRange) && Array.isArray(r.freeSlots) && r.freeSlots.length<=3 && r.freeSlots.every(timeRange) && text(r.label,300) && text(r.note,1000),
      metadata:r=>({ok:r.available,complete:r.complete,skipped:r.plan?.calendarRead===false,plan:r.plan})
    },
    draft:{
      run:async raw=>{
        const o=inputs(raw);
        if(!['reply','schedule','other'].includes(o.extract.extraction.requestedAction)) return {skip:true};
        return draftReply(config,{extraction:o.extract.extraction,conflicts:o.calendar.conflicts,freeSlots:o.calendar.freeSlots,
          calendarDerived:o.calendar.available&&!isDemo,senderEmail:event.from,senderName:event.fromName,subject:event.subject,
          userName:(await store.get('users',event.userId))?.name || '',tzOffsetMin:config.tzOffsetMinutes});
      },
      validate:r=>r?.skip===true || draftValid(r),
      commit:async(tx,r)=>r.skip ? {state:'done'} : {}
    },
    verify:{run:verify,validate:verificationValid,metadata:r=>({ok:r.ok,checks:r.checks})},
    policy:{run:o=>policy(o.draft),validate:policyValid,metadata:r=>({ok:r.verdict!=='blocked',verdict:r.verdict})},
    review:{
      // Retry may have paused for hours. Never reuse verification or grants at
      // the approval boundary, even when prior compute checkpoints are reused.
      run:async o=>({verification:await verify(o),policy:await policy(o.draft)}),
      validate:r=>object(r) && verificationValid(r.verification) && policyValid(r.policy),
      commit:async(tx,r,run)=>{
        if(['blocked','none'].includes(r.policy.verdict)) return {state:r.policy.verdict==='none'?'done':'blocked',policy:r.policy};
        const o=inputs(run.workflow.outputs);
        const existing=(await tx.findBy('approvals',{runId:run.id}))[0];
        if(existing && existing.userId!==event.userId) throw new Error('Review owner mismatch');
        const card=existing || await tx.insert('approvals',{
          id:randomId('appr-'),runId:run.id,userId:event.userId,status:'pending',actionType:'draft.create',draft:o.draft,
          extractionSummary:{summary:o.extract.extraction.summary,deadline:o.extract.extraction.deadline,requestedAction:o.extract.extraction.requestedAction,injectionSuspected:false},
          replyQuality:assessReplyQuality({draft:o.draft,extraction:o.extract.extraction,sourceChecklist:version>=2?o.checklist:messageChecklist(event)}),verification:r.verification,policy:r.policy,...(version>=2?{sourceChecklist:o.checklist}:{}),conflicts:o.calendar.conflicts,freeSlots:o.calendar.freeSlots,
          sourceEvent:{id:event.id,from:event.from,subject:event.subject,date:event.date,snippet:(event.snippet||'').slice(0,300),demo:!!event.demo},createdAt:new Date(graphNow()).toISOString()
        });
        return {state:'approval_pending',approvalId:card.id};
      }
    }
  }}); }finally{capability.revoke();}
}
