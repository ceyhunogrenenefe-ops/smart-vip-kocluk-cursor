import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { sahteSupabase } from '../../scripts/sahte-supabase.mjs';
import { cevaplariTemizle, ogrenciyeAcik, puanla, yuklemeKaydi } from './soru-deposu.js';

const KURUM = '73323d75-eea1-4552-8bba-d50555423589';
const soru = (kod, o = {}) => ({
  kod, kume: 'x', sinav: 'TYT', sinif: '11', ders: 'Fizik', konu: 'Vektörler', tur: 'kapali', sekil: true,
  zorluk: null, cevap: 'B', kilit: null, durum: 'onayli', soru_yol: `x/s${kod.slice(-3)}.webp`, cozum_yol: `x/c${kod.slice(-3)}.webp`, ...o
});
const kisi = (id, role, institution_id = KURUM) => ({ id, role, roles: [role], institution_id, name: id, email: `${id}@x`, is_active: true });
const DB = {
  users: [
    kisi('sa', 'super_admin', null), kisi('hoca', 'teacher'), kisi('hoca2', 'teacher'), kisi('koc', 'coach'),
    kisi('u1', 'student'), kisi('u2', 'student'), kisi('u9', 'student', 'baska'), kisi('dis', 'teacher', 'baska'),
    { ...kisi('veli', 'parent'), phone: '05321112233' }
  ],
  parent_accounts: [{ user_id: 'veli', phone_key: '905321112233' }],
  students: [
    { id: 's1', name: 'Bir', user_id: 'u1', platform_user_id: 'u1', institution_id: KURUM, parent_phone: '05321112233', deleted_at: null },
    { id: 's2', name: 'İki', user_id: 'u2', platform_user_id: 'u2', institution_id: KURUM, parent_phone: '05329998877', deleted_at: null }
  ],
  classes: [{ id: 'c1', name: '11-A', institution_id: KURUM }, { id: 'c2', name: '11-B', institution_id: KURUM }],
  class_students: [{ class_id: 'c1', student_id: 's1' }, { class_id: 'c2', student_id: 's2' }],
  class_teachers: [{ class_id: 'c1', teacher_id: 'hoca' }],
  soru_deposu: [
    soru('x-001'), soru('x-002', { cevap: 'C', konu: 'Tork' }), soru('x-003', { tur: 'acik', cevap: null }),
    soru('x-004', { durum: 'taslak' }), soru('x-005', { kilit: '2999-01-01' }), soru('x-006', { durum: 'ret' })
  ],
  soru_testleri: [],
  soru_test_sonuclari: []
};

let taklit, handler, imza;
before(async () => {
  taklit = sahteSupabase(DB, { benzersiz: { soru_test_sonuclari: ['test_id', 'student_id'] } });
  await new Promise((r) => taklit.server.listen(0, '127.0.0.1', r));
  process.env.SUPABASE_URL = `http://127.0.0.1:${taklit.server.address().port}`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
  process.env.APP_JWT_SECRET = 'test-secret';
  ({ default: handler } = await import('../../handlers/soru-deposu.js'));
  ({ signAuthToken: imza } = await import('./auth.js'));
});
after(() => {
  taklit.server.closeAllConnections();
  taklit.server.close();
});

const KIM = {
  sa: { role: 'super_admin' }, hoca: { role: 'teacher' }, hoca2: { role: 'teacher' }, koc: { role: 'coach' }, dis: { role: 'teacher' },
  u1: { role: 'student', student_id: 's1' }, u2: { role: 'student', student_id: 's2' }, u9: { role: 'student', student_id: 's9' }, veli: { role: 'parent' }
};
async function cagir(kim, op, veri, method = 'POST') {
  const u = DB.users.find((x) => x.id === kim);
  const req = {
    method,
    headers: kim ? { authorization: `Bearer ${imza({ sub: kim, institution_id: u.institution_id, ...KIM[kim] })}` } : {},
    query: method === 'GET' ? { op, ...veri } : {},
    body: method === 'POST' ? { op, ...veri } : undefined
  };
  const out = { status: 0, body: null };
  await handler(req, { setHeader() {}, status(s) { out.status = s; return this; }, json(b) { out.body = b; return this; } });
  return out;
}
const get = (kim, op, veri) => cagir(kim, op, veri, 'GET');

test('görünürlük: yalnız onaylı ve kilidi açık soru öğrenciye açıktır', () => {
  assert.equal(ogrenciyeAcik(soru('a-001')), true);
  assert.equal(ogrenciyeAcik(soru('a-001', { durum: 'taslak' })), false);
  assert.equal(ogrenciyeAcik(soru('a-001', { kilit: '2027-01-03' }), '2027-01-02'), false);
  assert.equal(ogrenciyeAcik(soru('a-001', { kilit: '2027-01-03' }), '2027-01-03'), true);
});

test('puanlama ve cevap temizliği', () => {
  const s = [soru('a-001'), soru('a-002', { konu: 'Tork' }), soru('a-003', { tur: 'acik', cevap: null }), soru('a-004', { sinif: '8' })];
  const c = cevaplariTemizle(s, { 'a-001': 'B', 'a-002': 'A', 'a-003': ' metin ', 'a-004': 'E', 'z-9': 'A' });
  assert.deepEqual(c, { 'a-001': 'B', 'a-002': 'A', 'a-003': 'metin' }, '8. sınıfta E yok, yabancı kod düşer');
  const p = puanla(s, c);
  assert.deepEqual([p.dogru, p.yanlis, p.bos, p.bekleyen], [1, 1, 1, 1]);
  assert.equal(p.konular[0].konu, 'Tork');
  assert.equal(puanla(s, c, { 'a-003': 'dogru' }).dogru, 2);
});

test('yükleme kaydı onay durumunu dışarıdan almaz', () => {
  const r = yuklemeKaydi({ ...soru('x-010'), durum: 'onayli' });
  assert.equal(r.kayit.durum, undefined);
  assert.equal(yuklemeKaydi({ ...soru('x-010'), video_url: 'https://youtu.be/a?t=5' }).kayit.video_url, 'https://youtu.be/a?t=5');
  assert.equal(yuklemeKaydi({ ...soru('x-010'), video_url: 'javascript:alert(1)' }).kayit.video_url, null);
  assert.ok(yuklemeKaydi({ ...soru('x-010'), cevap: null }).hata);
  assert.ok(yuklemeKaydi({ ...soru('x-010'), soru_yol: '../gizli.png' }).hata);
});

test('giriş: kim neyi görür', async () => {
  assert.equal((await get('', '')).status, 401);
  assert.equal((await get('dis', '')).status, 403, 'başka kurum');
  assert.equal((await get('u9', '')).status, 403);
  const h = (await get('hoca', '')).body;
  assert.equal(h.sorular.length, 6);
  assert.equal(h.sorular[0].cevap, 'B');
  assert.deepEqual(h.siniflar.map((c) => c.id), ['c1']);
  for (const kim of ['u1', 'veli']) {
    const r = await get(kim, '');
    assert.deepEqual(r.body.sorular.map((x) => x.kod), ['x-001', 'x-002', 'x-003'], kim);
    assert.ok(!JSON.stringify(r.body.sorular).includes('cevap'), kim);
  }
  assert.deepEqual((await get('veli', '')).body.ogrenciler.map((o) => o.id), ['s1']);
});

test('öğrenci: kapalı soru ve çözüm alınamaz, test bitince sonuç gelir', async () => {
  assert.equal((await cagir('u1', 'gorsel', { kodlar: ['x-001'], cozum: true })).status, 403);
  assert.deepEqual(Object.keys((await cagir('u1', 'gorsel', { kodlar: ['x-001', 'x-004', 'x-005'] })).body.adresler), ['x-001']);
  assert.equal((await cagir('u1', 'test-olustur', { kodlar: ['x-001', 'x-004'] })).status, 400);
  const t = (await cagir('u1', 'test-olustur', { baslik: 'T', kodlar: ['x-002', 'x-001', 'x-003'] })).body.test;
  const d = (await get('u1', 'test', { id: t.id })).body;
  assert.deepEqual(d.sorular.map((x) => x.kod), ['x-002', 'x-001', 'x-003']);
  assert.ok(!/"cevap"|\/c00/.test(JSON.stringify(d)), 'bitmeden cevap ve çözüm yok');
  assert.equal((await cagir('u1', 'anahtar', { test_id: t.id })).status, 403);
  assert.equal((await get('u2', 'test', { id: t.id })).status, 404, 'başkasının testi');

  const b = (await cagir('u1', 'test-bitir', { test_id: t.id, cevaplar: { 'x-001': 'B', 'x-002': 'A', 'x-003': 'yazdım' }, sure_sn: 90 })).body;
  assert.deepEqual([b.sonuc.dogru, b.sonuc.yanlis, b.sonuc.bekleyen, b.kaydedildi], [1, 1, 1, true]);
  assert.ok(b.cozumler['x-001']);
  assert.equal((await cagir('u1', 'test-bitir', { test_id: t.id, cevaplar: {} })).status, 409, 'ikinci bitirme ilkini ezmez');
  const oz = (await cagir('u1', 'oz-puan', { sonuc_id: b.sonuc.id, oz_puan: { 'x-003': 'dogru', 'x-002': 'dogru' } })).body.sonuc;
  assert.deepEqual([oz.dogru, oz.yanlis, oz.bekleyen], [2, 1, 0], 'kapalı uçlunun puanı elle değişmez');

  assert.equal((await get('u2', 'sonuc', { id: b.sonuc.id })).status, 404);
  assert.equal((await get('hoca', 'sonuc', { id: b.sonuc.id })).status, 404, 'testi vermeyen öğretmen');
  assert.equal((await get('veli', 'sonuc', { id: b.sonuc.id })).status, 200);
  assert.equal((await cagir('veli', 'oz-puan', { sonuc_id: b.sonuc.id, oz_puan: {} })).status, 403);
  assert.equal((await get('veli', 'testler')).body.sonuclar.length, 1);
});

test('öğretmen: yalnız kendi sınıfına, yalnız onaylı soruyla test verir', async () => {
  assert.equal((await cagir('hoca', 'test-olustur', { kodlar: ['x-001'], sinif_ids: ['c2'] })).status, 403);
  assert.equal((await cagir('hoca', 'test-olustur', { kodlar: ['x-001', 'x-004'], sinif_ids: ['c1'] })).status, 400);
  assert.equal((await cagir('hoca', 'test-olustur', { kodlar: ['x-001', 'x-005'], sinif_ids: ['c1'] })).status, 400, 'kilitli soru');
  const t = (await cagir('hoca', 'test-olustur', { baslik: 'Sınıf', kodlar: ['x-001'], sinif_ids: ['c1'] })).body.test;
  assert.ok((await get('u1', 'testler')).body.testler.some((x) => x.id === t.id && !x.benim && !x.sinif_ids.length));
  assert.ok(!(await get('u2', 'testler')).body.testler.some((x) => x.id === t.id));
  assert.equal((await get('u2', 'test', { id: t.id })).status, 404);
  assert.equal((await cagir('veli', 'anahtar', { test_id: t.id })).status, 403, 'veli öğretmen testinin anahtarını alamaz');
  await cagir('u1', 'test-bitir', { test_id: t.id, cevaplar: { 'x-001': 'A' } });
  const r = (await get('hoca', 'test-sonuclari', { id: t.id })).body;
  assert.deepEqual(r.sonuclar.map((x) => [x.ogrenci, x.yanlis]), [['Bir', 1]]);
  assert.equal((await get('hoca2', 'test-sonuclari', { id: t.id })).status, 404);
  assert.equal((await get('u1', 'test-sonuclari', { id: t.id })).status, 403);
  const n = DB.soru_test_sonuclari.length;
  assert.equal((await cagir('hoca', 'test-bitir', { test_id: t.id, cevaplar: {} })).body.kaydedildi, false);
  assert.equal(DB.soru_test_sonuclari.length, n, 'öğretmen denemesi kaydedilmez');
});

test('veli: çocuğuna test kurar, anahtarını alır; başkasına kuramaz', async () => {
  assert.equal((await cagir('veli', 'test-olustur', { kodlar: ['x-001'], student_id: 's2' })).status, 403);
  const t = (await cagir('veli', 'test-olustur', { kodlar: ['x-001'], student_id: 's1' })).body.test;
  assert.equal((await cagir('veli', 'anahtar', { test_id: t.id })).body.cevaplar['x-001'], 'B');
  assert.ok((await get('u1', 'testler')).body.testler.some((x) => x.id === t.id));
});

test('karekod: videolu soruya çıkar; öğrenci bitirmeden, kimse kilit açılmadan alamaz', async () => {
  const s = DB.soru_deposu.find((x) => x.kod === 'x-001');
  const kilitli = DB.soru_deposu.find((x) => x.kod === 'x-005');
  s.video_url = kilitli.video_url = 'https://youtu.be/abc?t=5';
  for (const kim of ['u1', 'veli']) assert.equal((await cagir(kim, 'karekod', { kodlar: ['x-001'] })).status, 403, kim);
  const k = (await cagir('hoca', 'karekod', { kodlar: ['x-001', 'x-002', 'x-005'] })).body.karekodlar;
  assert.deepEqual(Object.keys(k), ['x-001']);
  assert.match(k['x-001'], /^data:image\/png/);
  const t = (await cagir('u1', 'test-olustur', { kodlar: ['x-001'] })).body.test;
  assert.ok(!JSON.stringify((await get('u1', 'test', { id: t.id })).body).includes('youtu.be'));
  assert.equal((await cagir('u1', 'test-bitir', { test_id: t.id, cevaplar: {} })).body.videolar['x-001'], s.video_url);
  const v = (await cagir('veli', 'test-olustur', { kodlar: ['x-001'], student_id: 's1' })).body.test;
  assert.ok((await cagir('veli', 'anahtar', { test_id: v.id })).body.karekodlar['x-001']);
});

test('onay ve yükleme yetkisi', async () => {
  for (const kim of ['u1', 'veli', 'koc']) assert.equal((await cagir(kim, 'onay', { kodlar: ['x-004'], durum: 'onayli' })).status, 403, kim);
  for (const kim of ['u1', 'veli', 'koc', 'hoca']) {
    assert.equal((await cagir(kim, 'yukleme-url', { yollar: ['x/s009.webp'] })).status, 403, kim);
    assert.equal((await cagir(kim, 'kaydet', { kayitlar: [soru('x-009')] })).status, 403, kim);
  }
  assert.equal((await cagir('hoca', 'onay', { kodlar: ['x-004'], durum: 'onayli' })).status, 200);
  assert.ok((await get('u1', '')).body.sorular.some((x) => x.kod === 'x-004'));
  assert.ok((await cagir('sa', 'yukleme-url', { yollar: ['x/s009.webp'] })).body.adresler['x/s009.webp']);
  assert.equal((await cagir('sa', 'kaydet', { kayitlar: [soru('x-004'), soru('x-009')] })).body.kaydedilen, 2);
  assert.ok(!(await get('u1', '')).body.sorular.some((x) => x.kod === 'x-004'), 'yeniden yüklenen soru tekrar onay bekler');
  assert.equal((await cagir('sa', '__proto__', {})).status, 400);
});
