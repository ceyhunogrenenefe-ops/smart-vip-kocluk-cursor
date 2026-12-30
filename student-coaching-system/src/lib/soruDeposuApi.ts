import { apiFetch } from './session';

export type Durum = 'taslak' | 'onayli' | 'ret';
export type OzPuan = 'dogru' | 'yanlis' | 'bos';

export type DepoSorusu = {
  kod: string;
  sinav: string;
  sinif: string;
  ders: string;
  konu: string;
  kazanim: string | null;
  tur: 'kapali' | 'acik';
  sekil: boolean;
  zorluk: string | null;
  /** Çözüm videosu var mı */
  video?: boolean;
  secenekler: string[];
  /** Yalnız öğretmen tarafında ve bitmiş testte gelir */
  cevap?: string | null;
  durum?: Durum;
  kilit?: string | null;
};

export type DepoGiris = {
  tip: 'personel' | 'ogrenci' | 'veli';
  onaylayabilir: boolean;
  yonetici: boolean;
  ogrenciler: { id: string; name: string }[];
  siniflar: { id: string; name: string }[];
  sorular: DepoSorusu[];
};

export type KonuSatiri = {
  ders: string;
  konu: string;
  soru: number;
  dogru: number;
  yanlis: number;
  bos: number;
  bekleyen: number;
};

export type TestOzeti = {
  id: string;
  baslik: string;
  soru_sayisi: number;
  sinif_ids: string[];
  ogrenci_ids: string[];
  created_at: string;
  benim?: boolean;
  cozen?: number;
};

export type SonucOzeti = {
  id: string | null;
  test_id: string;
  student_id: string;
  dogru: number;
  yanlis: number;
  bos: number;
  bekleyen: number;
  sure_sn: number | null;
  konular: KonuSatiri[];
  created_at: string | null;
  ogrenci?: string;
};

export type Adresler = Record<string, string | null>;

export type TestDetay = {
  test: { id: string; baslik: string; benim: boolean };
  sonuc_id: string | null;
  sorular: DepoSorusu[];
  gorseller: Adresler;
};

export type SonucDetay = {
  test: { id: string; baslik: string };
  sonuc: SonucOzeti & { cevaplar: Record<string, string>; oz_puan: Record<string, OzPuan> };
  sorular: DepoSorusu[];
  gorseller: Adresler;
  cozumler: Adresler;
  videolar?: Record<string, string>;
  kaydedildi?: boolean;
};

async function oku<T>(res: Response): Promise<T> {
  const j = (await res.json().catch(() => ({}))) as { error?: string; hint?: string };
  if (!res.ok) throw new Error(j.hint || j.error || 'İşlem tamamlanamadı. Biraz sonra tekrar deneyin.');
  return j as T;
}

async function getir<T>(op = '', id = ''): Promise<T> {
  const p = new URLSearchParams();
  if (op) p.set('op', op);
  if (id) p.set('id', id);
  const q = p.toString();
  return oku<T>(await apiFetch(`/api/soru-deposu${q ? `?${q}` : ''}`));
}

async function gonder<T>(op: string, veri: Record<string, unknown>): Promise<T> {
  return oku<T>(await apiFetch('/api/soru-deposu', { method: 'POST', body: JSON.stringify({ op, ...veri }) }));
}

export const depoGiris = () => getir<DepoGiris>();
export const depoTestler = () => getir<{ testler: TestOzeti[]; sonuclar: SonucOzeti[] }>('testler');
export const depoTest = (id: string) => getir<TestDetay>('test', id);
export const depoSonuc = (id: string) => getir<SonucDetay>('sonuc', id);
export const depoTestSonuclari = (id: string) =>
  getir<{ test: TestOzeti; sonuclar: SonucOzeti[] }>('test-sonuclari', id);

export const depoGorsel = (kodlar: string[], cozum = false) =>
  gonder<{ adresler: Adresler }>('gorsel', { kodlar, cozum }).then((r) => r.adresler);
export const depoTestOlustur = (v: { baslik: string; kodlar: string[]; sinif_ids?: string[]; student_id?: string }) =>
  gonder<{ test: TestOzeti }>('test-olustur', v).then((r) => r.test);
export const depoTestBitir = (test_id: string, cevaplar: Record<string, string>, sure_sn: number) =>
  gonder<SonucDetay>('test-bitir', { test_id, cevaplar, sure_sn });
export const depoOzPuan = (sonuc_id: string, oz_puan: Record<string, OzPuan>) =>
  gonder<{ sonuc: SonucDetay['sonuc'] }>('oz-puan', { sonuc_id, oz_puan }).then((r) => r.sonuc);
export const depoAnahtar = (test_id: string) =>
  gonder<{ cevaplar: Record<string, string | null>; cozumler: Adresler; karekodlar?: Adresler }>('anahtar', { test_id });
export const depoKarekod = (kodlar: string[]) =>
  gonder<{ karekodlar: Adresler }>('karekod', { kodlar }).then((r) => r.karekodlar);
export const depoOnay = (kodlar: string[], durum: Durum) =>
  gonder<{ guncellenen: string[] }>('onay', { kodlar, durum });

type Paket = { kayitlar: Record<string, unknown>[]; gorseller: Record<string, string> };

/** Yönetici: hazırlanmış soru paketini (kayıtlar + görseller tek dosyada) depoya yazar. */
export async function depoPaketYukle(dosya: File, ilerleme: (yuklenen: number, toplam: number) => void): Promise<number> {
  let paket: Paket;
  try {
    paket = JSON.parse(await dosya.text()) as Paket;
  } catch {
    throw new Error('Dosya okunamadı. Soru paketi (.json) seçin.');
  }
  if (!Array.isArray(paket.kayitlar) || !paket.gorseller) throw new Error('Bu dosya bir soru paketi değil.');
  const yollar = Object.keys(paket.gorseller);
  let biten = 0;
  for (let i = 0; i < yollar.length; i += 50) {
    const dilim = yollar.slice(i, i + 50);
    const { adresler } = await gonder<{ adresler: Record<string, string> }>('yukleme-url', { yollar: dilim });
    const kuyruk = [...dilim];
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let yol = kuyruk.shift(); yol; yol = kuyruk.shift()) {
          const ham = Uint8Array.from(atob(paket.gorseller[yol]), (c) => c.charCodeAt(0));
          const tip = yol.endsWith('.webp') ? 'image/webp' : 'image/png';
          const r = await fetch(adresler[yol], { method: 'PUT', headers: { 'Content-Type': tip }, body: ham });
          if (!r.ok) throw new Error(`Görsel yüklenemedi: ${yol}`);
          biten += 1;
          ilerleme(biten, yollar.length);
        }
      })
    );
  }
  // Kayıtlar en son yazılır: görseli eksik soru listeye girmez.
  for (let i = 0; i < paket.kayitlar.length; i += 200) {
    await gonder('kaydet', { kayitlar: paket.kayitlar.slice(i, i + 200) });
  }
  return paket.kayitlar.length;
}
