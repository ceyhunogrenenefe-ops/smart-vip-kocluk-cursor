/**
 * Ders bazında birleştirme (ortak ders): sınıfları tümüyle birleştirmeden, yalnız seçilen dersi
 * başka sınıflarla ortak yapmak.
 *
 * Sunucu kuralı (combined-class-bbb-reuse): aynı gün + aynı öğretmen + aynı ders adı + aynı
 * başlangıç/bitiş saatindeki dersler farklı sınıflarda olsa da TEK canlı derse (aynı odaya) girer.
 * Bu yüzden "birleştirmek" = diğer sınıfta da aynı öğretmen / ad / saatle ders olmasını sağlamak.
 */
import type { Durum } from './YaziliProgramPage';
import type { Bag } from './ortak';
import { oturumIptal, oturumOlustur } from './oturumIslem';

export type BOturum = {
  id: string;
  class_id: string;
  teacher_id: string | null;
  subject: string;
  lesson_date: string;
  start_time: string;
  end_time: string;
};

export const saat5 = (t: string) => String(t || '').slice(0, 5);
const dk = (t: string) => {
  const m = String(t || '').match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
const ortusur = (a: { start_time: string; end_time: string }, b: { start_time: string; end_time: string }) =>
  dk(a.start_time) < dk(b.end_time) && dk(a.end_time) > dk(b.start_time);
const dersAnahtari = (s: string) => String(s || '').trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');

/** Sunucudaki birleşik oda anahtarıyla aynı: gün | öğretmen | ders | başlangıç | bitiş */
export function birlesikAnahtar(s: { lesson_date: string; teacher_id: string | null; subject: string; start_time: string; end_time: string }) {
  return [s.lesson_date, s.teacher_id || '', dersAnahtari(s.subject), saat5(s.start_time), saat5(s.end_time)].join('|');
}

const oturumlar = (durum: Durum) => (durum.sessions as BOturum[]).filter((s) => s.id && s.lesson_date);

/** Bu dersle aynı canlı derse giren (ortak) diğer sınıfların dersleri */
export function birlesikEsler(
  durum: Durum,
  o: { id?: string; class_id: string; teacher_id: string | null; subject: string; lesson_date: string; start_time: string; end_time: string }
): BOturum[] {
  if (!o.teacher_id) return [];
  const k = birlesikAnahtar(o);
  return oturumlar(durum).filter((s) => s.id !== o.id && s.class_id !== o.class_id && birlesikAnahtar(s) === k);
}

/** Tüm derslerin ortak sınıf listesi (çizelgede rozet için): oturum id → diğer sınıf id'leri */
export function birlesikHaritasi(durum: Durum): Map<string, string[]> {
  const grup = new Map<string, BOturum[]>();
  for (const s of oturumlar(durum)) {
    if (!s.teacher_id) continue;
    const k = birlesikAnahtar(s);
    grup.set(k, [...(grup.get(k) || []), s]);
  }
  const out = new Map<string, string[]>();
  for (const liste of grup.values()) {
    const siniflar = [...new Set(liste.map((s) => s.class_id))];
    if (siniflar.length < 2) continue;
    for (const s of liste) out.set(s.id, siniflar.filter((c) => c !== s.class_id));
  }
  return out;
}

/**
 * Öğretmenin aynı gün, çakışan saatte BAŞKA sınıftaki dersleri ("Öğretmenin 11B'de dersi var").
 * Zaten bu dersle birebir aynı (ortak) olanlar `ortak: true` ile döner.
 */
export function ogretmeninDigerDersleri(
  durum: Durum,
  aday: { id?: string; class_id: string; teacher_id: string | null; subject: string; lesson_date: string; start_time: string; end_time: string }
): Array<BOturum & { ortak: boolean }> {
  if (!aday.teacher_id || !aday.lesson_date || !(dk(aday.end_time) > dk(aday.start_time))) return [];
  const k = birlesikAnahtar(aday);
  return oturumlar(durum)
    .filter(
      (s) =>
        s.id !== aday.id &&
        s.class_id !== aday.class_id &&
        s.teacher_id === aday.teacher_id &&
        s.lesson_date === aday.lesson_date &&
        ortusur(s, aday)
    )
    .map((s) => ({ ...s, ortak: birlesikAnahtar(s) === k }));
}

/**
 * Bu dersle ortak sınıfları geçici "bağlı sınıf" gibi ekler; böylece ortak.ts / tekrar.ts
 * taşıma, düzenleme ve iptali ortak sınıftaki eş derse de uygular.
 */
export function ortaklarlaDurum(durum: Durum, classId: string, siniflar: string[], baslangic: string, bitis?: string): Durum {
  if (!siniflar.length) return durum;
  const bag: Bag = { siniflar: [classId, ...siniflar], baslangic, bitis: bitis && bitis > baslangic ? bitis : baslangic, sanal: true };
  return { ...durum, ayar: { ...durum.ayar, baglar: [...(durum.ayar.baglar || []), bag] } };
}

export type HedefHafta = { tarih: string; tur: 'bos' | 'degisecek' | 'zaten'; iptal: BOturum[] };

/** Hedef sınıfa ortak dersi koymanın planı: her tarih için boş mu, mevcut ders mi değişecek, zaten ortak mı */
export function hedefPlani(
  durum: Durum,
  hedefSinif: string,
  p: { teacher_id: string | null; subject: string; start_time: string; end_time: string },
  tarihler: string[]
): HedefHafta[] {
  const tum = oturumlar(durum).filter((s) => s.class_id === hedefSinif);
  return tarihler.map((tarih) => {
    const aday = { ...p, lesson_date: tarih };
    const k = birlesikAnahtar(aday);
    const ayni = tum.filter((s) => s.lesson_date === tarih && ortusur(s, aday));
    if (ayni.some((s) => birlesikAnahtar(s) === k)) return { tarih, tur: 'zaten', iptal: [] };
    return { tarih, tur: ayni.length ? 'degisecek' : 'bos', iptal: ayni };
  });
}

export type BirlestirSonuc = { eklenen: number; degisen: number; zaten: number; atlanan: { tarih: string; sebep: string }[] };

/**
 * Dersi seçilen sınıflara ortak ders olarak koyar. Hedef sınıfın o saatteki dersi iptal edilip
 * yerine aynı öğretmen / ders / saatle ders eklenir. Ekleme başarısız olursa iptal edilen ders geri eklenir.
 */
export async function siniflaraBirlestir(
  durum: Durum,
  p: { teacher_id: string | null; subject: string; start_time: string; end_time: string },
  siniflar: string[],
  tarihler: string[],
  sinifAd: Map<string, string>,
  ilerleme?: (yapilan: number, toplam: number) => void
): Promise<BirlestirSonuc> {
  const sonuc: BirlestirSonuc = { eklenen: 0, degisen: 0, zaten: 0, atlanan: [] };
  const isler = siniflar.flatMap((c) => hedefPlani(durum, c, p, tarihler).map((h) => ({ c, h })));
  let yapilan = 0;
  for (const { c, h } of isler) {
    yapilan += 1;
    ilerleme?.(yapilan, isler.length);
    if (h.tur === 'zaten') {
      sonuc.zaten += 1;
      continue;
    }
    const ad = sinifAd.get(c) || 'Sınıf';
    const iptalEdilen: BOturum[] = [];
    try {
      for (const s of h.iptal) {
        await oturumIptal(s.id);
        iptalEdilen.push(s);
      }
      await oturumOlustur({ class_id: c, ...p, lesson_date: h.tarih });
      if (h.tur === 'degisecek') sonuc.degisen += 1;
      else sonuc.eklenen += 1;
    } catch (e) {
      // Hedef sınıf dersiz kalmasın: iptal edilenleri geri koy
      for (const s of iptalEdilen) {
        await oturumOlustur({
          class_id: s.class_id,
          teacher_id: s.teacher_id,
          subject: s.subject,
          lesson_date: s.lesson_date,
          start_time: saat5(s.start_time),
          end_time: saat5(s.end_time)
        }).catch(() => {});
      }
      sonuc.atlanan.push({ tarih: h.tarih, sebep: `${ad}: ${e instanceof Error ? e.message : 'Birleştirilemedi'}` });
    }
  }
  return sonuc;
}

/** Kısa sınıf listesi: "11B, 11C" */
export const sinifListesi = (ids: string[], sinifAd: Map<string, string>) => ids.map((c) => sinifAd.get(c) || 'sınıf').join(', ');

/**
 * Çizelgede sürükleme / kaldırma için: ders başka sınıflarla ortaksa birlikte mi yapılsın diye sorar.
 * Bağlı sınıflar (ortak program) zaten birlikte değiştiği için sorulmaz.
 */
export function ortaklarSor(
  durum: Durum,
  o: BOturum,
  sinifAd: Map<string, string>,
  eylem: 'tasi' | 'iptal',
  bagli: string[]
): Durum {
  const esler = [...new Set(birlesikEsler(durum, o).map((s) => s.class_id))].filter((c) => !bagli.includes(c));
  if (!esler.length) return durum;
  const liste = sinifListesi(esler, sinifAd);
  const ne = eylem === 'tasi' ? 'taşınsın' : 'iptal edilsin';
  const birlikte = window.confirm(
    `${o.subject} dersi ${liste} ile ortak (birleşik) ders.\n\n` +
      `Tamam → ${liste} sınıfındaki ders de birlikte ${ne}.\n` +
      `İptal → yalnız bu sınıfın dersi ${ne} (ortaklık bozulur).`
  );
  return birlikte ? ortaklarlaDurum(durum, o.class_id, esler, o.lesson_date) : durum;
}
