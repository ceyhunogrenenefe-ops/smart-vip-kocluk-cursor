import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GUNCEL_PDF_KAMPANYALARI, adayMi, guncellemeAnahtari, guncellemeMetni } from './ig-guncel-pdf.js';

const K = {
  automationId: 'a1',
  eskiBagParcasi: 'ESKI123',
  bitis: '2099-01-01T00:00:00Z',
  mesaj: 'Merhaba {{username}} 👋 Son 3 denemeni gönder: https://wa.me/905061877494\nPDF: {{pdf}}'
};
const YENI = 'https://drive.google.com/file/d/YENI456/view?usp=sharing';
const SIMDI = Date.parse('2026-12-15T10:00:00Z');
const log = (ek = {}) => ({
  automation_id: 'a1',
  ig_user_id: 'u1',
  username: 'ali',
  dm_status: 'sent',
  sent_link: 'https://drive.google.com/file/d/ESKI123/view?usp=sharing',
  created_at: '2026-12-15T08:00:00Z',
  follow_checked_at: null,
  ...ek
});

describe('ig-guncel-pdf — kim güncel PDF alır', () => {
  it('eski PDF\'i son 23 saatte alan aday', () => {
    assert.equal(adayMi(log(), K, YENI, SIMDI), true);
  });
  it('23 saatten eski olan aday değil (Meta 24 saat penceresi)', () => {
    assert.equal(adayMi(log({ created_at: '2026-12-14T09:00:00Z' }), K, YENI, SIMDI), false);
  });
  it('buton basışı yeniyse eski yorum kaydı yine aday', () => {
    assert.equal(
      adayMi(log({ created_at: '2026-12-13T09:00:00Z', follow_checked_at: '2026-12-15T07:00:00Z' }), K, YENI, SIMDI),
      true
    );
  });
  it('yeni PDF\'i zaten alan, gönderimi başarısız olan veya başka otomasyon aday değil', () => {
    assert.equal(adayMi(log({ sent_link: YENI }), K, YENI, SIMDI), false);
    assert.equal(adayMi(log({ dm_status: 'failed' }), K, YENI, SIMDI), false);
    assert.equal(adayMi(log({ automation_id: 'b2' }), K, YENI, SIMDI), false);
    assert.equal(adayMi(log({ ig_user_id: '' }), K, YENI, SIMDI), false);
  });
});

describe('ig-guncel-pdf — metin ve tekillik', () => {
  it('kampanya mesajı: kullanıcı adı ve otomasyonun güncel PDF bağlantısı doldurulur', () => {
    const m = guncellemeMetni(K, 'Merhaba {{username}}\nPDF: ' + YENI + '\nWhatsApp: https://wa.me/1', log());
    assert.ok(m.startsWith('Merhaba @ali'));
    assert.ok(m.includes('Son 3 denemeni'));
    assert.ok(m.endsWith(YENI), 'PDF yeri otomasyondaki ilk bağlantı olmalı');
    assert.ok(!m.includes('{{'));
  });
  it('otomasyonda PDF bağlantısı yoksa hiçbir şey gönderilmez', () => {
    assert.equal(guncellemeMetni(K, '', log()), '');
    assert.equal(guncellemeMetni(K, 'bağlantısız metin', log()), '');
  });
  it('1000 karakteri aşan mesaj kesilmez, hiç gönderilmez', () => {
    assert.equal(guncellemeMetni({ ...K, mesaj: 'x'.repeat(1001) + ' {{pdf}}' }, YENI, log()), '');
  });
  it('anahtar kişi + yeni dosya başına tekil', () => {
    assert.equal(guncellemeAnahtari('a1', 'u1', YENI), 'pdf_update:a1:u1:YENI456');
    assert.notEqual(guncellemeAnahtari('a1', 'u1', YENI), guncellemeAnahtari('a1', 'u2', YENI));
  });
});

describe('ig-guncel-pdf — yazılı kitap kampanyası', () => {
  const kitap = GUNCEL_PDF_KAMPANYALARI.filter((k) => k.eskiBagParcasi.endsWith('/yazili-sorulari'));
  const YENI_KITAP = 'https://onlinevipdershane.com/assets/kitap/2026-2027/5-sinif-yaziliya-hazirlik-kitabi.pdf';
  it('yalnız site adresi gerçekten gitmiş kişi aday; takip davetinde bekleyen değil', () => {
    assert.equal(kitap.length, 2);
    for (const k of kitap) {
      const l = (follow_state) =>
        log({ automation_id: k.automationId, sent_link: 'https://onlinevipdershane.com/yazili-sorulari', follow_state });
      assert.equal(adayMi(l('pdf_sent'), k, YENI_KITAP, SIMDI), true);
      assert.equal(adayMi(l('invite_sent'), k, YENI_KITAP, SIMDI), false);
      assert.equal(adayMi(l('unverified'), k, YENI_KITAP, SIMDI), false);
      assert.equal(adayMi(l(null), k, YENI_KITAP, SIMDI), false);
    }
  });
  it('mesaj yenilendikten sonra butona basan kişi listeyi zaten almıştır, aday değil', () => {
    for (const k of kitap) {
      const l = log({
        automation_id: k.automationId,
        sent_link: 'https://onlinevipdershane.com/yazili-sorulari',
        follow_state: 'pdf_sent',
        follow_checked_at: '2026-12-28T16:30:00Z'
      });
      assert.equal(adayMi(l, k, YENI_KITAP, Date.parse('2026-12-28T17:00:00Z')), false);
    }
  });
  it('mesaj 1000 karakteri aşmaz ve yedi kitabın bağlantısı eksiksizdir', () => {
    const m = guncellemeMetni(kitap[0], YENI_KITAP, log());
    assert.ok(m && Buffer.byteLength(m) <= 1000);
    assert.equal((m.match(/-sinif-yaziliya-hazirlik-kitabi\.pdf/g) || []).length, 7);
  });
});

describe('ig-guncel-pdf — fizik 35 soruluk kitapçık', () => {
  const fizik = GUNCEL_PDF_KAMPANYALARI.filter((k) => k.eskiBagParcasi === '1-donem-2-yazili');
  const yeni = (s) => `https://onlinevipdershane.com/assets/kitap/2026-2027/${s}-sinif-fizik-5-senaryo-35-soru.pdf`;
  const ESKI_PDF = 'https://onlinevipdershane.com/x/9-sinif-fizik-1-donem-2-yazili-sorulari.pdf';
  const an = Date.parse('2027-01-01T15:00:00Z');
  const l = (k, ek) =>
    log({
      automation_id: k.automationId,
      sent_link: ESKI_PDF,
      follow_state: 'pdf_sent',
      created_at: '2027-01-01T13:30:00Z',
      follow_checked_at: '2027-01-01T13:36:56Z',
      ...ek
    });
  it('eski PDF gerçekten giden aday; bekleyen ve değişiklikten sonra basan değil', () => {
    assert.equal(fizik.length, 4);
    for (const k of fizik) {
      assert.equal(adayMi(l(k), k, yeni(9), an), true);
      assert.equal(adayMi(l(k, { follow_state: 'invite_sent' }), k, yeni(9), an), false);
      assert.equal(adayMi(l(k, { follow_checked_at: '2027-01-01T13:37:18Z' }), k, yeni(9), an), false);
      assert.equal(adayMi(l(k, { sent_link: yeni(9) }), k, yeni(9), an), false);
    }
  });
  it('sınıf yazana kendi sınıfı, yalnız PDF yazana üç sınıf gider', () => {
    assert.ok(guncellemeMetni(fizik[1], `Merhaba\n${yeni(10)}\nhttps://wa.me/1`, log()).endsWith(yeni(10)));
    const uc = guncellemeMetni(fizik[3], yeni(9), log());
    for (const s of [9, 10, 11]) assert.ok(uc.includes(yeni(s)));
  });
});
