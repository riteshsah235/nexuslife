import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {CryptoBox} from '../src/cryptoBox.js';
import {verifyKeyRecovery} from '../scripts/recoveryCheck.mjs';

const key = crypto.randomBytes(32).toString('hex');
function fixture(masterKey) {
  const box = new CryptoBox(masterKey), dek = box.generateDek();
  return [
    {c: 'users', id: 'u1', d: {wrappedDek: box.wrapDek(dek)}},
    {c: 'connections', id: 'c1', d: {userId: 'u1', encAccessToken: box.encrypt(dek, 'a-token'), encRefreshToken: box.encrypt(dek, 'r-token')}},
  ];
}
test('the right key reads every user key and connection', () => {
  const r = verifyKeyRecovery(fixture(key), key);
  assert.equal(r.ok, true); assert.deepEqual(r.users, {total: 1, unwrapped: 1}); assert.deepEqual(r.connections, {total: 1, readable: 1});
});
test('a different key fails and is reported, not thrown', () => {
  const r = verifyKeyRecovery(fixture(key), crypto.randomBytes(32).toString('hex'));
  assert.equal(r.ok, false); assert.ok(r.unreadable >= 1);
});
test('a connection whose user key is missing is unreadable', () => {
  const rows = fixture(key).filter(r => r.c !== 'users');
  rows.push({c: 'users', id: 'other', d: {wrappedDek: fixture(key)[0].d.wrappedDek}});
  assert.equal(verifyKeyRecovery(rows, key).ok, false);
});
test('no users means not ok, and a short key is refused', () => {
  assert.equal(verifyKeyRecovery([], key).ok, false);
  assert.throws(() => verifyKeyRecovery([], 'abc'));
});
test('output has counts only, no key or token text', () => {
  const out = JSON.stringify(verifyKeyRecovery(fixture(key), key));
  assert.ok(!out.includes(key) && !out.includes('a-token') && !out.includes('u1'));
});
