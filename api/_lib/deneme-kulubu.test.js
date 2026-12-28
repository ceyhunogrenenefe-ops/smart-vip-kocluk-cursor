import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildParentCalendarMessage, buildParentLoginMessage, buildStaffMessage, CLUB_PRODUCTS, emailCandidates, gradeKey, isStaffQuietHour,
  matchStudent, mergeClubCalendar, normalizeClubDetails, sameName, shippingLine
} from './deneme-kulubu-kurallar.js';
import { clubColumnsMissing, runClubRegistration, sendParentMessages } from './deneme-kulubu-kayit.js';
import { isSiteClubOrder, siteClubOrderNotes, siteClubRef } from './commerce-site-deneme.js';
import { giftStudentNameFromNotes, isGiftOrder } from './commerce-gift.js';
import { extractSinifFromNotes, withSinifTag } from './commerce-order-sinif.js';

const form = (students) => ({
  address: { neighborhood: 'Sümer', line1: '1. Sk. No 3/11', district: 'Kocasinan', city: 'Kayseri' },
  students
});
const row = (students) => ({
  id: 'r1', merchant_oid: 'ZRT1', parent_name: 'Veli Deneme', phone: '0532 111 22 33',
  email: 'veli@example.com', package_title: 'Deneme', club_details: normalizeClubDetails(form(students))
});
const fakeDeps = (over = {}) => {
  const log = { orders: [], added: [], created: [] };
  return {
    log,
    loadCandidates: async () => [],
    createStudent: async (a) => { log.created.push(a); return { id: `yeni${log.created.length}`, email: a.row.email, warnings: [] }; },
    findClubClass: async (g) => ({ id: `c${g}`, name: `${g}.SINIF DENEME KULÜBÜ` }),
    addToClass: async (c, s) => { log.added.push([c, s]); },
    createOrder: async (a) => { log.orders.push(a); return { order_number: `VIP-${a.index}`, vendor_whatsapp: { ok: true } }; },
    ...over
  };
};

describe('deneme kulübü kuralları', () => {
  it('sınıf → satıcı eşlemesi kullanıcının onayladığı gibi', () => {
    for (const p of ['deneme4', 'deneme5', 'deneme6', 'deneme7', 'denemeLgs', 'deneme11', 'denemeYks']) assert.match(CLUB_PRODUCTS[p].vendor, /Yankı/);
    for (const p of ['deneme9', 'deneme10']) assert.match(CLUB_PRODUCTS[p].vendor, /Sıla/);
    assert.equal(CLUB_PRODUCTS.deneme3.offerId, null);
  });
  it('eksik form kabul edilmez', () => {
    assert.equal(normalizeClubDetails(null), null);
    assert.equal(normalizeClubDetails(form([{ product_id: 'deneme5', name: 'Adnan' }])), null);
    assert.equal(normalizeClubDetails(form([{ product_id: 'yazili', name: 'Adnan Kaya' }])), null);
    const f = form([{ product_id: 'deneme5', name: 'Adnan Kaya' }]);
    f.address.neighborhood = '';
    assert.equal(normalizeClubDetails(f), null);
  });
  it('isim ve sınıf karşılaştırması', () => {
    assert.ok(sameName('Adnan', 'ADNAN  SAĞIROĞLU'));
    assert.ok(sameName('İkra Elif Kılıçoğlu', 'ikra elif kılıçoğlu'));
    assert.ok(!sameName('Ali Zeyrek', 'Elif Nur Zeyrek'));
    assert.equal(gradeKey('8. Sınıf'), 'LGS');
    assert.equal(gradeKey('YKS-Sayısal'), 'YKS');
    assert.equal(gradeKey('10'), '10');
    assert.equal(shippingLine({ neighborhood: 'Sümer Mah.', line1: 'x' }), 'Sümer Mah. x');
  });
  it('öğrenci eşleştirme: emin değilse atamaz', () => {
    const c = (o) => ({ id: 'a', name: 'Ali Kaya', phone: null, parent_phone: '905321112233', class_level: '5', deleted_at: null, ...o });
    const m = (candidates, name = 'Ali Kaya', extra = {}) => matchStudent({ name, grade: '5', phones: ['05321112233'], candidates, ...extra }).kind;
    assert.equal(m([c()]), 'match');
    assert.equal(m([]), 'new');
    assert.equal(m([c({ deleted_at: 'x' })]), 'unsure');
    assert.equal(m([c(), c({ id: 'b' })]), 'unsure');
    assert.equal(m([c({ name: 'Mert Kaya' })]), 'unsure');
    assert.equal(m([c({ name: 'Mert Kaya', class_level: '7' })]), 'new');
    assert.equal(m([c({ parent_phone: '905550000000' })]), 'unsure');
    assert.equal(m([c({ name: 'Mert Kaya' })], 'Ali Kaya', { excludeIds: ['a'] }), 'new');
  });
  it('kardeşe ayrı ama aynı kutuya düşen e-posta', () => {
    assert.deepEqual(emailCandidates('Veli@Example.com', 'Ali Kaya').slice(0, 2), ['veli@example.com', 'veli+alikaya@example.com']);
  });
  it('gece saatleri', () => {
    assert.equal(isStaffQuietHour(Date.parse('2026-12-28T20:30:00Z')), true);
    assert.equal(isStaffQuietHour(Date.parse('2026-12-28T05:59:00Z')), true);
    assert.equal(isStaffQuietHour(Date.parse('2026-12-28T06:00:00Z')), false);
  });
  it('kolon yoksa anlaşılır', () => {
    assert.ok(clubColumnsMissing({ message: "Could not find the 'club_details' column" }));
    assert.ok(!clubColumnsMissing({ message: 'timeout' }));
  });
});

describe('site siparişi notu', () => {
  it('ad ve sınıf okunur, hediye sayılmaz', () => {
    const notes = withSinifTag(siteClubOrderNotes({ studentName: 'Ali Kaya', cargoNote: 'Kapıcıya · bırakın', ref: siteClubRef('ZRT1', 0) }), '6');
    assert.equal(giftStudentNameFromNotes(notes), 'Ali Kaya');
    assert.equal(extractSinifFromNotes(notes), '6');
    assert.ok(isSiteClubOrder({ notes }));
    assert.ok(!isGiftOrder({ notes, coupon_code: 'SITE-DENEME' }));
    assert.ok(!notes.includes(siteClubRef('ZRT1', 10)));
    assert.ok(!siteClubRef('ZRT1', 9).includes(siteClubRef('ZRT1', 0)));
  });
});

describe('kayıt akışı', () => {
  it('yeni öğrenci: kayıt + sipariş + sınıf', async () => {
    const deps = fakeDeps();
    const r = await runClubRegistration(row([{ product_id: 'deneme6', name: 'Ali Kaya' }]), deps);
    assert.deepEqual(deps.log.added, [['c6', 'yeni1']]);
    assert.equal(r.students[0].login_email, 'veli@example.com');
    assert.equal(r.students[0].class_id, 'c6');
    assert.equal(deps.log.orders[0].grade, '6');
    assert.equal(deps.log.orders[0].studentId, 'yeni1');
    const msg = buildStaffMessage(row([{ product_id: 'deneme6', name: 'Ali Kaya' }]), r);
    assert.match(msg, /Yankı Kitapevi/);
    assert.match(msg, /6\.SINIF DENEME KULÜBÜ/);
    assert.match(msg, /Lütfen kontrol ediniz/);
    assert.doesNotMatch(msg, /❌|⚠️/);
  });
  it('iki kardeş: iki ayrı sipariş', async () => {
    const deps = fakeDeps();
    await runClubRegistration(row([{ product_id: 'deneme5', name: 'Ali Kaya' }, { product_id: 'deneme9', name: 'Ece Kaya' }]), deps);
    assert.deepEqual(deps.log.orders.map((o) => o.index), [0, 1]);
    assert.notEqual(deps.log.orders[0].offerId, deps.log.orders[1].offerId);
  });
  it('stok biterse sınıf ataması yine yapılır, mesaj hatayı söyler', async () => {
    const deps = fakeDeps({ createOrder: async () => { throw new Error('yeterli stok yok'); } });
    const r = await runClubRegistration(row([{ product_id: 'deneme5', name: 'Ali Kaya' }]), deps);
    assert.equal(r.students[0].class_ok, true);
    assert.match(buildStaffMessage(row([{ product_id: 'deneme5', name: 'Ali Kaya' }]), r), /❌ Kitap siparişi verilemedi: yeterli stok yok/);
  });
  it('öğrenci belirsizse sipariş gider, atama yapılmaz', async () => {
    const deps = fakeDeps({ loadCandidates: async () => [{ id: 'x', name: 'Mert Kaya', parent_phone: '5321112233', class_level: '5' }] });
    const r = await runClubRegistration(row([{ product_id: 'deneme5', name: 'Ali Kaya' }]), deps);
    assert.equal(r.students[0].order_ok, true);
    assert.equal(r.students[0].class_ok, false);
    assert.equal(deps.log.created.length + deps.log.added.length, 0);
  });
  it('form bilgisi yoksa hiçbir işlem yapmaz', async () => {
    const deps = fakeDeps();
    const r = await runClubRegistration({ id: 'r', club_details: null }, deps);
    assert.ok(r.problem);
    assert.equal(deps.log.orders.length, 0);
  });
});

describe('veli mesajları', () => {
  const st = (o = {}) => ({ name: 'Ali Kaya', grade: '5', class_ok: true, class_id: 'c5', login_email: 'veli@example.com', ...o });
  const run = (students, send, calendar = async () => []) => {
    const out = [];
    const result = { students };
    return sendParentMessages(row([{ product_id: 'deneme5', name: 'Ali Kaya' }]), result, {
      send: async (p, m) => { const r = send(out.length); out.push([p, m]); return r; },
      calendar, persist: async () => {}, gap: async () => {}
    }).then((sent) => ({ sent, out, result }));
  };
  it('yeni öğrenciye e-posta ve geçici şifre, kayıtlı öğrenciye şifre yazılmaz', () => {
    const yeni = buildParentLoginMessage({ parent_name: 'Veli Deneme' }, st());
    assert.match(yeni, /veli@example\.com/);
    assert.match(yeni, /123456/);
    assert.match(yeni, /şifrenizi lütfen güncelleyiniz/);
    assert.match(yeni, /www\.dersonlinevipkocluk\.com/);
    assert.doesNotMatch(buildParentLoginMessage({}, st({ login_email: undefined })), /123456|Geçici/);
  });
  it('takvim: saat ders programından, iptal gün düşer, telafi sayılmaz, saat uydurulmaz', () => {
    const ders = (lesson_date, start_time, o = {}) => ({ lesson_date, start_time, subject: 'DENEME SINAVI', status: 'scheduled', ...o });
    const cal = mergeClubCalendar(
      [
        { exam_date: '2027-01-23', publisher: 'KR AKADEMİ(79153750)' },
        { exam_date: '2027-01-16', publisher: 'VİP YAYINLARI' },
        { exam_date: '2027-01-09', publisher: 'OKYANUS' }
      ],
      [ders('2027-01-16', '10:30:00'), ders('2027-01-09', '10:00:00', { status: 'cancelled' }), ders('2027-01-23', '12:00:00', { subject: 'DENEME SINAVI ( TELAFİ)' })]
    );
    assert.deepEqual(cal, [
      { date: '2027-01-16', time: '10:30', publisher: 'VİP YAYINLARI' },
      { date: '2027-01-23', time: null, publisher: 'KR AKADEMİ' }
    ]);
    const msg = buildParentCalendarMessage(st(), cal);
    assert.match(msg, /16 Ocak 2027 Cumartesi, \*10:30\* – VİP YAYINLARI/);
    assert.match(msg, /saati ayrıca bildirilecektir/);
  });
  it('önce giriş, sonra takvim; ikinci çalışmada tekrar gitmez', async () => {
    const a = await run([st()], () => ({ ok: true }));
    assert.equal(a.sent, 2);
    assert.match(a.out[0][1], /Geçici şifre/);
    assert.match(a.out[1][1], /Deneme Takvimi/);
    assert.equal((await run(a.result.students, () => ({ ok: true }))).sent, 0);
  });
  it('giriş gitmezse takvim gönderilmez, sonra kaldığı yerden sürer', async () => {
    const a = await run([st()], () => ({ ok: false, error: 'hat kopuk' }));
    assert.equal(a.out.length, 1);
    assert.match(buildStaffMessage({}, a.result), /tekrar deneyecek/);
    const b = await run(a.result.students, (i) => ({ ok: i === 0 }));
    assert.deepEqual(b.out.length, 2);
    const c = await run(b.result.students, () => ({ ok: true }));
    assert.equal(c.out.length, 1);
    assert.match(c.out[0][1], /Deneme Takvimi/);
  });
  it('sınıfa atanamayan öğrencinin velisine mesaj gitmez', async () => {
    assert.equal((await run([st({ class_ok: false })], () => ({ ok: true }))).out.length, 0);
  });
});
