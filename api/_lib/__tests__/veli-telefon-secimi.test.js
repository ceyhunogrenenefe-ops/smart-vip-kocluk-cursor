import test from 'node:test';
import assert from 'node:assert/strict';
import { pickVeliPhone } from '../taksit-whatsapp-notify.js';

const almanSozlesme = { telefon: '1767938574', kayit_formu_json: { veli_tel: '1767938574' } };

test('Kullanıcı Yönetimi numarası (+49) sözleşmedeki eksik numaranın önüne geçer', () => {
  assert.equal(pickVeliPhone('+491767938574', almanSozlesme), '+491767938574');
});

test('öğrenci kartında veli telefonu yoksa sözleşmedeki numara kullanılır', () => {
  assert.equal(pickVeliPhone(null, { telefon: '05321234567' }), '+905321234567');
  assert.equal(pickVeliPhone('', { kayit_formu_json: { veli_tel: '4917664217402' } }), '+4917664217402');
});

test('Türk veli: kart numarası 05… olarak yazılmış olsa da +90 olur', () => {
  assert.equal(pickVeliPhone('0532 123 45 67', almanSozlesme), '+905321234567');
});
