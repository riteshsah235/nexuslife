import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { PgStore } from '../src/pgStore.js';

const db = new PGlite();
const query = (sql, params) => db.query(sql, params);
const transaction = work => db.transaction(tx => work((sql, params) => tx.query(sql, params)));
const store = new PgStore(query, transaction);
test.before(() => store.ensureSchema());
test.after(() => db.close());

test('actual Postgres engine preserves JSON payloads and insertion order', async () => {
  await store.insert('users', { id: 'u1', userId: 'owner', nested: { tags: ['one'] } });
  await store.insert('users', { id: 'u2', userId: 'other' });
  assert.deepEqual((await store.get('users', 'u1')).nested, { tags: ['one'] });
  assert.deepEqual((await store.all('users')).map(d => d.id), ['u1', 'u2']);
  assert.equal((await store.find('users', d => d.userId === 'owner')).length, 1);
});
test('transactional update, upsert and deduplication preserve existing ids', async () => {
  const first = await store.insertOnce('events', { externalId: 'mail-1', userId: 'owner' }, { id: 'e1', externalId: 'mail-1', userId: 'owner', n: 1 });
  const duplicate = await store.insertOnce('events', { externalId: 'mail-1', userId: 'owner' }, { id: 'e2', externalId: 'mail-1', userId: 'owner' });
  assert.equal(first[1], true);
  assert.equal(duplicate[1], false);
  assert.equal(duplicate[0].id, 'e1');
  await store.update('events', 'e1', d => ({ n: d.n + 1 }));
  assert.equal((await store.get('events', 'e1')).n, 2);
  await store.upsertBy('events', { externalId: 'mail-1' }, { id: 'replacement', label: 'updated' });
  assert.equal((await store.get('events', 'e1')).label, 'updated');
  assert.equal(await store.get('events', 'replacement'), null);
});
test('SQL values are parameters, not executable text', async () => {
  const odd = "x'; DROP TABLE documents; --";
  await store.insert(odd, { id: odd, value: odd });
  assert.equal((await store.get(odd, odd)).value, odd);
  assert.equal(await store.remove(odd, () => true), 1);
  assert.equal(await store.get(odd, odd), null);
  assert.ok(await store.get('users', 'u1'));
});

test('database data and wrapped user key survive closing and reopening the store', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { CryptoBox } = await import('../src/cryptoBox.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-pg-restart-'));
  const master = 'c'.repeat(64);
  const box = new CryptoBox(master);
  const dek = box.generateDek();
  let db1 = new PGlite(dir);
  let s = new PgStore((sql, params) => db1.query(sql, params));
  await s.ensureSchema();
  await s.insert('secrets', { id: 'one', wrapped: box.wrapDek(dek), encrypted: box.encrypt(dek, 'sample-refresh-token') });
  await db1.close();
  db1 = new PGlite(dir);
  s = new PgStore((sql, params) => db1.query(sql, params));
  const row = await s.get('secrets', 'one');
  const reopenedBox = new CryptoBox(master);
  assert.equal(reopenedBox.decrypt(reopenedBox.unwrapDek(row.wrapped), row.encrypted), 'sample-refresh-token');
  assert.throws(() => new CryptoBox('d'.repeat(64)).unwrapDek(row.wrapped));
  await db1.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('concurrent audit appends keep a single continuous hash chain', async () => {
  const { AuditLog } = await import('../src/audit.js');
  const audit = new AuditLog(store);
  await Promise.all(Array.from({ length: 16 }, (_, i) => audit.append('owner', 'test.concurrent', { i })));
  assert.deepEqual(await audit.verify(), { ok: true, count: 16 });
});

test('a failed multi-document transaction rolls back every write', async () => {
  await assert.rejects(() => store.mutate(async tx => {
    await tx.insert('rollback', { id: 'must-not-exist' });
    await tx.update('users', 'u1', { label: 'must-not-persist' });
    throw new Error('forced transaction failure');
  }), /forced/);
  assert.equal(await store.get('rollback', 'must-not-exist'), null);
  assert.equal((await store.get('users', 'u1')).label, undefined);
});

test('parallel approval requests cannot create two external drafts', async () => {
  const { executeApproval } = await import('../src/orchestrator.js');
  const { AuditLog } = await import('../src/audit.js');
  const audit = new AuditLog(store);
  await store.insert('connections', { id: 'active-owner', userId: 'owner', status: 'active' });
  await store.insert('approvals', { id: 'claim-once', runId: 'run-once', userId: 'owner', status: 'pending', actionType: 'draft.create', draft: { to: ['sample@example.org'], bodyText: 'Test payload' } });
  let calls = 0;
  const args = { store, audit, config: { mode: () => 'live' }, cardId: 'claim-once', approvedBy: 'owner', services: { createDraft: async () => { calls++; await new Promise(r => setTimeout(r, 20)); return { id: 'google-draft-1' }; } } };
  const results = await Promise.allSettled([executeApproval(args), executeApproval(args)]);
  assert.equal(calls, 1);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal((await store.get('approvals', 'claim-once')).status, 'executed');
  assert.equal((await audit.verify()).ok, true);
});

test('an uncertain Google result is recorded and never automatically retried', async () => {
  const { executeApproval } = await import('../src/orchestrator.js');
  const { AuditLog } = await import('../src/audit.js');
  const audit = new AuditLog(store);
  await store.insert('approvals', { id: 'uncertain-once', runId: 'uncertain-run', userId: 'owner', status: 'pending', actionType: 'draft.create', draft: { to: ['sample@example.org'], bodyText: 'Test payload' } });
  let calls = 0;
  const args = { store, audit, config: { mode: () => 'live' }, cardId: 'uncertain-once', approvedBy: 'owner', services: { createDraft: async () => { calls++; throw new Error('network timeout'); } } };
  await assert.rejects(() => executeApproval(args), /uncertain/);
  await assert.rejects(() => executeApproval(args), /already claimed/);
  assert.equal(calls, 1);
  assert.equal((await store.get('approvals', 'uncertain-once')).status, 'uncertain');
  assert.equal((await store.findOne('actions', a => a.approvalId === 'uncertain-once')).status, 'uncertain');
});

test('restart recovery quarantines in-flight writes for manual reconciliation', async () => {
  const { recoverInterruptedActions } = await import('../src/orchestrator.js');
  await store.insert('approvals', { id: 'interrupted', userId: 'owner', status: 'executing' });
  await store.insert('actions', { id: 'interrupted-action', approvalId: 'interrupted', userId: 'owner', status: 'executing' });
  assert.equal(await recoverInterruptedActions({ store }), 1);
  assert.equal((await store.get('actions', 'interrupted-action')).status, 'uncertain');
  assert.equal((await store.get('approvals', 'interrupted')).status, 'uncertain');
  assert.equal(await recoverInterruptedActions({ store }), 0);
});

test('indexed tenant lookup returns only matching owner and is parameterized',async()=>{
  await store.insert('tenant-tests',{id:'ta',userId:'tenant-a',value:'private-a'});
  await store.insert('tenant-tests',{id:'tb',userId:'tenant-b',value:'private-b'});
  assert.deepEqual((await store.findBy('tenant-tests',{userId:'tenant-a'})).map(d=>d.id),['ta']);
  assert.deepEqual(await store.findBy('tenant-tests',{userId:"x'; DROP TABLE documents; --"}),[]);
  assert.equal((await store.get('tenant-tests','tb')).value,'private-b');
});
