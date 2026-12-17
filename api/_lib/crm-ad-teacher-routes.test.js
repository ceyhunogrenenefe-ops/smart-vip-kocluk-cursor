import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adInfoFromConversation,
  buildTeacherMessage,
  isAdTeacherQuietHour,
  pickRoutes,
  routeMatches,
  teacherSalutation,
  webTextOfLead
} from './crm-ad-teacher-routes.js';

const R = (o) => ({ is_active: true, created_at: '2026-12-17T09:00:00Z', ...o });

test('reklam kimliği birebir eşleşir', () => {
  const r = R({ match_type: 'ad_id', match_value: '52589908729631', teacher_user_id: 'merve' });
  assert.equal(routeMatches(r, { adId: '52589908729631' }), true);
  assert.equal(routeMatches(r, { adId: '5258990872963' }), false);
  assert.equal(routeMatches(r, { headline: '52589908729631' }), false);
});

test('başlık eşleşmesi büyük/küçük harf ve Türkçe harf duyarsız', () => {
  const r = R({ match_type: 'headline', match_value: 'matematikte birebir', teacher_user_id: 'merve' });
  assert.equal(routeMatches(r, { headline: 'MATEMATİKTE Birebir Özel Ders' }), true);
  assert.equal(routeMatches(r, { headline: 'Fizikte Birebir Online Özel Ders' }), false);
});

test('web formu sayfa adresinde geçen metinle eşleşir', () => {
  const r = R({ match_type: 'web', match_value: 'gad_campaignid=24574963358', teacher_user_id: 'ali' });
  const lead = {
    source: 'website_form_ad',
    notes: 'Kaynak: website_form_ad · Sayfa: https://onlinevipdershane.com/ozel-ders.html?gad_source=1&gad_campaignid=24574963358&gclid=x'
  };
  assert.equal(routeMatches(r, { webText: webTextOfLead(lead) }), true);
  // Web dışı kaynakta not metni eşleşmeye girmez
  assert.equal(webTextOfLead({ ...lead, source: 'whatsapp_inbound' }), '');
});

test('kural yalnız tanımlandıktan sonra gelen adaya uygulanır', () => {
  const r = R({ match_type: 'ad_id', match_value: '1', teacher_user_id: 'x' });
  assert.equal(routeMatches(r, { adId: '1', createdAt: '2026-12-17T08:59:00Z' }), false);
  assert.equal(routeMatches(r, { adId: '1', createdAt: '2026-12-17T09:01:00Z' }), true);
  assert.equal(routeMatches(r, { adId: '1' }), true);
});

test('kapalı kural eşleşmez, aynı öğretmen bir kez seçilir', () => {
  const routes = [
    R({ id: 'h', match_type: 'headline', match_value: 'Matematik', teacher_user_id: 'merve' }),
    R({ id: 'a', match_type: 'ad_id', match_value: '9', teacher_user_id: 'merve' }),
    R({ id: 'off', match_type: 'ad_id', match_value: '9', teacher_user_id: 'ali', is_active: false })
  ];
  const hits = pickRoutes(routes, { adId: '9', headline: 'Matematikte Birebir' });
  assert.deepEqual(
    hits.map((r) => r.id),
    ['a']
  );
});

test('sohbetten reklam bilgisi', () => {
  assert.deepEqual(adInfoFromConversation({ ad_source_data: { ad_id: '5', headline: 'X' } }), {
    adId: '5',
    headline: 'X',
    isAd: true
  });
  assert.equal(adInfoFromConversation({ ad_source_data: {} }).isAd, false);
  assert.equal(adInfoFromConversation({}).isAd, false);
});

test('öğretmen hitabı', () => {
  assert.equal(teacherSalutation('MERVE YURDAKUL'), 'Merve Hocam');
  assert.equal(teacherSalutation('ali aslan'), 'Ali Hocam');
  assert.equal(teacherSalutation(''), 'Hocam');
});

test('öğretmen mesajı aday bilgisini ve CRM çağrısını içerir', () => {
  const text = buildTeacherMessage({
    teacherName: 'Merve Yurdakul',
    contactName: 'Ayşe Kaya',
    studentName: 'Ali Kaya',
    phone: '+905321234567',
    grade: '8. Sınıf',
    adLabel: 'Matematikte Birebir Özel Ders',
    channel: 'WhatsApp',
    snippet: 'Merhaba,\nbilgi alabilir miyim?',
    link: 'https://www.dersonlinevipkocluk.com/crm/inbox?c=1'
  });
  assert.match(text, /^Merve Hocam, merhaba\./);
  assert.match(text, /Özel ders isteyen bir öğrencimiz var/);
  assert.match(text, /CRM sistemine bilgiyi acil olarak giriniz/);
  assert.match(text, /Ayşe Kaya \(öğrenci: Ali Kaya\)/);
  assert.match(text, /0532 123 45 67/);
  assert.match(text, /Reklam: Matematikte Birebir Özel Ders \(WhatsApp\)/);
  assert.match(text, /"Merhaba, bilgi alabilir miyim\?"/);
  assert.match(text, /CRM: https:\/\/www\.dersonlinevipkocluk\.com\/crm\/inbox\?c=1$/);
  // CRM erişimi olmayan öğretmende bağlantı satırı yok
  assert.doesNotMatch(buildTeacherMessage({ teacherName: 'Ali', link: '' }), /CRM:/);
});

test('gece 23:00–08:00 bekletilir', () => {
  // İstanbul = UTC+3
  assert.equal(isAdTeacherQuietHour(Date.parse('2026-12-17T20:30:00Z')), true); // 23:30
  assert.equal(isAdTeacherQuietHour(Date.parse('2026-12-17T04:59:00Z')), true); // 07:59
  assert.equal(isAdTeacherQuietHour(Date.parse('2026-12-17T05:00:00Z')), false); // 08:00
  assert.equal(isAdTeacherQuietHour(Date.parse('2026-12-17T15:00:00Z')), false); // 18:00
});
