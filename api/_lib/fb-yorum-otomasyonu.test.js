import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  fbDavetMesaji,
  fbMetni,
  fbOtomasyonuBul,
  fbTakipButonunuIsle,
  fbTakipYuku,
  fbTakipYukunuCoz,
  geciciHataMi,
  geciciHataNotu,
  gonderilecekSiniflar,
  gonderimDurmali,
  islenecekFbYorumu,
  yenidenDenemeNo,
  yorumdakiSiniflar
} from './fb-yorum-otomasyonu.js';

const A = { id: 'a', media_id: '1_2', keywords: ['pdf', 'sınıf'], match_whole_word: false, is_active: true, dm_text: 'Kitaplar:\n{{kitaplar}}\nKamp' };
const degisim = (ek = {}) => ({
  field: 'feed',
  value: { item: 'comment', verb: 'add', comment_id: '2_9', post_id: '1_2', parent_id: '1_2', message: 'PDF 6. Sınıf', from: { id: 'u', name: 'Ali' }, ...ek }
});

describe('fb-yorum-otomasyonu', () => {
  it('sınıfları yorumdan okur', () => {
    assert.deepEqual(yorumdakiSiniflar('Pdf7 ve 9 .sınıf'), [7, 9]);
    assert.deepEqual(yorumdakiSiniflar('PDF 8. Sınıf ve 11. Sınıf'), [8, 11]);
    assert.deepEqual(yorumdakiSiniflar('Pdf 68.sınıf'), []);
    assert.deepEqual(yorumdakiSiniflar('PDF'), []);
  });
  it('sayfanın yorumu, yanıtlar ve düzenlemeler işlenmez', () => {
    assert.equal(islenecekFbYorumu(degisim()).pageId, '1');
    assert.equal(islenecekFbYorumu(degisim({ from: { id: '1' } })), null);
    assert.equal(islenecekFbYorumu(degisim({ parent_id: '2_5' })), null);
    assert.equal(islenecekFbYorumu(degisim({ verb: 'edited' })), null);
  });
  it('doğru gönderide PDF isteyen eşleşir, övgü eşleşmez', () => {
    const y = (message, ek) => islenecekFbYorumu(degisim({ message, ...ek }));
    assert.equal(fbOtomasyonuBul([A], y('Pdf6'))?.id, 'a');
    assert.equal(fbOtomasyonuBul([A], y('7'))?.id, 'a');
    assert.equal(fbOtomasyonuBul([A], y('Mükemmel hizmet')), null);
    assert.equal(fbOtomasyonuBul([A], y('Pdf 6', { post_id: '1_3', parent_id: '1_3' })), null);
  });
  it('metin istenen kitapları içerir, sınıf yoksa hepsi', () => {
    const m = fbMetni(A, [6]);
    assert.ok(m.includes('/6-sinif-') && !m.includes('/7-sinif-') && !m.includes('{{'));
    assert.equal(fbMetni(A, []).split('.pdf').length - 1, 7);
    assert.equal(fbMetni({ dm_text: 'x'.repeat(2001) }, []), '');
  });
  it('telafide özür selamdan sonra bir kez yazılır, yeni yorumda yazılmaz', () => {
    const o = { ...A, dm_text: 'Merhaba! 👋 Kitabınız hazır:\n{{kitaplar}}' };
    const m = fbMetni(o, [6], { gecikti: true });
    assert.ok(m.startsWith('Merhaba! 👋 Yorumunuza geç'));
    assert.equal(m.split('Merhaba').length, 2);
    assert.ok(m.includes('özür dileriz') && m.includes('Kitabınız hazır'));
    assert.ok(!fbMetni(o, [6]).includes('özür'));
  });
  it('aynı kitap ikinci kez gitmez, yeni sınıf gider', () => {
    assert.deepEqual(gonderilecekSiniflar([6], [], true), [6]);
    assert.equal(gonderilecekSiniflar([6], ['6'], true), null);
    assert.deepEqual(gonderilecekSiniflar([6, 9], ['6'], true), [9]);
    assert.equal(gonderilecekSiniflar([6], ['hepsi'], true), null);
    assert.equal(gonderilecekSiniflar([], ['ANALİZ'], false), null);
  });
  it('izin / sınır hatası gönderimi durdurur, kişiye özgü hata durdurmaz', () => {
    assert.equal(gonderimDurmali({ metaCode: 200 }), true);
    assert.equal(gonderimDurmali({ metaCode: 4 }), true);
    assert.equal(gonderimDurmali({ metaCode: 10900 }), false);
  });
  it('fizik senaryo: yalnız 9-11, sınıf yoksa üçü birden', () => {
    const f = { ...A, dm_text: 'Merhaba!\n{{fizik_senaryo}}' };
    assert.deepEqual(yorumdakiSiniflar('Pdf 6 ve 10', [9, 10, 11]), [10]);
    const m = fbMetni(f, [10]);
    assert.ok(m.includes('/10-sinif-fizik-5-senaryo-35-soru.pdf') && m.includes('/10-sinif-fizik') && !m.includes('{{'));
    assert.equal(fbMetni(f, []).split('.pdf').length - 1, 3);
    const y = islenecekFbYorumu(degisim({ message: '10' }));
    assert.equal(fbOtomasyonuBul([f], y)?.id, 'a');
  });
  it('takip daveti: PDF bağlantısı içermez, buton sınıfı ve yorumu taşır', () => {
    const p = fbDavetMesaji({ ...A, id: 'x-1' }, [9, 10], '2_9').attachment.payload;
    assert.ok(!/https?:/.test(p.text) && p.text.length <= 640);
    assert.ok(p.buttons[0].title.length <= 20);
    assert.deepEqual(fbTakipYukunuCoz(p.buttons[0].payload), { automationId: 'x-1', siniflar: [9, 10], commentId: '2_9' });
    assert.deepEqual(fbTakipYukunuCoz(fbTakipYuku('x-1', [], '2_9')).siniflar, []);
    assert.equal(fbTakipYukunuCoz('ig_follow_gate:x:claim'), null);
  });
  it('anlık Meta hatası artan aralıklarla en çok 3 kez yeniden denenir', () => {
    const t = Date.parse('2027-01-02T10:00:00Z');
    const dk = 60 * 1000;
    const k = (dm_error, ek) => ({ dm_status: 'failed', dm_error, created_at: new Date(t).toISOString(), ...ek });
    assert.ok(geciciHataMi({ metaCode: 1 }) && geciciHataMi({ metaCode: 2 }));
    assert.ok(!geciciHataMi({ metaCode: 100 }) && !geciciHataMi({}));
    const eski = k("Please reduce the amount of data you're asking for, then retry your request");
    assert.equal(yenidenDenemeNo(eski, t + 9 * dk), 0);
    assert.equal(yenidenDenemeNo(eski, t + 10 * dk), 2);
    assert.equal(yenidenDenemeNo({ ...eski, dm_status: 'sent' }, t + 10 * dk), 0);
    assert.equal(yenidenDenemeNo(k(geciciHataNotu(2, 'x', t)), t + 59 * dk), 0);
    assert.equal(yenidenDenemeNo(k(geciciHataNotu(2, 'x', t)), t + 60 * dk), 3);
    assert.equal(yenidenDenemeNo(k(geciciHataNotu(3, 'x', t)), t + 360 * dk), 4);
    assert.equal(yenidenDenemeNo(k(geciciHataNotu(4, 'x', t)), t + 9999 * dk), 0);
    assert.equal(yenidenDenemeNo(k('This user cant reply to this activity'), t + 9999 * dk), 0);
  });
  it('geciken davette özür selamdan sonra bir kez yazılır', () => {
    const o = { id: 'a', follow_invite_text: 'Merhaba! 👋 Kitabınız hazır.' };
    const metin = (ek) => fbDavetMesaji(o, [6], '2_9', ek).attachment.payload.text;
    assert.ok(metin({ gecikti: true }).startsWith('Merhaba! 👋 Yorumunuza geç'));
    assert.equal(metin({ gecikti: true }).split('Merhaba').length, 2);
    assert.equal(metin(), 'Merhaba! 👋 Kitabınız hazır.');
  });
  it('takip butonu olmayan mesaj otomasyona girmez', async () => {
    assert.deepEqual(await fbTakipButonunuIsle({ payload: null, text: 'Fiyat nedir?', senderId: 'u' }), { handled: false });
    assert.deepEqual(await fbTakipButonunuIsle({ payload: 'baska', text: 'x', senderId: 'u' }), { handled: false });
  });
});
