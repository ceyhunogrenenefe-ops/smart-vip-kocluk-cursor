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

import { backlogName, backlogPhone, buildBacklogMessage } from './crm-ad-teacher-routes.js';

test('geçmiş liste: gizli numara, kesin kayıt ve olumsuz çıkarılır; sıra tarihe göre', () => {
  const rows = [
    { created_at: '2026-12-05T09:00:00Z', name: 'İmren Sarıkaya', phone_raw: '905304127725', grade_program: 'grade_9', stage: 'offer_sent' },
    { created_at: '2026-11-30T07:29:00Z', name: 'Emine Akçay', phone_raw: '905432143432', grade_program: 'grade_6', stage: 'considering' },
    { created_at: '2026-12-03T12:15:00Z', name: 'Ahmet', phone_raw: '905354912336', grade_program: 'private_lesson', stage: 'confirmed' },
    { created_at: '2026-12-13T05:22:00Z', name: 'Suzy', phone_raw: '905555200205', stage: 'lost' },
    { created_at: '2026-12-07T08:11:00Z', name: 'Yolcu', phone_raw: 'TR.1689472966207773', stage: null },
    { created_at: '2026-12-06T08:53:00Z', name: '🔵💙🔴', phone_raw: '905352684561', grade_program: 'private_lesson', stage: 'no_response' }
  ];
  const m = buildBacklogMessage({ teacherName: 'Merve Yurdakul', adLabel: 'Matematik reklamı', rows });
  assert.equal(m.count, 3);
  assert.equal(m.skipped_closed, 2);
  assert.equal(m.skipped_no_phone, 1);
  const lines = m.text.split('\n');
  assert.equal(lines[0], 'Merve Hocam, merhaba.');
  assert.match(m.text, /30\.11 – 06\.12 arasında/);
  assert.equal(lines[3], '1. Emine Akçay – 0543 214 34 32 – 6. sınıf – Veli düşünüyor (30.11)');
  assert.equal(lines[4], '2. İmren Sarıkaya – 0530 412 77 25 – 9. sınıf – Fiyat verildi (05.12)');
  assert.equal(lines[5], '3. İsimsiz – 0535 268 45 61 – Cevap vermiyor (06.12)');
  assert.doesNotMatch(m.text, /Ahmet|Suzy|Yolcu/);
});

test('geçmiş liste yardımcıları', () => {
  assert.equal(backlogPhone('905432143432'), '0543 214 34 32');
  assert.equal(backlogPhone('05432143432'), '0543 214 34 32');
  assert.equal(backlogPhone('TR.1689472966207773'), '');
  assert.equal(backlogPhone('1198859226016370'), '');
  assert.equal(backlogName('yigithatice1985@gmail.com'), 'İsimsiz');
  assert.equal(backlogName('...'), 'İsimsiz');
  assert.equal(backlogName('Sevgi'), 'Sevgi');
});

import { parseAdTeacherKey } from './crm-ad-teacher-routes.js';
import { phoneKey, sameNumberCandidates } from './crm-gateway-send.js';

test('kaçanlar listesi: gizli numara CRM bağlantısıyla yazılır, olumsuz çıkarılır', () => {
  const rows = [
    { created_at: '2026-12-22T03:15:00Z', name: '𝐸𝒹𝒶 𝒶𝓈𝓁𝒶𝓃', phone_raw: '905320649783', stage: 'new_lead', conversation_id: 'c1' },
    { created_at: '2026-12-25T20:49:00Z', name: 'Fatma', phone_raw: 'TR.1210607144753090', conversation_id: 'c2' },
    { created_at: '2026-12-26T14:52:00Z', name: 'Olcan', phone_raw: '905373365821', stage: 'lost', conversation_id: 'c3' }
  ];
  const m = buildBacklogMessage({ teacherName: 'Merve Yurdakul', adLabel: 'Matematik reklamı', rows, missed: true });
  assert.equal(m.count, 2);
  assert.equal(m.skipped_closed, 1);
  assert.equal(m.skipped_no_phone, 0);
  assert.match(m.text, /22\.12 – 25\.12 arasında yazan şu veliler size zamanında bildirilemedi/);
  assert.match(m.text, /1\. Eda aslan – 0532 064 97 83/);
  assert.match(m.text, /• Fatma \(25\.12\): https:\/\/www\.dersonlinevipkocluk\.com\/crm\/inbox\?c=c2/);
  assert.doesNotMatch(m.text, /Olcan/);
});

test('başarısız kayıt anahtarı çözülür', () => {
  assert.deepEqual(parseAdTeacherKey('ad_teacher:conv:abc-1:t1'), { kind: 'conv', id: 'abc-1' });
  assert.deepEqual(parseAdTeacherKey('ad_teacher:lead:l9:t1'), { kind: 'lead', id: 'l9' });
  assert.equal(parseAdTeacherKey('ad_teacher_assign:conv:abc'), null);
});

test('yedek oturum: yalnız aynı numara ve şu an bağlı olan', () => {
  const users = [
    { id: 'super', phone: '0501 371 53 02' },
    { id: 'tayyibe', phone: '+905013715302' },
    { id: 'kopuk', phone: '5013715302' },
    { id: 'baska', phone: '905060273509' },
    { id: 'bos', phone: null }
  ];
  const connectedIds = ['tayyibe', 'baska', 'bos'];
  assert.deepEqual(sameNumberCandidates({ primaryIds: ['super'], connectedIds, users }), [{ id: 'tayyibe', phone: '5013715302' }]);
  // Süper adminin numarası boşsa hiçbir hatta geçilmez
  assert.deepEqual(sameNumberCandidates({ primaryIds: ['bos'], connectedIds: ['baska', 'tayyibe'], users }), []);
  assert.equal(phoneKey('123'), '');
});
