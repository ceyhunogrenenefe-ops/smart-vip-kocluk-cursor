/**
 * Soru Deposu — özgün sorulardan test kurma, çözme ve konu analizi.
 *
 * GET  (op yok)                     → süzgeç için soru listesi (görselsiz)
 * GET  ?op=testler                  → kendi testlerim + bana / çocuğuma verilenler
 * GET  ?op=test&id=                 → testin soruları (öğrenciye cevapsız)
 * GET  ?op=sonuc&id=                → bitmiş testin cevap, çözüm ve konu analizi
 * GET  ?op=test-sonuclari&id=       → öğretmen: testi çözen öğrenciler
 * POST { op:'gorsel', kodlar, cozum }        → süreli görsel adresleri
 * POST { op:'test-olustur', baslik, kodlar, sinif_ids?, student_id? }
 * POST { op:'test-bitir', test_id, cevaplar, sure_sn }
 * POST { op:'oz-puan', sonuc_id, oz_puan }   → açık uçluyu öğrencinin kendisi işaretlemesi
 * POST { op:'anahtar', test_id }             → kâğıt için cevap + çözüm (öğretmen; veli yalnız kendi testi)
 * POST { op:'karekod', kodlar }              → öğretmen: çözüm videosu olan soruların karekodu
 * POST { op:'onay', kodlar, durum }          → öğretmen onayı
 * POST { op:'yukleme-url', yollar } / { op:'kaydet', kayitlar } → yönetici: toplu yükleme
 *
 * Kurallar: öğrenci ve veli yalnız onaylı ve kilidi açılmış soruyu görür; öğrenci cevabı
 * ve çözümü testi bitirmeden alamaz; puanlama sunucuda yapılır.
 */
import { requireAuthenticatedActor } from '../api/_lib/auth.js';
import { actorRoleSet, roleSetHasAdmin, roleSetHasSuperAdmin } from '../api/_lib/actor-roles.js';
import { enrichStudentActor } from '../api/_lib/enrich-student-actor.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import { getTeacherPanelClassIds } from '../api/_lib/teacher-class-scope.js';
import { loadParentContext } from '../api/_lib/parent-portal-store.js';
import { videoSolutionQrDataUrl } from '../api/_lib/video-solution-qr.js';
import {
  DEPO_KURUM_ID,
  DURUMLAR,
  EN_FAZLA_SORU,
  cevaplariTemizle,
  gorselYoluGecerli,
  kodListesi,
  listeKaydi,
  ogrenciyeAcik,
  ozPuanTemizle,
  puanla,
  videoAdresi,
  yuklemeKaydi
} from '../api/_lib/soru-deposu.js';

const KOVA = 'soru-deposu';
const GORSEL_SURE_SN = 6 * 60 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hata(status, kod, hint) {
  return Object.assign(new Error(kod), { status, hint: hint || kod });
}

function govde(req) {
  const b = req.body;
  if (b && typeof b === 'object' && !Buffer.isBuffer(b)) return b;
  try {
    return JSON.parse(String(b || '{}')) || {};
  } catch {
    return {};
  }
}

const tamam = ({ data, error }) => {
  if (error) throw error;
  return data;
};

/** İsteği yapan: personel mi, öğrenci mi, veli mi; hangi öğrenciler adına görebilir. */
async function kimlik(req) {
  let actor = requireAuthenticatedActor(req, { allowParent: true });
  if (String(actor.role || '').trim().toLowerCase() === 'parent') {
    const ctx = await loadParentContext(actor);
    const cocuklar = ctx.children.filter((c) => String(c.institution_id || '') === DEPO_KURUM_ID);
    if (!cocuklar.length) throw hata(403, 'forbidden', 'Soru deposu bu kurumda açık değil.');
    return { tip: 'veli', sub: String(actor.sub), ogrenciler: cocuklar.map((c) => ({ id: String(c.id), name: c.name })) };
  }
  actor = await enrichStudentActor(actor);
  const roller = await actorRoleSet(actor);
  const superAdmin = roleSetHasSuperAdmin(roller);
  if (!superAdmin && String(actor.institution_id || '') !== DEPO_KURUM_ID) {
    throw hata(403, 'forbidden', 'Soru deposu bu kurumda açık değil.');
  }
  const yonetici = superAdmin || roleSetHasAdmin(roller);
  if (yonetici || roller.has('teacher') || roller.has('coach')) {
    return {
      tip: 'personel',
      sub: String(actor.sub),
      yonetici,
      onaylayabilir: yonetici || roller.has('teacher'),
      ogrenciler: []
    };
  }
  if (!roller.has('student') || !actor.student_id) throw hata(403, 'forbidden');
  return { tip: 'ogrenci', sub: String(actor.sub), ogrenciler: [{ id: String(actor.student_id), name: '' }] };
}

/** PostgREST 1000 satır sınırı için sayfalı okuma. */
async function tumSorular(k) {
  const out = [];
  for (let i = 0; i < 50; i += 1) {
    let q = supabaseAdmin.from('soru_deposu').select('*').order('kod').range(i * 1000, i * 1000 + 999);
    if (k.tip !== 'personel') q = q.eq('durum', 'onayli');
    const rows = tamam(await q) || [];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return k.tip === 'personel' ? out : out.filter((s) => ogrenciyeAcik(s));
}

/** İstenen sırayla sorular; kişinin göremeyeceği soru düşer. */
async function sorulariGetir(kodlar, k) {
  if (!kodlar.length) return [];
  const rows = tamam(await supabaseAdmin.from('soru_deposu').select('*').in('kod', kodlar)) || [];
  const m = new Map(rows.filter((s) => k.tip === 'personel' || ogrenciyeAcik(s)).map((s) => [s.kod, s]));
  return kodlar.map((c) => m.get(c)).filter(Boolean);
}

async function gorselAdresleri(sorular, alan) {
  if (!sorular.length) return {};
  const data = tamam(
    await supabaseAdmin.storage.from(KOVA).createSignedUrls(sorular.map((s) => s[alan]), GORSEL_SURE_SN)
  );
  const yol = new Map((data || []).map((d) => [d.path, d.signedUrl]));
  return Object.fromEntries(sorular.map((s) => [s.kod, yol.get(s[alan]) || null]));
}

/** kod → çözüm videosunu açan karekod (yalnız videosu olan sorular). */
async function karekodlar(sorular) {
  const videolu = sorular.filter((s) => videoAdresi(s));
  return Object.fromEntries(await Promise.all(videolu.map(async (s) => [s.kod, await videoSolutionQrDataUrl(videoAdresi(s))])));
}

async function gorunurSiniflar(k) {
  if (k.yonetici) {
    return (
      tamam(
        await supabaseAdmin
          .from('classes')
          .select('id,name,class_level')
          .eq('institution_id', DEPO_KURUM_ID)
          .order('name')
      ) || []
    );
  }
  const ids = await getTeacherPanelClassIds(k.sub);
  if (!ids.length) return [];
  return (
    tamam(
      await supabaseAdmin
        .from('classes')
        .select('id,name,class_level')
        .in('id', ids)
        .eq('institution_id', DEPO_KURUM_ID)
        .order('name')
    ) || []
  );
}

/** Öğrenci → sınıf kimlikleri (veli için bütün çocuklar). */
async function ogrenciSiniflari(ogrIds) {
  const rows =
    tamam(await supabaseAdmin.from('class_students').select('student_id,class_id').in('student_id', ogrIds)) || [];
  const m = new Map(ogrIds.map((id) => [id, []]));
  for (const r of rows) m.get(String(r.student_id))?.push(String(r.class_id));
  return m;
}

/** Bu test öğrenciye açık mı: kendisi kurduysa, adına açıldıysa ya da sınıfına verildiyse. */
function testOgrenciyeAcik(test, k, siniflar) {
  if (test.olusturan_id === k.sub) return true;
  return k.ogrenciler.some(
    (o) =>
      (test.ogrenci_ids || []).includes(o.id) ||
      (test.sinif_ids || []).some((c) => (siniflar.get(o.id) || []).includes(String(c)))
  );
}

async function testGetir(id, k) {
  if (!UUID.test(String(id || ''))) throw hata(404, 'test_yok', 'Test bulunamadı.');
  const test = tamam(await supabaseAdmin.from('soru_testleri').select('*').eq('id', id).maybeSingle());
  if (!test) throw hata(404, 'test_yok', 'Test bulunamadı.');
  if (test.olusturan_id === k.sub || k.yonetici) return test;
  if (k.tip !== 'personel') {
    const siniflar = await ogrenciSiniflari(k.ogrenciler.map((o) => o.id));
    if (testOgrenciyeAcik(test, k, siniflar)) return test;
  }
  throw hata(404, 'test_yok', 'Test bulunamadı.');
}

const testOzeti = (t) => ({
  id: t.id,
  baslik: t.baslik,
  soru_sayisi: (t.kodlar || []).length,
  sinif_ids: t.sinif_ids || [],
  ogrenci_ids: t.ogrenci_ids || [],
  created_at: t.created_at
});

const sonucOzeti = (s) => ({
  id: s.id,
  test_id: s.test_id,
  student_id: s.student_id,
  dogru: s.dogru,
  yanlis: s.yanlis,
  bos: s.bos,
  bekleyen: s.bekleyen,
  sure_sn: s.sure_sn,
  konular: s.konular || [],
  created_at: s.created_at
});

async function testler(k) {
  const secim = 'id,baslik,kodlar,sinif_ids,ogrenci_ids,olusturan_id,created_at';
  const sorgu = () =>
    supabaseAdmin.from('soru_testleri').select(secim).order('created_at', { ascending: false }).limit(100);
  const m = new Map();
  for (const t of tamam(await sorgu().eq('olusturan_id', k.sub)) || []) m.set(t.id, t);
  if (k.tip === 'personel') {
    const ids = [...m.keys()];
    const sayi = {};
    if (ids.length) {
      const rows = tamam(await supabaseAdmin.from('soru_test_sonuclari').select('test_id').in('test_id', ids)) || [];
      for (const r of rows) sayi[r.test_id] = (sayi[r.test_id] || 0) + 1;
    }
    return { testler: [...m.values()].map((t) => ({ ...testOzeti(t), benim: true, cozen: sayi[t.id] || 0 })), sonuclar: [] };
  }
  const ogrIds = k.ogrenciler.map((o) => o.id);
  const siniflar = await ogrenciSiniflari(ogrIds);
  const sinifIds = [...new Set([...siniflar.values()].flat())];
  const [adina, sinifina, sonuclar] = await Promise.all([
    sorgu().overlaps('ogrenci_ids', ogrIds),
    sinifIds.length ? sorgu().overlaps('sinif_ids', sinifIds) : { data: [] },
    supabaseAdmin
      .from('soru_test_sonuclari')
      .select('*')
      .in('student_id', ogrIds)
      .order('created_at', { ascending: false })
      .limit(200)
  ]);
  for (const t of [...(tamam(adina) || []), ...(tamam(sinifina) || [])]) m.set(t.id, t);
  const liste = [...m.values()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return {
    testler: liste.map((t) => ({
      ...testOzeti(t),
      // Başka sınıf / öğrenci kimlikleri dışarı verilmez; yalnız bu kişinin öğrencileri
      sinif_ids: [],
      ogrenci_ids: ogrIds.filter(
        (id) =>
          (t.ogrenci_ids || []).includes(id) ||
          (t.sinif_ids || []).some((c) => (siniflar.get(id) || []).includes(String(c)))
      ),
      benim: t.olusturan_id === k.sub
    })),
    sonuclar: (tamam(sonuclar) || []).map(sonucOzeti)
  };
}

async function testOlustur(k, b) {
  const istenen = kodListesi(b.kodlar);
  if (!istenen.length) throw hata(400, 'soru_yok', 'Teste en az bir soru ekleyin.');
  if (istenen.length > EN_FAZLA_SORU) throw hata(400, 'cok_soru', `Bir testte en fazla ${EN_FAZLA_SORU} soru olabilir.`);
  const sorular = await sorulariGetir(istenen, k);
  if (sorular.length !== istenen.length) {
    throw hata(400, 'soru_acik_degil', 'Seçilen soruların bazıları artık kullanılamıyor. Sayfayı yenileyip tekrar deneyin.');
  }
  let sinifIds = [];
  let ogrenciIds = [];
  if (k.tip === 'personel') {
    sinifIds = [...new Set((Array.isArray(b.sinif_ids) ? b.sinif_ids : []).map(String))];
    if (sinifIds.length) {
      const izinli = new Set((await gorunurSiniflar(k)).map((c) => String(c.id)));
      if (sinifIds.some((id) => !izinli.has(id))) throw hata(403, 'sinif_forbidden', 'Bu sınıfa test veremezsiniz.');
      const kapali = sorular.filter((s) => !ogrenciyeAcik(s)).length;
      if (kapali) {
        throw hata(400, 'onaysiz_soru', `Bu testte öğrenciye henüz açılmamış ${kapali} soru var. Önce onaylayın ya da testten çıkarın.`);
      }
    }
  } else if (k.tip === 'veli') {
    const sid = String(b.student_id || k.ogrenciler[0].id);
    if (!k.ogrenciler.some((o) => o.id === sid)) throw hata(403, 'student_forbidden');
    ogrenciIds = [sid];
  } else {
    ogrenciIds = [k.ogrenciler[0].id];
  }
  const test = tamam(
    await supabaseAdmin
      .from('soru_testleri')
      .insert({
        baslik: String(b.baslik || '').trim().slice(0, 120) || 'Konu Testi',
        olusturan_id: k.sub,
        olusturan_rol: k.tip,
        institution_id: DEPO_KURUM_ID,
        kodlar: istenen,
        sinif_ids: sinifIds,
        ogrenci_ids: ogrenciIds
      })
      .select('*')
      .single()
  );
  return { test: testOzeti(test) };
}

async function testDetay(k, id) {
  const test = await testGetir(id, k);
  const sorular = await sorulariGetir(test.kodlar || [], k);
  let sonucId = null;
  if (k.tip === 'ogrenci') {
    const s = tamam(
      await supabaseAdmin
        .from('soru_test_sonuclari')
        .select('id')
        .eq('test_id', test.id)
        .eq('student_id', k.ogrenciler[0].id)
        .maybeSingle()
    );
    sonucId = s?.id || null;
  }
  return {
    test: { id: test.id, baslik: test.baslik, benim: test.olusturan_id === k.sub },
    sonuc_id: sonucId,
    sorular: sorular.map((s) => listeKaydi(s, false)),
    gorseller: await gorselAdresleri(sorular, 'soru_yol')
  };
}

async function sonucPaketi(sorular, test, satir) {
  const [gorseller, cozumler] = await Promise.all([
    gorselAdresleri(sorular, 'soru_yol'),
    gorselAdresleri(sorular, 'cozum_yol')
  ]);
  return {
    test: { id: test.id, baslik: test.baslik },
    sonuc: { ...sonucOzeti(satir), cevaplar: satir.cevaplar || {}, oz_puan: satir.oz_puan || {} },
    sorular: sorular.map((s) => ({ ...listeKaydi(s, false), cevap: s.cevap || null })),
    gorseller,
    cozumler,
    videolar: Object.fromEntries(sorular.filter((s) => videoAdresi(s)).map((s) => [s.kod, videoAdresi(s)]))
  };
}

async function testBitir(k, b) {
  const test = await testGetir(b.test_id, k);
  const sorular = await sorulariGetir(test.kodlar || [], k);
  if (!sorular.length) throw hata(400, 'soru_yok', 'Bu testte açık soru kalmamış.');
  const cevaplar = cevaplariTemizle(sorular, b.cevaplar);
  const p = puanla(sorular, cevaplar);
  const satir = {
    test_id: test.id,
    student_id: k.tip === 'ogrenci' ? k.ogrenciler[0].id : '',
    cevaplar,
    oz_puan: {},
    ...p,
    sure_sn: Math.min(24 * 3600, Math.max(0, Math.round(Number(b.sure_sn) || 0)))
  };
  // Öğretmen / veli yalnız dener: sonuç öğrencinin hesabına yazılmaz.
  if (k.tip !== 'ogrenci') {
    return { ...(await sonucPaketi(sorular, test, { ...satir, id: null, created_at: null })), kaydedildi: false };
  }
  const { data, error } = await supabaseAdmin.from('soru_test_sonuclari').insert(satir).select('*').single();
  if (error) {
    // Aynı test ikinci kez bitirilirse ilk sonuç geçerlidir (cevaplar o sırada görülmüştür).
    if (String(error.code) === '23505') throw hata(409, 'zaten_bitti', 'Bu testi daha önce bitirdiniz.');
    throw error;
  }
  return { ...(await sonucPaketi(sorular, test, data)), kaydedildi: true };
}

/** Sonuç satırı: öğrencinin kendisi, velisi, testi veren öğretmen ya da yönetici. */
async function sonucGetir(k, id) {
  if (!UUID.test(String(id || ''))) throw hata(404, 'sonuc_yok', 'Sonuç bulunamadı.');
  const s = tamam(await supabaseAdmin.from('soru_test_sonuclari').select('*').eq('id', id).maybeSingle());
  if (!s) throw hata(404, 'sonuc_yok', 'Sonuç bulunamadı.');
  const test = tamam(await supabaseAdmin.from('soru_testleri').select('*').eq('id', s.test_id).maybeSingle());
  const izin =
    k.tip === 'personel' ? k.yonetici || test?.olusturan_id === k.sub : k.ogrenciler.some((o) => o.id === s.student_id);
  if (!test || !izin) throw hata(404, 'sonuc_yok', 'Sonuç bulunamadı.');
  return { s, test };
}

async function sonucDetay(k, id) {
  const { s, test } = await sonucGetir(k, id);
  return sonucPaketi(await sorulariGetir(test.kodlar || [], k), test, s);
}

async function ozPuanYaz(k, b) {
  if (k.tip !== 'ogrenci') throw hata(403, 'forbidden');
  const { s, test } = await sonucGetir(k, b.sonuc_id);
  const sorular = await sorulariGetir(test.kodlar || [], k);
  const oz = { ...(s.oz_puan || {}), ...ozPuanTemizle(sorular, b.oz_puan) };
  const p = puanla(sorular, s.cevaplar || {}, oz);
  const yeni = tamam(
    await supabaseAdmin.from('soru_test_sonuclari').update({ oz_puan: oz, ...p }).eq('id', s.id).select('*').single()
  );
  return { sonuc: { ...sonucOzeti(yeni), cevaplar: yeni.cevaplar || {}, oz_puan: yeni.oz_puan || {} } };
}

async function testSonuclari(k, id) {
  if (k.tip !== 'personel') throw hata(403, 'forbidden');
  const test = await testGetir(id, k);
  const rows =
    tamam(await supabaseAdmin.from('soru_test_sonuclari').select('*').eq('test_id', test.id).order('dogru', { ascending: false })) || [];
  const adlar = {};
  if (rows.length) {
    const ogr = tamam(await supabaseAdmin.from('students').select('id,name').in('id', rows.map((r) => r.student_id))) || [];
    for (const o of ogr) adlar[o.id] = o.name;
  }
  return { test: testOzeti(test), sonuclar: rows.map((r) => ({ ...sonucOzeti(r), ogrenci: adlar[r.student_id] || 'Öğrenci' })) };
}

async function anahtar(k, b) {
  const test = await testGetir(b.test_id, k);
  if (k.tip === 'ogrenci' || (k.tip === 'veli' && test.olusturan_id !== k.sub)) throw hata(403, 'forbidden');
  const sorular = await sorulariGetir(test.kodlar || [], k);
  return {
    cevaplar: Object.fromEntries(sorular.map((s) => [s.kod, s.cevap || null])),
    cozumler: await gorselAdresleri(sorular, 'cozum_yol'),
    karekodlar: await karekodlar(sorular)
  };
}

async function onayla(k, b) {
  if (!k.onaylayabilir) throw hata(403, 'forbidden', 'Soruları yalnız öğretmen ve yönetici onaylar.');
  const kodlar = kodListesi(b.kodlar).slice(0, EN_FAZLA_SORU);
  if (!kodlar.length || !DURUMLAR.includes(b.durum)) throw hata(400, 'gecersiz_istek');
  const simdi = new Date().toISOString();
  const rows =
    tamam(
      await supabaseAdmin
        .from('soru_deposu')
        .update({ durum: b.durum, onaylayan: k.sub, onay_tarihi: simdi, updated_at: simdi })
        .in('kod', kodlar)
        .select('kod')
    ) || [];
  return { guncellenen: rows.map((r) => r.kod), durum: b.durum };
}

async function yuklemeAdresleri(k, b) {
  if (!k.yonetici) throw hata(403, 'forbidden');
  const yollar = [...new Set(Array.isArray(b.yollar) ? b.yollar : [])];
  if (!yollar.length || yollar.length > 50 || !yollar.every(gorselYoluGecerli)) throw hata(400, 'gecersiz_yol');
  const adresler = await Promise.all(
    yollar.map(async (yol) => {
      const d = tamam(await supabaseAdmin.storage.from(KOVA).createSignedUploadUrl(yol, { upsert: true }));
      return [yol, d.signedUrl];
    })
  );
  return { adresler: Object.fromEntries(adresler) };
}

async function kaydet(k, b) {
  if (!k.yonetici) throw hata(403, 'forbidden');
  const gelen = Array.isArray(b.kayitlar) ? b.kayitlar : [];
  if (!gelen.length || gelen.length > 200) throw hata(400, 'gecersiz_istek');
  const sonuc = gelen.map(yuklemeKaydi);
  const kotu = sonuc.find((s) => s.hata);
  if (kotu) throw hata(400, 'gecersiz_kayit', kotu.hata);
  const simdi = new Date().toISOString();
  // Yeniden yüklenen soru değişmiş olabilir: onayı düşer, öğretmen yeniden bakar.
  const rows = sonuc.map((s) => ({ ...s.kayit, durum: 'taslak', onaylayan: null, onay_tarihi: null, updated_at: simdi }));
  tamam(await supabaseAdmin.from('soru_deposu').upsert(rows, { onConflict: 'kod' }));
  return { kaydedilen: rows.length };
}

async function giris(k) {
  const [sorular, siniflar] = await Promise.all([tumSorular(k), k.tip === 'personel' ? gorunurSiniflar(k) : []]);
  return {
    tip: k.tip,
    onaylayabilir: Boolean(k.onaylayabilir),
    yonetici: Boolean(k.yonetici),
    ogrenciler: k.tip === 'veli' ? k.ogrenciler : [],
    siniflar,
    sorular: sorular.map((s) => listeKaydi(s, k.tip === 'personel'))
  };
}

async function gorsel(k, b) {
  const kodlar = kodListesi(b.kodlar).slice(0, EN_FAZLA_SORU);
  if (b.cozum && k.tip !== 'personel') throw hata(403, 'forbidden');
  const sorular = await sorulariGetir(kodlar, k);
  return { adresler: await gorselAdresleri(sorular, b.cozum ? 'cozum_yol' : 'soru_yol') };
}

/** Karekod çözümü açar: öğrenci test bitmeden alamaz, veli yalnız kendi testinin anahtarında görür. */
async function karekod(k, b) {
  if (k.tip !== 'personel') throw hata(403, 'forbidden');
  return { karekodlar: await karekodlar(await sorulariGetir(kodListesi(b.kodlar).slice(0, EN_FAZLA_SORU), k)) };
}

const POSTLAR = {
  gorsel,
  karekod,
  'test-olustur': testOlustur,
  'test-bitir': testBitir,
  'oz-puan': ozPuanYaz,
  anahtar,
  onay: onayla,
  'yukleme-url': yuklemeAdresleri,
  kaydet
};

export default async function handler(req, res) {
  try {
    const k = await kimlik(req);
    res.setHeader?.('Cache-Control', 'private, no-store');
    if (req.method === 'GET') {
      const op = String(req.query?.op || '').trim();
      const id = String(req.query?.id || '').trim();
      if (!op) return res.status(200).json(await giris(k));
      if (op === 'testler') return res.status(200).json(await testler(k));
      if (op === 'test') return res.status(200).json(await testDetay(k, id));
      if (op === 'sonuc') return res.status(200).json(await sonucDetay(k, id));
      if (op === 'test-sonuclari') return res.status(200).json(await testSonuclari(k, id));
      return res.status(400).json({ error: 'unknown_op' });
    }
    if (req.method === 'POST') {
      const b = govde(req);
      const is = Object.hasOwn(POSTLAR, String(b.op)) ? POSTLAR[b.op] : null;
      if (!is) return res.status(400).json({ error: 'unknown_op' });
      return res.status(200).json(await is(k, b));
    }
    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    const msg = errorMessage(e);
    const yetkisiz = /token|signature/i.test(msg) && !e?.status;
    const status = Number(e?.status) || (yetkisiz ? 401 : 500);
    if (status >= 500) console.error('[soru-deposu]', msg);
    return res.status(status).json({
      error: status >= 500 ? 'sunucu_hatasi' : msg,
      hint: e?.hint && status < 500 ? e.hint : 'İşlem tamamlanamadı. Biraz sonra tekrar deneyin.'
    });
  }
}
