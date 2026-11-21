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

test('audit chain verifies when untouched', () => {
  const audit = new AuditLog(fresh());
  audit.append('u1', 'a', { x: 1 });
  audit.append('u1', 'b', { y: 2 });
  audit.append('u2', 'c', {});
  const v = audit.verify();
  assert.equal(v.ok, true);
  assert.equal(v.count, 3);
});

test('tampering with an entry breaks verification', () => {
  const store = fresh();
  const audit = new AuditLog(store);
  audit.append('u1', 'a', { x: 1 });
  const second = audit.append('u1', 'b', { y: 2 });
  audit.append('u1', 'c', {});
  store.update('audit', second.id, { type: 'forged' });
  const v = audit.verify();
  assert.equal(v.ok, false);
  assert.equal(v.brokenAt, 2);
});

test('deleting a middle entry breaks the chain', () => {
  const store = fresh();
  const audit = new AuditLog(store);
  audit.append('u1', 'a', {});
  const second = audit.append('u1', 'b', {});
  audit.append('u1', 'c', {});
  store.remove('audit', (e) => e.id === second.id);
  assert.equal(audit.verify().ok, false);
});

test('secrets never enter the audit trail', () => {
  const audit = new AuditLog(fresh());
  audit.append('u1', 'google.connected', { refreshToken: 'super-secret-value', email: 'a@b.c' });
  const entries = audit.store.all('audit');
  assert.equal(entries[0].details.refreshToken, '[redacted]');
  assert.equal(entries[0].details.email, 'a@b.c');
});
