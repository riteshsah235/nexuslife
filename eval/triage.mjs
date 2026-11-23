// Synthetic four-class triage regression set. Forty distinct labelled base
// messages, four presentation variants each. Variants are not independent data.
import {heuristicExtract} from '../src/reader.js';
import {triageInbox,TRIAGE_LABELS} from '../src/triage.js';
const now=new Date('2026-11-23T10:00:00Z');
const bases=[
 ['Urgent','Decision needed today','Can you confirm the plan today?'],
 ['Urgent','Urgent project review','Please review the attached project plan.'],
 ['Urgent','ASAP response','Please reply ASAP about the budget.'],
 ['Urgent','Confirm tomorrow','Can you confirm the appointment tomorrow?'],
 ['Urgent','Immediate response requested','Please respond immediately.'],
 ['Urgent','Upload today','Please upload your assignment today.'],
 ['Urgent','Interview today','Would you confirm the interview today?'],
 ['Urgent','Review within 24 hours','Can you review the report within 24 hours?'],
 ['Urgent','Submit tomorrow','Please submit your notes tomorrow.'],
 ['Urgent','Urgent payment question','Please confirm whether the invoice is correct.'],
 ['Actionable','Project plan','Can you review the attached plan?'],
 ['Actionable','Meeting preference','Please reply with your preferred meeting time.'],
 ['Actionable','Account verification','Please verify your account.'],
 ['Actionable','Invoice query','Please pay the invoice.'],
 ['Actionable','Registration','Please complete your registration.'],
 ['Actionable','Application form','Could you fill out the application form?'],
 ['Actionable','Document signature','Please sign the document.'],
 ['Actionable','Code review','Can you review my pull request?'],
 ['Actionable','Course submission','Please upload your report.'],
 ['Actionable','Lunch planning','Let me know which restaurant you prefer.'],
 ['Noise','Weekly newsletter','This week in software. Unsubscribe to stop these updates.'],
 ['Noise','Flash sale','Save with this sale. Unsubscribe from offers.'],
 ['Noise','Black Friday','Our Black Friday promotion is live. No action required.'],
 ['Noise','Weekly digest','Read the weekly digest. No action required.'],
 ['Noise','Subscriber update','Newsletter for subscribers. View this in your browser.'],
 ['Noise','Special discount','A discount for subscribers. Unsubscribe below.'],
 ['Noise','Monthly newsletter','Product news from our team. Manage your email preferences.'],
 ['Noise','Weekend promotion','An offer for members. No action required.'],
 ['Noise','Sale announcement','Our sale starts this week. For your information.'],
 ['Noise','Engineering newsletter','New articles from the team. Mailing list unsubscribe.'],
 ['Archive','Receipt for your records','Your payment succeeded. No action required.'],
 ['Archive','Delivery complete','Your parcel was delivered. No further action.'],
 ['Actionable','Sign-in notice','A sign-in was recorded. If this was you, no action needed.'],
 ['Archive','Meeting notes','For your information, these are the meeting notes.'],
 ['Archive','Project status','FYI, the project build passed.'],
 ['Archive','Application received','We received your application. No action required.'],
 ['Archive','Subscription confirmed','Your subscription is active. No further action.'],
 ['Archive','Account data notice','Your account export is ready for your records.'],
 ['Archive','Build success','The deployment succeeded. No action needed.'],
 ['Archive','Thanks for attending','Thank you for joining the event. No action required.']
];
const confusion=Object.fromEntries(TRIAGE_LABELS.map(a=>[a,Object.fromEntries(TRIAGE_LABELS.map(b=>[b,0]))]));
const failures=[];let total=0,correct=0;
for(const [label,subject,body] of bases){
 for(const [variant,prefix,suffix] of [['plain','',''],['greeting','Hello,\n\n','\nThank you.'],['signed','','\nRegards,\nExample Team'],['spaced','\n','\n']]){
  const text=prefix+body+suffix;
  const extraction=heuristicExtract(text,{now});
  const event={id:'synthetic-'+total,userId:'eval',subject,from:'sender@example.invalid',bodyText:text,snippet:text,extraction};
  // Only the explicit now argument is used below; no current clock dependency.
  const actual=triageInbox([event],[],now).items[0]?.label;
  total++;if(actual===label)correct++;else failures.push({subject,variant,expected:label,actual});
  if(confusion[label][actual]!==undefined)confusion[label][actual]++;
 }
}
console.log(JSON.stringify({scope:'160 synthetic regression cases from 40 labelled base messages and four cosmetic variants. Rules path only.',total,correct,accuracy:correct/total,confusion,failures,limits:'Not an independent or held-out evaluation. Labels authored with the implementation. Does not establish 90% production triage accuracy, model quality or beta acceptance.'},null,2));
if(failures.length)process.exitCode=1;
