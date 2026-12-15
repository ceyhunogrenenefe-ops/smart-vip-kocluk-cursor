import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { adayMi, guncellemeAnahtari, guncellemeMetni } from './ig-guncel-pdf.js';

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
