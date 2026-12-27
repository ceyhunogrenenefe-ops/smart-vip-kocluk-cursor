import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { repairDeviceSignature } from './device-signature.js';

// Testte açık ve özel anahtar aynı: imza = HMAC
const mac = (k, m) => createHmac('sha512', k).update(m).digest();
const curve = { sign: mac, verify: (k, m, s) => mac(k, m).equals(Buffer.from(s)) };
const K = Buffer.alloc(32, 7);
const details = Buffer.from('ayrinti');
const ask = Buffer.alloc(32, 9);
const signWith = (prefix) => mac(K, Buffer.concat([Buffer.from(prefix), details, K, ask]));
const creds = (sig, enc = (b) => b) => ({
  signedIdentityKey: { private: K, public: K },
  account: { details: enc(details), accountSignatureKey: enc(ask), accountSignature: 'x', deviceSignature: enc(sig) },
});

test('yanlış önekli imza yenilenir', () => {
  const c = creds(signWith([6, 6]));
  assert.equal(repairDeviceSignature(c, curve), true);
  assert.ok(Buffer.from(c.account.deviceSignature).equals(signWith([6, 1])));
  assert.equal(c.account.accountSignature, 'x');
  assert.equal(repairDeviceSignature(c, curve), false, 'ikinci kez dokunulmaz');
});

test('diskten base64 metin olarak gelen imza aynı biçimde yazılır', () => {
  const c = creds(signWith([6, 6]), (b) => Buffer.from(b).toString('base64'));
  assert.equal(repairDeviceSignature(c, curve), true);
  assert.equal(c.account.deviceSignature, signWith([6, 1]).toString('base64'));
});

test('doğru, tanınmayan ya da eksik imzaya dokunulmaz', () => {
  for (const sig of [signWith([6, 1]), Buffer.alloc(64, 1)]) {
    const c = creds(sig);
    assert.equal(repairDeviceSignature(c, curve), false);
    assert.ok(Buffer.from(c.account.deviceSignature).equals(sig));
  }
  assert.equal(repairDeviceSignature({}, curve), false);
  assert.equal(repairDeviceSignature({ account: null }, curve), false);
});
