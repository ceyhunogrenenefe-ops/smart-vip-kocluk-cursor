import test from 'node:test';
import assert from 'node:assert/strict';
import { isWhatsAppBsuid, metaRecipientField, normalizePhoneDigitsForMeta } from './phone-whatsapp.js';
import { toMetaWaContactId } from './crm-inbox.js';

test('BSUID tanınır, numara tanınmaz', () => {
  assert.equal(isWhatsAppBsuid('TR.1234567890123456'), true);
  assert.equal(isWhatsAppBsuid('US.ENT.abc123'), true);
  assert.equal(isWhatsAppBsuid('905061877494'), false);
  assert.equal(isWhatsAppBsuid('+905061877494'), false);
  assert.equal(isWhatsAppBsuid('TR.'), false);
});

test('BSUID asla rakamlarına ayrılıp telefona çevrilmez', () => {
  assert.equal(normalizePhoneDigitsForMeta('TR.1234567890123456'), 'TR.1234567890123456');
  assert.equal(toMetaWaContactId('TR.1234567890123456'), 'TR.1234567890123456');
  assert.equal(toMetaWaContactId('05061877494'), '905061877494');
});

test('Meta gönderiminde BSUID recipient, numara to alanına gider', () => {
  assert.deepEqual(metaRecipientField('TR.1234567890123456'), { recipient: 'TR.1234567890123456' });
  assert.deepEqual(metaRecipientField('905061877494'), { to: '905061877494' });
});
