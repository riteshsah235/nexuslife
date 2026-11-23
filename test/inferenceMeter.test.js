import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {Store}from'../src/store.js';import{createInferenceMeter,tokenAllowanceStatus,MAX_CALL_UNITS,OWNER_DAY_UNITS}from'../src/inferenceMeter.js';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nl-token-meter-'));const store=new Store(dir);const now=()=>Date.parse('2026-11-23T10:00:00Z');test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
test('concurrent calls reserve a bounded allowance and unknown usage never refunds',async()=>{
 const reserve=createInferenceMeter(store,'alice',now);const r=await Promise.all(Array.from({length:15},()=>reserve()));assert.equal(r.filter(Boolean).length,OWNER_DAY_UNITS/MAX_CALL_UNITS);
 await r[0].settle(undefined);await r[0].settle({prompt_tokens:10,completion_tokens:10,total_tokens:20});assert.equal((await tokenAllowanceStatus(store,'alice','2026-11-23')).accountedUnits,OWNER_DAY_UNITS);
});
test('valid usage settles once, malformed usage keeps full allowance, overrun is recorded',async()=>{
 const reserve=createInferenceMeter(store,'bob',now);const r=await reserve();const usage={prompt_tokens:100,completion_tokens:20,total_tokens:120};await Promise.all([r.settle(usage),r.settle(usage)]);
 let s=await tokenAllowanceStatus(store,'bob','2026-11-23');assert.equal(s.accountedUnits,120);assert.equal(s.reportedTokens,120);
 const bad=await reserve();await bad.settle({prompt_tokens:1,completion_tokens:2,total_tokens:1});assert.equal((await tokenAllowanceStatus(store,'bob','2026-11-23')).accountedUnits,120+MAX_CALL_UNITS);
 const over=await reserve();await over.settle({prompt_tokens:20000,completion_tokens:10,total_tokens:20010});s=await tokenAllowanceStatus(store,'bob','2026-11-23');assert.equal(s.reportedTokens,20130);assert.equal(s.accountedUnits,20130+MAX_CALL_UNITS);
});
test('provider quota refusal or oversized input causes zero network requests',async()=>{
 const{llmExtract}=await import('../src/llm/provider.js');const old=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('unexpected');};
 const cfg={llmProvider:'groq',groqApiKey:'synthetic',groqZdrConfirmed:true,inferenceApproved:true,reserveInferenceCall:async()=>null};
 try{await assert.rejects(llmExtract(cfg,'sample'),/allowance/);await assert.rejects(llmExtract({...cfg,reserveInferenceCall:async()=>{throw Error('must not reserve');}},'🙂'.repeat(8000)),/input/);assert.equal(calls,0);}finally{globalThis.fetch=old;}
});
test('provider settles usage on parsed responses and retains unknown reservations on network error',async()=>{
 const{llmExtract}=await import('../src/llm/provider.js');const old=globalThis.fetch;let settled=0,reserved=0;const cfg={llmProvider:'groq',groqApiKey:'synthetic',groqZdrConfirmed:true,inferenceApproved:true,reserveInferenceCall:async()=>{reserved++;return{settle:async u=>{assert.equal(u.total_tokens,20);settled++;}}}};
 try{globalThis.fetch=async()=>new Response(JSON.stringify({usage:{total_tokens:20},choices:[{finish_reason:'stop',message:{content:'{}'}}]}));assert.equal(await llmExtract(cfg,'sample'),'{}');globalThis.fetch=async()=>{throw Error('network');};await assert.rejects(llmExtract(cfg,'sample'));assert.equal(reserved,2);assert.equal(settled,1);}finally{globalThis.fetch=old;}
});
test('global allowance bounds multiple owners while UTC day rollover resets quota',async()=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'nl-meter-global-'));const s=new Store(d);try{let successes=0;for(let owner=0;owner<5;owner++){const reserve=createInferenceMeter(s,'u'+owner,now);for(let i=0;i<8;i++)if(await reserve())successes++;}assert.equal(successes,32);assert.ok(await createInferenceMeter(s,'u0',()=>now()+86400000)());assert.equal((await tokenAllowanceStatus(s,'u0','2026-11-24')).calls,1);}finally{fs.rmSync(d,{recursive:true,force:true});}
});
test('PostgreSQL reservation and settlement concurrency preserve exact totals',async()=>{
 const{PGlite}=await import('@electric-sql/pglite');const{PgStore}=await import('../src/pgStore.js');const db=new PGlite();try{const s=new PgStore((q,p)=>db.query(q,p),f=>db.transaction(tx=>f((q,p)=>tx.query(q,p))));await s.ensureSchema();const reserve=createInferenceMeter(s,'alice',now);const calls=await Promise.all(Array.from({length:12},()=>reserve()));assert.equal(calls.filter(Boolean).length,8);await Promise.all(calls.filter(Boolean).map(c=>c.settle({prompt_tokens:100,completion_tokens:10,total_tokens:110})));const st=await tokenAllowanceStatus(s,'alice','2026-11-23');assert.equal(st.accountedUnits,880);assert.equal(st.reportedTokens,880);}finally{await db.close();}
});
