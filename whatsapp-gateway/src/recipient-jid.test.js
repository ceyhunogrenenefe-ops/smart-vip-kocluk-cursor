import test from 'node:test';
import assert from 'node:assert/strict';
import { pickRecipientJid } from './recipient-jid.js';

const PN = '905000000000@s.whatsapp.net';

test('LID varsa numara yerine LID seçilir', () => {
  assert.equal(pickRecipientJid({ jid: PN, exists: true, lid: '123456789012345@lid' }, PN), '123456789012345@lid');
});

test('LID yoksa ya da biçimi bozuksa numara kalır', () => {
  for (const lid of [undefined, null, '', '@lid', 'abc@lid', PN]) {
    assert.equal(pickRecipientJid({ jid: PN, exists: true, lid }, PN), PN);
  }
});

test('cevapta adres yoksa yedek numara kullanılır', () => {
  assert.equal(pickRecipientJid({}, PN), PN);
  assert.equal(pickRecipientJid(null, PN), PN);
});
