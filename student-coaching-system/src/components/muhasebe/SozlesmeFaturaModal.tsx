import React, { useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { formatUcretWithCurrency, type ParentSignContractRow } from '../../lib/parentSignApi';
import {
  createSozlesmeFaturasi,
  deleteSozlesmeFaturasi,
  faturaToplami,
  type FaturaDurumu,
  type SozlesmeFatura
} from '../../lib/sozlesmeFaturaApi';
import { todayYmdLocal } from '../../lib/taksitMuhasebe';

export const FATURA_ETIKET: Record<FaturaDurumu, { ad: string; cls: string }> = {
  kesilmedi: { ad: 'Fatura kesilmedi', cls: 'border-red-200 bg-red-50 text-red-800' },
  kismen: { ad: 'Kısmen kesildi', cls: 'border-amber-300 bg-amber-50 text-amber-900' },
  kesildi: { ad: 'Fatura kesildi', cls: 'border-emerald-300 bg-emerald-50 text-emerald-800' }
};

type EtiketProps = { durum: FaturaDurumu; row: ParentSignContractRow; faturalar: SozlesmeFatura[]; onClick: () => void };

export function FaturaEtiketi({ durum, row, faturalar, onClick }: EtiketProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Fatura bilgilerini aç"
      data-test="fatura-etiketi"
      className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold hover:brightness-95 ${FATURA_ETIKET[durum].cls}`}
    >
      {FATURA_ETIKET[durum].ad}
      {faturalar.length ? (
        <span className="block font-normal">
          {tl(faturaToplami(faturalar))} / {formatUcretWithCurrency(row.ucret, row.para_birimi)}
        </span>
      ) : null}
    </button>
  );
}

export const tl = (n: number) => `${n.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} TL`;
export const tarihTr = (ymd: string) => ymd.slice(0, 10).split('-').reverse().join('.');

/** "50.000", "50.000,50", "50000.5" → sayı */
export function tutarOku(raw: string): number {
  const s = raw.replace(/\s|TL/gi, '');
  if (s.includes(',')) return Number(s.replace(/\./g, '').replace(',', '.'));
  return Number(/^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s);
}

type Props = {
  row: ParentSignContractRow;
  faturalar: SozlesmeFatura[];
  onEklendi: (f: SozlesmeFatura) => void;
  onSilindi: (id: string) => void;
  onKapat: () => void;
};

export default function SozlesmeFaturaModal({ row, faturalar, onEklendi, onSilindi, onKapat }: Props) {
  const dovizli = String(row.para_birimi || 'TRY').toUpperCase() !== 'TRY';
  const toplam = faturaToplami(faturalar);
  const kalan = dovizli ? 0 : Math.max(0, Math.round((Number(row.ucret) - toplam) * 100) / 100);
  const [no, setNo] = useState('');
  const [tarih, setTarih] = useState(todayYmdLocal());
  const [tutar, setTutar] = useState(kalan > 0 ? String(kalan).replace('.', ',') : '');
  const [tamami, setTamami] = useState(false);
  const [aciklama, setAciklama] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState('');

  const calistir = async (is: () => Promise<void>) => {
    setMesgul(true);
    setHata('');
    try {
      await is();
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'İşlem tamamlanamadı');
    } finally {
      setMesgul(false);
    }
  };

  const kaydet = () => {
    const n = tutarOku(tutar);
    if (!Number.isFinite(n) || n <= 0) {
      setHata('Geçerli bir fatura tutarı girin.');
      return;
    }
    void calistir(async () => {
      onEklendi(
        await createSozlesmeFaturasi({
          contract_id: row.id,
          fatura_no: no,
          fatura_tarihi: tarih,
          tutar: n,
          tamami,
          aciklama
        })
      );
      onKapat();
    });
  };

  const sil = (f: SozlesmeFatura) => {
    if (!window.confirm(`${tl(Number(f.tutar))} tutarındaki fatura kaydı silinsin mi? (e-Arşiv'deki fatura iptal olmaz.)`)) return;
    void calistir(async () => {
      await deleteSozlesmeFaturasi(f.id);
      onSilindi(f.id);
    });
  };

  const alan =
    'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal dark:border-slate-600 dark:bg-slate-950';
  const etiket = 'mt-3 block text-xs font-semibold text-slate-700 dark:text-slate-200';

  return (
    <div
      className="fixed inset-0 z-[210] flex items-start justify-center overflow-y-auto bg-black/50 px-3 py-10 backdrop-blur-sm"
      role="presentation"
      onClick={() => !mesgul && onKapat()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sozlesme-fatura-title"
        data-test="sozlesme-fatura-modali"
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-600 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="sozlesme-fatura-title" className="text-base font-semibold text-slate-900 dark:text-white">
          Fatura kaydı
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          {`${row.veli_ad} ${row.veli_soyad}`.trim()} · Öğrenci: {`${row.ogrenci_ad} ${row.ogrenci_soyad}`.trim()} ·{' '}
          {row.contract_number}
        </p>
        <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">
          Sözleşme: <strong>{formatUcretWithCurrency(row.ucret, row.para_birimi)}</strong> · Faturalanan:{' '}
          <strong>{tl(toplam)}</strong>
          {dovizli ? null : (
            <>
              {' '}
              · Kalan: <strong>{tl(kalan)}</strong>
            </>
          )}
        </p>

        {faturalar.length ? (
          <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
            {faturalar.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-slate-700 dark:text-slate-200">
                <span className="min-w-0 break-words">
                  <strong>{tl(Number(f.tutar))}</strong> · {tarihTr(f.fatura_tarihi)} · {f.fatura_no || 'No girilmedi'}
                  {f.tamami ? ' · Tamamı' : ''}
                  {f.aciklama ? ` · ${f.aciklama}` : ''}
                </span>
                <button
                  type="button"
                  disabled={mesgul}
                  onClick={() => sil(f)}
                  aria-label="Fatura kaydını sil"
                  className="shrink-0 rounded p-1 text-red-600 hover:bg-red-50 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <label className={etiket}>
          Fatura no
          <input value={no} onChange={(e) => setNo(e.target.value)} placeholder="GIB2026…" maxLength={40} className={alan} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className={etiket}>
            Fatura tarihi
            <input type="date" value={tarih} onChange={(e) => setTarih(e.target.value)} className={alan} />
          </label>
          <label className={etiket}>
            Tutar (TL, KDV dahil)
            <input value={tutar} onChange={(e) => setTutar(e.target.value)} inputMode="decimal" className={alan} />
          </label>
        </div>
        <label className={etiket}>
          Açıklama (isteğe bağlı)
          <input value={aciklama} onChange={(e) => setAciklama(e.target.value)} maxLength={300} className={alan} />
        </label>
        <label className="mt-3 flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200">
          <input type="checkbox" checked={tamami} onChange={(e) => setTamami(e.target.checked)} className="mt-0.5" />
          Tutar farklı olsa da bu sözleşmenin tamamı faturalandı say
        </label>

        {hata ? <p role="alert" className="mt-3 text-xs font-semibold text-red-700">{hata}</p> : null}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={mesgul}
            onClick={onKapat}
            className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-600 dark:text-slate-200"
          >
            Kapat
          </button>
          <button
            type="button"
            disabled={mesgul}
            onClick={kaydet}
            data-test="fatura-kaydet"
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-600 disabled:opacity-50"
          >
            {mesgul ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Faturayı kaydet
          </button>
        </div>
      </div>
    </div>
  );
}
