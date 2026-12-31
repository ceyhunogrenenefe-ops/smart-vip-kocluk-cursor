/** Aylık Faturalar ekranının hesapları (saf; veritabanına dokunmaz). */
import { parseFaturaGirdisi } from './sozlesme-fatura.js';

export const FATURA_TURLERI = new Set(['danismanlik', 'kitap', 'diger']);
export const KAYNAKLAR = new Set(['odeme', 'siparis', 'ozel_ders']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const kurus = (n) => Math.round((Number(n) || 0) * 100);
const tl = (k) => k / 100;
export const anahtar = (kaynak, id) => `${kaynak}:${id}`;

/** "2026-12" → { from: '2026-12-01', next: '2027-01-01' } */
export function ayAraligi(ym) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(ym || ''));
  if (!m) return null;
  const y = Number(m[1]);
  const ay = Number(m[2]);
  const next = ay === 12 ? `${y + 1}-01-01` : `${y}-${String(ay + 1).padStart(2, '0')}-01`;
  return { from: `${ym}-01`, next };
}

export function sozlesmeIdNottan(notes) {
  const m = /parent_sign_taksit:([0-9a-f-]{36})/i.exec(String(notes || ''));
  return m && UUID.test(m[1]) ? m[1].toLowerCase() : null;
}

/** Aynı para hem elle hem site siparişi olarak kayıtlı olabilir: aynı tutar, en çok 3 gün ara. */
function olasiCiftleriIsaretle(satirlar) {
  const gun = (s) => Date.parse(`${s.tarih}T00:00:00Z`) / 86400000;
  const siparisler = satirlar.filter((s) => s.kaynak === 'siparis');
  const elle = satirlar.filter((s) => s.kaynak === 'odeme' && ['kitap', 'yazili'].includes(s.odeme_turu));
  for (const s of siparisler) {
    for (const e of elle) {
      if (s.para_birimi === e.para_birimi && kurus(s.gelen) === kurus(e.gelen) && Math.abs(gun(s) - gun(e)) <= 3) {
        s.olasi_cift = e.ad;
        e.olasi_cift = s.ad;
      }
    }
  }
}

/**
 * @param {object[]} odemeler kaynak satırları: { kaynak, kaynak_id, gelen, para_birimi, contract_id, ... }
 * @param {object[]} baglar invoice_payment_links satırları
 * @param {Map<string, number>} bagsizSozlesme sözleşmeye girilmiş ama aya bağlanmamış fatura toplamı (TL)
 */
export function faturaSatirlari(odemeler, baglar, bagsizSozlesme = new Map()) {
  const toplam = new Map();
  for (const b of baglar) {
    const k = anahtar(b.kaynak, b.kaynak_id);
    toplam.set(k, (toplam.get(k) || 0) + kurus(b.tutar));
  }
  const satirlar = odemeler.map((o) => {
    const faturalanan = toplam.get(anahtar(o.kaynak, o.kaynak_id)) || 0;
    // Fatura TL kesilir; dövizli ödemede kalan hesaplanamaz, faturası girilmişse kesildi sayılır.
    const dovizli = o.para_birimi !== 'TRY';
    const kalan = dovizli ? null : Math.max(0, kurus(o.gelen) - faturalanan);
    const durum = faturalanan === 0 ? 'kesilmedi' : kalan ? 'kismen' : 'kesildi';
    return {
      ...o,
      faturalanan: tl(faturalanan),
      kalan: kalan === null ? null : tl(kalan),
      durum,
      sozlesme_bagsiz: (o.contract_id && bagsizSozlesme.get(o.contract_id)) || 0,
      olasi_cift: null
    };
  });
  olasiCiftleriIsaretle(satirlar);
  return satirlar;
}

export function ayOzeti(satirlar) {
  const t = { gelen: 0, faturalanan: 0, kalan: 0 };
  let dovizli = 0;
  for (const s of satirlar) {
    if (s.para_birimi !== 'TRY') {
      dovizli += 1;
      continue;
    }
    t.gelen += kurus(s.gelen);
    t.faturalanan += kurus(s.faturalanan);
    t.kalan += kurus(s.kalan);
  }
  return { gelen: tl(t.gelen), faturalanan: tl(t.faturalanan), kalan: tl(t.kalan), dovizli };
}

/** Birden çok ödemeye dağıtılan fatura girdisi. Fatura tutarı kalemlerin toplamıdır. */
export function parseAylikFatura(body) {
  const ham = Array.isArray(body?.kalemler) ? body.kalemler : [];
  if (!ham.length || ham.length > 20) return { ok: false, error: 'En az bir ödeme seçin (en çok 20).' };
  const kalemler = [];
  const gorulen = new Set();
  for (const k of ham) {
    const kaynak = String(k?.kaynak || '');
    const kaynak_id = String(k?.kaynak_id || '').toLowerCase();
    const t = kurus(k?.tutar);
    if (!KAYNAKLAR.has(kaynak) || !UUID.test(kaynak_id)) return { ok: false, error: 'Geçersiz ödeme kaydı.' };
    if (!Number.isFinite(t) || t <= 0) return { ok: false, error: 'Geçerli bir fatura tutarı girin.' };
    const a = anahtar(kaynak, kaynak_id);
    if (gorulen.has(a)) return { ok: false, error: 'Aynı ödeme iki kez seçilmiş.' };
    gorulen.add(a);
    kalemler.push({ kaynak, kaynak_id, tutar: tl(t) });
  }
  const tur = String(body?.tur || '');
  if (!FATURA_TURLERI.has(tur)) return { ok: false, error: 'Fatura türünü seçin.' };
  const fatura = parseFaturaGirdisi({
    ...body,
    tamami: false,
    tutar: tl(kalemler.reduce((a, k) => a + kurus(k.tutar), 0))
  });
  if (!fatura.ok) return fatura;
  if (!fatura.value.fatura_no) return { ok: false, error: 'Fatura numarasını girin.' };
  return { ok: true, value: { fatura: { ...fatura.value, tur }, kalemler, fazlaOnay: body?.fazla_onay === true } };
}

/** Gelen paradan fazla faturalanacak kalemler; satirlar faturaSatirlari() çıktısıdır. */
export function fazlaKalemler(kalemler, satirlar) {
  const m = new Map(satirlar.map((s) => [anahtar(s.kaynak, s.kaynak_id), s]));
  return kalemler
    .map((k) => ({ k, s: m.get(anahtar(k.kaynak, k.kaynak_id)) }))
    .filter(({ k, s }) => s && s.kalan !== null && kurus(k.tutar) > kurus(s.kalan))
    .map(({ k, s }) => ({ ad: s.ad, kalan: s.kalan, tutar: k.tutar }));
}

/**
 * Birden çok sözleşmeyi kapsayan faturada parent_sign_invoices.contract_id boştur;
 * sözleşme ekranında her sözleşmeye kendi payı gösterilir.
 */
export function sozlesmePaylari(baglar) {
  const m = new Map();
  for (const b of baglar) {
    const f = b.fatura;
    if (!f || f.contract_id || !b.contract_id) continue;
    const k = `${f.id}:${b.contract_id}`;
    const v = m.get(k) || { ...f, contract_id: b.contract_id, tamami: false, tutar: 0 };
    v.tutar = tl(kurus(v.tutar) + kurus(b.tutar));
    m.set(k, v);
  }
  return [...m.values()];
}
