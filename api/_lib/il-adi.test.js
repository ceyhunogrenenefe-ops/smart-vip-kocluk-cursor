import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';
const { ilAdi, ILLER } = await import('./il-adi.js');
const { publicCardFromSnapshot, publicDetailFromSnapshot } = await import('./teacher-profile.js');
const { profilePatchFromApplication } = await import('./teacher-application-import.js');

const ADRES = 'Gizli Mah. Saklı Cad. Ankara Apt. No: 12 Selçuklu / KONYA';

test('ilAdi: serbest metinden yalnız il adı çıkar', () => {
  assert.equal(ILLER.length, 81);
  for (const [konum, il] of [
    [ADRES, 'Konya'], ['İstanbul Küçükçekmece', 'İstanbul'], ['ISTANBUL', 'İstanbul'], ['çanakkale', 'Çanakkale'],
    ['Aydın Sokak No 4', null], ['Deneme Sitesi A Blok 7', null], ['Online', null], ['', null], [null, null]
  ]) assert.equal(ilAdi(konum), il, String(konum));
});

test('herkese açık öğretmen yanıtı açık adres içermez', () => {
  const row = { slug: 'x', status: 'published', is_active: true, published_snapshot: { display_name: 'Örnek', city: ADRES } };
  assert.equal(publicDetailFromSnapshot(row).city, 'Konya');
  for (const y of [publicDetailFromSnapshot(row), publicCardFromSnapshot(row)]) assert.doesNotMatch(JSON.stringify(y), /Gizli|Saklı|Selçuklu/);
  assert.equal(publicDetailFromSnapshot({ ...row, published_snapshot: { city: 'Deneme Sitesi 7' } }).city, null);
});

test('başvurudaki adres profile yalnız il olarak geçer', () => {
  const p = profilePatchFromApplication({ first_name: 'A', last_name: 'B', branch: 'Fizik', full_bio: 'Metin', address_text: ADRES });
  assert.equal(p.city, 'Konya');
  assert.doesNotMatch(JSON.stringify(p), /Gizli|Saklı|Selçuklu/);
});
