import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { AuditLog } from '../src/audit.js';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-audit-'));
  return new Store(dir);
}

test('audit chain verifies when untouched', async () => {
  const audit = new AuditLog(fresh());
  await audit.append('u1', 'a', { x: 1 });
  await audit.append('u1', 'b', { y: 2 });
  await audit.append('u2', 'c', {});
  const v = await audit.verify();
  assert.equal(v.ok, true);
  assert.equal(v.count, 3);
});

test('tampering with an entry breaks verification', async () => {
  const store = fresh();
  const audit = new AuditLog(store);
  await audit.append('u1', 'a', { x: 1 });
  const second = await audit.append('u1', 'b', { y: 2 });
  await audit.append('u1', 'c', {});
  store.update('audit', second.id, { type: 'forged' });
  const v = await audit.verify();
  assert.equal(v.ok, false);
  assert.equal(v.brokenAt, 2);
});

test('deleting a middle entry breaks the chain', async () => {
  const store = fresh();
  const audit = new AuditLog(store);
  await audit.append('u1', 'a', {});
  const second = await audit.append('u1', 'b', {});
  await audit.append('u1', 'c', {});
  store.remove('audit', (e) => e.id === second.id);
  assert.equal((await audit.verify()).ok, false);
});

test('secrets never enter the audit trail', async () => {
  const audit = new AuditLog(fresh());
  await audit.append('u1', 'google.connected', { refreshToken: 'super-secret-value', email: 'a@b.c' });
  const entries = audit.store.all('audit');
  assert.equal(entries[0].details.refreshToken, '[redacted]');
  assert.equal(entries[0].details.email, 'a@b.c');
});
test('audit details redact nested secret fields and bound deeply nested/large input',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nl-audit-nested-'));const store=new Store(dir);const audit=new AuditLog(store);try{
 const row=await audit.append('u','test',{nested:{accessToken:'synthetic-sensitive-token',cookie:'synthetic-cookie',visible:'ok'},array:[{password:'synthetic-password'}],long:'x'.repeat(1000),deep:{a:{b:{c:{d:{e:{secret:'synthetic-deep'}}}}}}});const text=JSON.stringify(row);for(const value of ['synthetic-sensitive-token','synthetic-cookie','synthetic-password','synthetic-deep'])assert.ok(!text.includes(value));assert.equal(row.details.long.length,500);assert.equal(row.details.nested.visible,'ok');assert.equal((await audit.verify()).ok,true);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
