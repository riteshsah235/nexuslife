// Scratch-only encryption migration rehearsal. Needs SCRATCH_URL (a throwaway restored database, sslmode=verify-full) and REHEARSAL_ENV_FILE (decrypted env backup with MASTER_KEY). Never point at production.
// Scratch rehearsal only. Prints counts and pass/fail, never keys or content.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
const R=new URL('../src/',import.meta.url).pathname;
const {connectPgStore}=await import(R+'pgStore.js');
const {CryptoBox}=await import(R+'cryptoBox.js');
const {MaintenanceGate}=await import(R+'maintenanceGate.js');
const {inventoryEncryptionReadiness}=await import(R+'encryptionReadiness.js');
const {advanceEncryptedMigration}=await import(R+'encryptedMigrationCoordinator.js');
const {EncryptedWorkspaceStore,verifyEncryptedWorkspace}=await import(R+'encryptedWorkspaceStore.js');
const env=Object.fromEntries(fs.readFileSync(process.env.REHEARSAL_ENV_FILE,'utf8').split('\n').filter(l=>l.includes('=')).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).replace(/^"|"$/g,'')]));
const workspace=new CryptoBox(env.MASTER_KEY), retention=new CryptoBox(crypto.randomBytes(32).toString('hex')); // retention key is throwaway
const raw=await connectPgStore(process.env.SCRATCH_URL);
const out={};
const counts=async()=>{const c={};for(const n of ['users','connections','events','runs','approvals','actions','audit','memories','calendar','sessions','jobs'])c[n]=(await raw.all(n)).length;return c;};
out.countsBefore=await counts();
const before={};for(const n of ['events','runs','approvals','actions','audit'])before[n]=await raw.all(n);
const gate=new MaintenanceGate(raw);
const p=await gate.pause(); out.paused=p.phase;
const inv0=await inventoryEncryptionReadiness(raw,workspace,retention,{generation:p.generation});
const pick=i=>({keys:i.keys,auditValid:i.auditValid,readable:i.readable,collections:Object.fromEntries(Object.entries(i.collections).filter(([,v])=>v.rows).map(([k,v])=>[k,{rows:v.rows,encrypted:v.encrypted,plaintext:v.plaintext,unreadable:v.unreadable}]))});
out.inventoryBefore=pick(inv0);
let res,steps=0;for(;steps<200;steps++){res=await advanceEncryptedMigration(raw,workspace,retention,{id:'workspace-rehearsal',generation:p.generation,batchSize:25});if(res.complete)break;}
out.migration={complete:res.complete,steps:steps+1,verified:res.verification?.consistentSnapshot===true,audit:res.verification?.audit};
const inv1=await inventoryEncryptionReadiness(raw,workspace,retention,{generation:p.generation});
out.inventoryAfter=pick(inv1);
const codec=new EncryptedWorkspaceStore(raw,workspace,retention);
const rt={};for(const n of Object.keys(before)){const now=await codec.all(n);const a=JSON.stringify([...before[n]].sort((x,y)=>String(x.id).localeCompare(String(y.id))));const b=JSON.stringify([...now].sort((x,y)=>String(x.id).localeCompare(String(y.id))));rt[n]={rows:now.length,identicalAfterDecrypt:a===b};}
out.roundTrip=rt;
const stored=JSON.stringify(await raw.all('events'));out.plaintextLeakInStoredEvents=before.events.some(e=>e.subject&&stored.includes(JSON.stringify(e.subject).slice(1,-1)));
out.rawEventsAllEnveloped=(await raw.all('events')).every(e=>e.contentEnvelope);
out.verifyAgain=(await verifyEncryptedWorkspace(raw,workspace,retention,{requireEncrypted:true})).audit;
const again=await advanceEncryptedMigration(raw,workspace,retention,{id:'workspace-rehearsal',generation:p.generation,batchSize:25});out.rerunComplete=again.complete;
out.countsAfter=await counts();
out.wrongKeyFails=await (async()=>{try{await new EncryptedWorkspaceStore(raw,new CryptoBox('0'.repeat(64)),retention).all('events');return false;}catch{return true;}})();
await gate.resume(p.generation);out.resumedPhase=(await gate.state()).phase;
console.log(JSON.stringify(out,null,1));process.exit(0);
