import { apiFetch } from './session';
import { PAYMENT_TYPE_LABELS, type PaymentType } from './studentPaymentTrackerApi';
import type { FaturaDurumu } from './sozlesmeFaturaApi';

export type FaturaTuru = 'danismanlik' | 'kitap' | 'diger';

export const FATURA_TURU_ADI: Record<FaturaTuru, string> = {
  danismanlik: 'Eğitim danışmanlığı (KDV %10)',
  kitap: 'Kitap (KDV %0)',
  diger: 'Diğer'
};

export type AylikOdeme = {
  kaynak: 'odeme' | 'siparis' | 'ozel_ders';
  kaynak_id: string;
  institution_id: string | null;
  contract_id: string | null;
  ad: string;
  ogrenci: string;
  aciklama: string;
  odeme_turu: string;
  onerilen_tur: FaturaTuru | '';
  tarih: string;
  gelen: number;
  para_birimi: string;
  faturalanan: number;
  /** Dövizli ödemede hesaplanamaz → null */
  kalan: number | null;
  durum: FaturaDurumu;
  /** Sözleşme ekranından girilmiş ama bir ödemeye bağlanmamış fatura toplamı (TL) */
  sozlesme_bagsiz: number;
  /** Aynı tutar, yakın tarih: aynı para iki kez kayıtlı olabilir */
  olasi_cift: string | null;
};

export type AyinFaturasi = {
  id: string;
  alici_ad: string;
  fatura_no: string | null;
  fatura_tarihi: string;
  tutar: number;
  tur: FaturaTuru | null;
  aciklama: string;
  baglar: { etiket: string; tutar: number }[];
};

export type AylikFaturaVerisi = {
  satirlar: AylikOdeme[];
  ozet: { gelen: number; faturalanan: number; kalan: number; dovizli: number };
  faturalar: AyinFaturasi[];
};

export type FazlaKalem = { ad: string; kalan: number; tutar: number };

/** Fatura kalan tutarı aşıyor; kullanıcı onaylarsa fazla_onay ile yeniden gönderilir. */
export class FazlaFaturaHatasi extends Error {
  constructor(mesaj: string, readonly fazla: FazlaKalem[]) {
    super(mesaj);
  }
}

export const odemeAnahtari = (o: Pick<AylikOdeme, 'kaynak' | 'kaynak_id'>) => `${o.kaynak}:${o.kaynak_id}`;

export function odemeTuruAdi(tur: string): string {
  return tur === 'site' ? 'Site satışı' : PAYMENT_TYPE_LABELS[tur as PaymentType] || tur;
}

export async function getAylikFaturalar(month: string, institutionId?: string): Promise<AylikFaturaVerisi> {
  const q = new URLSearchParams({ month });
  if (institutionId) q.set('institution_id', institutionId);
  const res = await apiFetch(`/api/monthly-invoices?${q}`);
  const j = (await res.json().catch(() => ({}))) as { data?: AylikFaturaVerisi; error?: string };
  if (!res.ok || !j.data) throw new Error(j.error || `API ${res.status}`);
  return j.data;
}

export async function createAylikFatura(girdi: {
  institution_id?: string;
  fatura_no: string;
  fatura_tarihi: string;
  tur: FaturaTuru;
  aciklama: string;
  kalemler: { kaynak: string; kaynak_id: string; tutar: number }[];
  fazla_onay?: boolean;
}): Promise<void> {
  const res = await apiFetch('/api/monthly-invoices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(girdi)
  });
  const j = (await res.json().catch(() => ({}))) as { error?: string; code?: string; fazla?: FazlaKalem[] };
  if (res.ok) return;
  if (j.code === 'fazla') throw new FazlaFaturaHatasi(j.error || '', j.fazla || []);
  throw new Error(j.error || `API ${res.status}`);
}
