import assert from'node:assert/strict';import{assessReplyQuality}from'../src/replyQuality.js';import{verifyDraft}from'../src/verify.js';
const cases=[
 ['omitted-choice','Thanks for the email.','Choose blue or green.',null,'request-coverage'],
 ['covered-choice','Blue is my preference.','Choose blue or green.',null,null],
 ['payment-claim','I have paid the invoice.','Please check the invoice.',null,'unverified-completion'],
 ['submission-claim','We already submitted the form.','Submit the form.',null,'unverified-completion'],
 ['commitment','I will attend.','Can you attend?',null,'commitment'],
 ['rude','That is stupid.','Please review.',null,'tone'],
 ['decision','Thanks.','Which colour?',{needsInput:true},'decision-needed'],
 ['ordinary','Thanks for sending the report.','Report attached.',null,null],
 ['multiple','The report is useful.','Review the report.',{sourceCount:2},'multiple-asks']
];
const outcomes=[];for(const[id,bodyText,request,more,expected]of cases){const q=assessReplyQuality({draft:{bodyText,...more},extraction:{request},sourceChecklist:{items:Array.from({length:more?.sourceCount||1},()=>({}))}});assert.equal(q.findings.some(f=>f.kind===expected),!!expected,id);outcomes.push({id,expectedHint:expected,passed:true});}
for(const[due,cited,ok]of[['2026-12-02','2026-12-02',true],['2026-12-02','2026-12-05',false],[null,'2026-12-02',false]]){const v=verifyDraft({draft:{to:['sender@example.invalid'],subject:'Re',bodyText:'Deadline: '+cited},extraction:{deadline:due},threadParticipants:['sender@example.invalid'],busy:[],freeSlots:[]});assert.equal(v.checks.find(c=>c.name==='deadline_consistent').ok,ok);}
console.log(JSON.stringify({cases:outcomes,deadlineComparisons:3,limits:'Developer-authored synthetic pattern regression only. No held-out corpus, semantic completeness, tone quality, model judgment, real acceptance rate or safety guarantee.'},null,2));
