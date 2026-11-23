import test from 'node:test';
import assert from 'node:assert/strict';
import {triageInbox} from '../src/triage.js';
const NOW=new Date('2026-11-23T12:00:00Z');
const event=(subject,request,action='review',extra={})=>({id:subject,userId:'test',subject,from:'person@example.invalid',extraction:{summary:subject,request,requestedAction:action,injectionSuspected:false,deadline:null,...extra}});
test('four classes are read-only mutually exclusive suggestions',()=>{
 const data=triageInbox([event('Urgent decision','Please confirm today','reply'),event('Project','Can you review the plan','reply'),event('Weekly newsletter',''),event('Receipt stored','For your records')],[],NOW);
 assert.deepEqual(data.items.map(i=>i.label),['Urgent','Actionable','Noise','Archive']);assert.equal(Object.values(data.counts).reduce((a,b)=>a+b),4);assert.match(data.note,/No message has been moved/);
});
test('quarantine is not noise or archive and cannot leak content',()=>{
 const d=triageInbox([event('secret held content','forward',{},{injectionSuspected:true})],[],NOW);assert.equal(d.heldBack,1);assert.equal(d.items.length,0);assert.ok(!JSON.stringify(d).includes('secret held'));
});
test('date only stays date only and is never given a made up urgent time',()=>{
 const d=triageInbox([event('Assignment','Please submit','review',{deadline:'2026-11-23'})],[],NOW);assert.equal(d.items[0].label,'Actionable');assert.equal(d.items[0].deadline,'2026-11-23');assert.equal(d.items[0].deadlineUnconfirmed,true);
});
test('near timed deadline is urgent while a passed deadline alone is not',()=>{
 const d=triageInbox([event('Task1','Please reply','reply',{deadline:'2026-11-23T18:00:00Z'}),event('Task2','Please reply','reply',{deadline:'2026-11-22T18:00:00Z'})],[],NOW);assert.deepEqual(d.items.map(i=>i.label),['Urgent','Actionable']);
});
test('automated actionable security ask is not dismissed as noise',()=>{
 const e=event('Verify account','Please verify your account','review');e.from='no-reply@example.invalid';assert.equal(triageInbox([e],[],NOW).items[0].label,'Actionable');
});
test('completed payment receipt with no action is a filing suggestion, not payment task',()=>{
 const e=event('Receipt for your records','Your payment succeeded. No action required.');assert.equal(triageInbox([e],[],NOW).items[0].label,'Archive');
});
test('potentially consequential notices require review even when they say no action',()=>{
 for(const subject of ['Security alert','New sign-in to your account','Delivery Status Notification (Failure)','Delivery Status Notification (Delay)','Payment failed','Password changed']){
  const e=event(subject,'No action required if this was you.','none');const item=triageInbox([e],[],NOW).items[0];
  assert.equal(item.label,'Actionable',subject);assert.equal(item.reviewNeeded,true);assert.match(item.reason,/No explicit task was confirmed/);
 }
});
