import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  fbMetni,
  fbOtomasyonuBul,
  gonderilecekSiniflar,
  gonderimDurmali,
  islenecekFbYorumu,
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
});
