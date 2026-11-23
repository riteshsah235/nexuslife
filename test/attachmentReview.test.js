import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import{reviewSavedPdf,selectSavedPdf}from'../src/attachmentReview.js';import{getMessage,getPdfAttachment}from'../src/google/gmail.js';
const bytes=fs.readFileSync(new URL('./fixtures/study.pdf',import.meta.url));
const a={filename:'study.pdf',mimeType:'application/pdf',size:bytes.length,attachmentId:'attached',partId:'1'};
const event={id:'saved',userId:'alice',source:'gmail',externalId:'message',threadId:'thread',attachments:[a],bodyText:'Please review the document.'};
test('PDF review binds owner/message/attachment/digest and returns page-bound unconfirmed facts without saving',async()=>{
 let calls=0;const r=await reviewSavedPdf({event,userId:'alice',index:0,getMessage:async id=>{assert.equal(id,'message');calls++;return{id,threadId:'thread',attachments:[a]};},getAttachment:async(id,aid)=>{assert.equal(id,'message');assert.equal(aid,'attached');calls++;return bytes;}});assert.equal(calls,2);assert.equal(r.quarantined,false);assert.match(r.source.sha256,/^[a-f0-9]{64}$/);assert.equal(r.pages[0].page,1);assert.equal(r.pages[0].deadline,'2026-11-28');assert.ok(r.pages[0].checklist.every(i=>i.unconfirmed));
});
test('foreign owner, unsupported metadata, ambiguity and changed source fail before attachment download',async()=>{
 let reads=0;const opts={event,userId:'bob',index:0,getMessage:async()=>{reads++;return{};}};await assert.rejects(reviewSavedPdf(opts),/owner/);assert.equal(reads,0);
 await assert.rejects(reviewSavedPdf({...opts,userId:'alice',index:5}),/PDF/);assert.equal(reads,0);
 assert.throws(()=>selectSavedPdf(event,0,{id:'different',threadId:'thread',attachments:[a]}),/changed/);assert.throws(()=>selectSavedPdf(event,0,{id:'message',threadId:'thread',attachments:[a,a]}),/ambiguous/);
 const old={...event,attachments:[{filename:a.filename,mimeType:a.mimeType,size:a.size}]};assert.equal(selectSavedPdf(old,0,{id:'message',threadId:'thread',attachments:[a]}).attachmentId,'attached');
});
test('full-document injection quarantine emits no text, and disconnect fences the next provider call',async()=>{
 const attack=fs.readFileSync(new URL('./fixtures/quarantine.pdf',import.meta.url));const e={...event,attachments:[{...a,size:attack.length}]};const r=await reviewSavedPdf({event:e,userId:'alice',index:0,getMessage:async()=>({id:'message',threadId:'thread',attachments:e.attachments}),getAttachment:async()=>attack});assert.equal(r.quarantined,true);assert.deepEqual(r.pages,[]);
 let checks=0,downloads=0;await assert.rejects(reviewSavedPdf({event,userId:'alice',index:0,checkActive:async()=>{if(++checks===2)throw Error('disconnected');},getMessage:async()=>({id:'message',threadId:'thread',attachments:[a]}),getAttachment:async()=>{downloads++;return bytes;}}),/disconnected/);assert.equal(downloads,0);
});
test('MIME reader never treats binary attachment bytes as mail body and preserves source IDs',async()=>{
 const old=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({id:'message',threadId:'thread',payload:{mimeType:'multipart/mixed',parts:[{mimeType:'application/pdf',filename:'study.pdf',partId:'1',body:{data:bytes.toString('base64url'),attachmentId:'attached',size:bytes.length}},{mimeType:'text/plain',body:{data:Buffer.from('Mail body only').toString('base64url')}}]}}));try{const r=await getMessage('synthetic','message');assert.equal(r.bodyText,'Mail body only');assert.equal(r.attachments[0].partId,'1');assert.equal(r.attachments[0].attachmentId,'attached');}finally{globalThis.fetch=old;}
});
test('Gmail attachment stream validates byte count, content type signature and download size',async()=>{
 const old=globalThis.fetch;try{globalThis.fetch=async(url,opts)=>{assert.ok(String(url).endsWith('/messages/message/attachments/attached'));assert.equal(opts.redirect,'error');return new Response(JSON.stringify({size:bytes.length,data:bytes.toString('base64url')}));};assert.deepEqual(await getPdfAttachment('synthetic','message','attached'),bytes);
 globalThis.fetch=async()=>new Response(JSON.stringify({size:bytes.length+1,data:bytes.toString('base64url')}));await assert.rejects(getPdfAttachment('synthetic','message','attached'),/supported PDF/);
 globalThis.fetch=async()=>new Response('x'.repeat(700001));await assert.rejects(getPdfAttachment('synthetic','message','attached'),/size/);await assert.rejects(getPdfAttachment('synthetic','../invalid','attached'),/source/);
 }finally{globalThis.fetch=old;}
});
