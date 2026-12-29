import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cevapVerdiMi,
  gecikmeDakika,
  takipMesajiAnahtari,
  takipMesajiMetni,
  zamaniGeldiMi
} from './ig-takip-mesaji.js';

const PDF = 'https://drive.google.com/file/d/YENI456/view?usp=sharing';
const A = {
  id: 'a1',
  followup_enabled: true,
  followup_delay_minutes: 180,
  followup_text: 'Merhaba {{username}} 👋 Son 3 denemeni WhatsApp\'tan gönder: https://wa.me/905061877494\nPDF: {{pdf}}',
  dm_text: 'PDF: ' + PDF + '\nWhatsApp: https://wa.me/905061877494'
};
const SIMDI = Date.parse('2026-12-15T12:00:00Z');
const log = (ek = {}) => ({
  automation_id: 'a1',
  ig_user_id: 'u1',
  username: 'ali',
  dm_status: 'sent',
  created_at: '2026-12-15T07:50:00Z',
  follow_checked_at: '2026-12-15T08:00:00Z',
  ...ek
});

describe('ig-takip-mesaji — ne zaman gider', () => {
  it('PDF\'ten 3 saat sonra, 23 saat dolmadan gider', () => {
    assert.equal(zamaniGeldiMi(log(), A, SIMDI), true);
  });
  it('süre dolmadan gitmez', () => {
    assert.equal(zamaniGeldiMi(log({ follow_checked_at: '2026-12-15T10:00:00Z' }), A, SIMDI), false);
  });
  it('23 saati geçen kişiye gitmez (Meta penceresi)', () => {
    assert.equal(
      zamaniGeldiMi(log({ created_at: '2026-12-14T11:00:00Z', follow_checked_at: '2026-12-14T12:30:00Z' }), A, SIMDI),
      false
    );
  });
  it('kapalı otomasyonda, başarısız PDF\'te veya başka otomasyonda gitmez', () => {
    assert.equal(zamaniGeldiMi(log(), { ...A, followup_enabled: false }, SIMDI), false);
    assert.equal(zamaniGeldiMi(log({ dm_status: 'failed' }), A, SIMDI), false);
    assert.equal(zamaniGeldiMi(log({ automation_id: 'b2' }), A, SIMDI), false);
  });
  it('yalnız davet almış, PDF\'i almamış kişiye gitmez; PDF alınca gider', () => {
    for (const s of ['invite_sent', 'user_claimed', 'unverified', 'unsupported', 'failed']) {
      assert.equal(zamaniGeldiMi(log({ follow_state: s }), A, SIMDI), false);
    }
    assert.equal(zamaniGeldiMi(log({ follow_state: 'pdf_sent' }), A, SIMDI), true);
    assert.equal(zamaniGeldiMi(log({ follow_state: null }), A, SIMDI), true);
  });
  it('takip kapısı yoksa yorum zamanı esas alınır', () => {
    assert.equal(zamaniGeldiMi(log({ follow_checked_at: null }), A, SIMDI), true);
  });
  it('gecikme 15–1200 dakika arasına sıkıştırılır, boşsa 180', () => {
    assert.equal(gecikmeDakika({ followup_delay_minutes: 1 }), 15);
    assert.equal(gecikmeDakika({ followup_delay_minutes: 5000 }), 1200);
    assert.equal(gecikmeDakika({}), 180);
  });
});

describe('ig-takip-mesaji — cevap ve metin', () => {
  it('PDF\'ten sonra yazan kişiye gitmez; "Takip Ettim" basışı cevap sayılmaz', () => {
    assert.equal(cevapVerdiMi(log(), '2026-12-15T09:30:00Z'), true);
    assert.equal(cevapVerdiMi(log(), '2026-12-15T08:00:30Z'), false);
    assert.equal(cevapVerdiMi(log(), null), false);
  });
  it('metin: kullanıcı adı ve PDF bağlantısı doldurulur', () => {
    const m = takipMesajiMetni(A, log());
    assert.ok(m.startsWith('Merhaba @ali'));
    assert.ok(m.endsWith(PDF));
    assert.ok(!m.includes('{{'));
  });
  it('metin boşsa, {{pdf}} isteyip PDF yoksa ya da 1000 karakteri aşarsa gönderilmez', () => {
    assert.equal(takipMesajiMetni({ ...A, followup_text: '  ' }, log()), '');
    assert.equal(takipMesajiMetni({ ...A, dm_text: 'bağlantısız' }, log()), '');
    assert.equal(takipMesajiMetni({ ...A, followup_text: 'x'.repeat(1001) }, log()), '');
  });
  it('anahtar otomasyon + kişi başına tekil', () => {
    assert.equal(takipMesajiAnahtari('a1', 'u1'), 'followup:a1:u1');
  });
});
