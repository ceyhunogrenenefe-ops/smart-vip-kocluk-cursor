/** Soru Deposu — veritabanından bağımsız kurallar (görünürlük, puanlama, kayıt doğrulama). */

export const EN_FAZLA_SORU = 100;
export const DURUMLAR = ['taslak', 'onayli', 'ret'];

/** Depoyu gören kurum: Online Vip Dershane Ders ve Koçluk. Süper admin kurumdan bağımsız görür. */
export { HAZIR_KURUM_ID as DEPO_KURUM_ID } from './yazili-hazirlik-hazir.js';

export function bugunIstanbul(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d);
}

/** Kilit tarihi gelmemiş sorunun videosu da paylaşılmaz. */
export function videoAdresi(soru, bugun = bugunIstanbul()) {
  return soru.video_url && (!soru.kilit || String(soru.kilit).slice(0, 10) <= bugun) ? soru.video_url : null;
}

/** Öğrenci ve veli yalnız öğretmen onayından geçmiş, kilidi açılmış soruyu görür. */
export function ogrenciyeAcik(soru, bugun = bugunIstanbul()) {
  return soru.durum === 'onayli' && (!soru.kilit || String(soru.kilit).slice(0, 10) <= bugun);
}

export function secenekler(soru) {
  return soru.sinif === '4' || soru.sinif === '8' ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C', 'D', 'E'];
}

/** Listeye giden hafif kayıt. Cevap yalnız öğretmen tarafına yazılır. */
export function listeKaydi(s, personel) {
  const o = {
    kod: s.kod,
    sinav: s.sinav,
    sinif: s.sinif,
    ders: s.ders,
    konu: s.konu,
    kazanim: s.kazanim || null,
    tur: s.tur,
    sekil: s.sekil,
    zorluk: s.zorluk || null,
    video: Boolean(videoAdresi(s)),
    secenekler: s.tur === 'kapali' ? secenekler(s) : []
  };
  if (personel) Object.assign(o, { cevap: s.cevap || null, durum: s.durum, kilit: s.kilit || null });
  return o;
}

export function kodListesi(v) {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map((x) => String(x || '').trim()).filter((x) => /^[a-z0-9-]{3,80}$/i.test(x)))];
}

/** Gelen cevaplardan yalnız testteki soruların geçerli cevaplarını bırakır. */
export function cevaplariTemizle(sorular, gelen) {
  const g = gelen && typeof gelen === 'object' ? gelen : {};
  const out = {};
  for (const s of sorular) {
    const v = Object.hasOwn(g, s.kod) ? String(g[s.kod] ?? '').trim() : '';
    if (!v) continue;
    if (s.tur === 'acik') out[s.kod] = v.slice(0, 4000);
    else if (secenekler(s).includes(v)) out[s.kod] = v;
  }
  return out;
}

export function ozPuanTemizle(sorular, gelen) {
  const g = gelen && typeof gelen === 'object' ? gelen : {};
  const out = {};
  for (const s of sorular) {
    if (s.tur === 'acik' && Object.hasOwn(g, s.kod) && ['dogru', 'yanlis', 'bos'].includes(g[s.kod])) {
      out[s.kod] = g[s.kod];
    }
  }
  return out;
}

/** Açık uçlu soruyu öğrenci çözümle karşılaştırıp kendi işaretler; işaretlenene kadar "bekleyen" sayılır. */
export function puanla(sorular, cevaplar, ozPuan = {}) {
  const toplam = { dogru: 0, yanlis: 0, bos: 0, bekleyen: 0 };
  const gruplar = new Map();
  for (const s of sorular) {
    const c = cevaplar[s.kod];
    let sonuc;
    if (s.tur === 'acik') sonuc = ozPuan[s.kod] || 'bekleyen';
    else sonuc = !c ? 'bos' : c === s.cevap ? 'dogru' : 'yanlis';
    toplam[sonuc] += 1;
    const key = `${s.ders}\u0000${s.konu}`;
    const g = gruplar.get(key) || { ders: s.ders, konu: s.konu, soru: 0, dogru: 0, yanlis: 0, bos: 0, bekleyen: 0 };
    g.soru += 1;
    g[sonuc] += 1;
    gruplar.set(key, g);
  }
  const oran = (g) => (g.soru - g.bekleyen ? g.dogru / (g.soru - g.bekleyen) : 2);
  return { ...toplam, konular: [...gruplar.values()].sort((a, b) => oran(a) - oran(b)) };
}

const YOL = /^[a-z0-9-]+\/[sc]\d{3,4}\.(webp|png)$/;
export const gorselYoluGecerli = (y) => YOL.test(String(y || ''));

/** Toplu yükleme satırı. `durum` bilerek alınmaz: yüklenen soru her zaman onay bekler. */
export function yuklemeKaydi(r) {
  const metin = (v, n = 200) => String(v ?? '').trim().slice(0, n);
  const kod = metin(r?.kod, 80);
  const tur = r?.tur === 'acik' ? 'acik' : 'kapali';
  const cevap = tur === 'kapali' ? metin(r?.cevap, 1).toUpperCase() : null;
  if (!kodListesi([kod]).length) return { hata: `Geçersiz soru kodu: ${kod}` };
  if (!metin(r.sinav) || !metin(r.ders) || !metin(r.konu)) return { hata: `${kod}: sınav, ders ya da konu eksik` };
  if (tur === 'kapali' && !['A', 'B', 'C', 'D', 'E'].includes(cevap)) return { hata: `${kod}: cevap eksik` };
  if (!gorselYoluGecerli(r.soru_yol) || !gorselYoluGecerli(r.cozum_yol)) return { hata: `${kod}: görsel yolu geçersiz` };
  return {
    kayit: {
      kod,
      kume: metin(r.kume, 80) || kod.replace(/-\d+$/, ''),
      sinav: metin(r.sinav),
      sinif: metin(r.sinif, 20),
      ders: metin(r.ders),
      konu: metin(r.konu),
      kazanim: metin(r.kazanim, 500) || null,
      tur,
      sekil: Boolean(r.sekil),
      zorluk: ['kolay', 'orta', 'zor'].includes(r.zorluk) ? r.zorluk : null,
      cevap,
      puan: Number.isFinite(Number(r.puan)) && r.puan != null ? Number(r.puan) : null,
      kilit: /^\d{4}-\d{2}-\d{2}$/.test(String(r.kilit || '')) ? r.kilit : null,
      soru_yol: r.soru_yol,
      cozum_yol: r.cozum_yol,
      video_url: /^https:\/\/[^\s"'<>]+$/.test(metin(r.video_url, 300)) ? metin(r.video_url, 300) : null
    }
  };
}
