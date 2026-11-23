import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {Store} from '../src/store.js';
import {reserveInferenceAttempt} from '../src/inferenceBudget.js';
test('owner cap and global ceiling are both atomic and independent by owner/day',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nl-budget-'));const s=new Store(dir);
 try{
  const a=await Promise.all(Array.from({length:20},()=>reserveInferenceAttempt(s,'alice','2026-11-23')));assert.equal(a.filter(Boolean).length,10);
  for(const u of ['bob','carol','dan'])for(let i=0;i<10;i++)assert.equal(await reserveInferenceAttempt(s,u,'2026-11-23'),true);
  assert.equal(await reserveInferenceAttempt(s,'eve','2026-11-23'),false);assert.equal(await reserveInferenceAttempt(s,'alice','2026-11-24'),true);
  assert.equal(s.get('budgets','inference-2026-11-23').count,40);
  assert.equal(s.findBy('budgets',{userId:'alice'}).length,2);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('PostgreSQL concurrent reservations cannot exceed owner attempt ceiling',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');const {PgStore}=await import('../src/pgStore.js');const db=new PGlite();
 try{const s=new PgStore((q,p)=>db.query(q,p),fn=>db.transaction(tx=>fn((q,p)=>tx.query(q,p))));await s.ensureSchema();
 const result=await Promise.all(Array.from({length:15},()=>reserveInferenceAttempt(s,'alice','2026-11-23')));assert.equal(result.filter(Boolean).length,10);assert.equal((await s.get('budgets','inference-2026-11-23')).count,10);
 }finally{await db.close();}
});
