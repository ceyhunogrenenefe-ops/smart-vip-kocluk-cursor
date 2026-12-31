import { apiFetch } from './session';

export type SozlesmeFatura = {
  id: string;
  contract_id: string;
  fatura_no: string | null;
  fatura_tarihi: string;
  tutar: number;
  tamami: boolean;
  aciklama: string;
};

export type FaturaDurumu = 'kesilmedi' | 'kismen' | 'kesildi';

type SozlesmeUcreti = { ucret: number; para_birimi?: string | null };

/** Fatura TL kesilir; dövizli sözleşmede tutarlar karşılaştırılamaz, yalnız "tamamı" işareti geçerlidir. */
export function faturaDurumu(s: SozlesmeUcreti, faturalar: SozlesmeFatura[]): FaturaDurumu {
  if (!faturalar.length) return 'kesilmedi';
  if (faturalar.some((f) => f.tamami)) return 'kesildi';
  const tl = String(s.para_birimi || 'TRY').toUpperCase() === 'TRY';
  const ucret = Number(s.ucret) || 0;
  return tl && ucret > 0 && faturaToplami(faturalar) >= ucret ? 'kesildi' : 'kismen';
}

export function faturaToplami(faturalar: SozlesmeFatura[]): number {
  return faturalar.reduce((t, f) => t + Math.round(Number(f.tutar) * 100), 0) / 100;
}

async function oku<T>(res: Response): Promise<T> {
  const j = (await res.json().catch(() => ({}))) as { data?: T; error?: string };
  if (!res.ok) throw new Error(j.error || `API ${res.status}`);
  return j.data as T;
}

export async function listSozlesmeFaturalari(): Promise<SozlesmeFatura[]> {
  return (await oku<SozlesmeFatura[]>(await apiFetch('/api/parent-sign-invoices'))) || [];
}

export async function createSozlesmeFaturasi(girdi: {
  contract_id: string;
  fatura_no: string;
  fatura_tarihi: string;
  tutar: number;
  tamami: boolean;
  aciklama: string;
}): Promise<SozlesmeFatura> {
  return oku<SozlesmeFatura>(
    await apiFetch('/api/parent-sign-invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(girdi)
    })
  );
}

export async function deleteSozlesmeFaturasi(id: string): Promise<void> {
  await oku<unknown>(
    await apiFetch(`/api/parent-sign-invoices?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
  );
}
