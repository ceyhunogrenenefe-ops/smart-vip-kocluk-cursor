import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  createAylikFatura,
  FATURA_TURU_ADI,
  FazlaFaturaHatasi,
  odemeAnahtari,
  type AylikOdeme,
  type FaturaTuru
} from '../../lib/aylikFaturaApi';
import { todayYmdLocal } from '../../lib/taksitMuhasebe';
import { tarihTr, tl, tutarOku } from './SozlesmeFaturaModal';

type Props = {
  odemeler: AylikOdeme[];
  institutionId?: string;
  onKaydedildi: () => void;
  onKapat: () => void;
};

export default function AylikFaturaModal({ odemeler, institutionId, onKaydedildi, onKapat }: Props) {
  const [no, setNo] = useState('');
  const [tarih, setTarih] = useState(todayYmdLocal());
  const [tur, setTur] = useState<FaturaTuru | ''>(() => {
    const oneriler = new Set(odemeler.map((o) => o.onerilen_tur));
    return oneriler.size === 1 ? odemeler[0].onerilen_tur : '';
  });
  const [tutarlar, setTutarlar] = useState<Record<string, string>>(() =>
    Object.fromEntries(odemeler.map((o) => [odemeAnahtari(o), o.kalan ? String(o.kalan).replace('.', ',') : '']))
  );
  const [aciklama, setAciklama] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState('');

  const kalemler = odemeler.map((o) => ({
    kaynak: o.kaynak,
    kaynak_id: o.kaynak_id,
    tutar: tutarOku(tutarlar[odemeAnahtari(o)] || '')
  }));
  const toplam = kalemler.reduce((t, k) => t + (Number.isFinite(k.tutar) ? Math.round(k.tutar * 100) : 0), 0) / 100;

  const kaydet = async () => {
    if (!no.trim()) return setHata('Fatura numarasını girin.');
    if (!tur) return setHata('Fatura türünü seçin.');
    if (kalemler.some((k) => !Number.isFinite(k.tutar) || k.tutar <= 0)) return setHata('Geçerli bir fatura tutarı girin.');
    const girdi = { institution_id: institutionId, fatura_no: no, fatura_tarihi: tarih, tur, aciklama, kalemler };
    setMesgul(true);
    setHata('');
    try {
      try {
        await createAylikFatura(girdi);
      } catch (e) {
        if (!(e instanceof FazlaFaturaHatasi)) throw e;
        const liste = e.fazla.map((f) => `${f.ad}: kalan ${tl(f.kalan)}, girilen ${tl(f.tutar)}`).join('\n');
        if (!window.confirm(`Fatura tutarı gelen paradan fazla.\n\n${liste}\n\nYine de kaydedilsin mi?`)) return;
        await createAylikFatura({ ...girdi, fazla_onay: true });
      }
      onKaydedildi();
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'Fatura kaydedilemedi');
    } finally {
      setMesgul(false);
    }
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
        aria-labelledby="aylik-fatura-title"
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-600 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="aylik-fatura-title" className="text-base font-semibold text-slate-900 dark:text-white">
          Fatura işle
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Yalnız imzalanmış faturayı girin. Bu ekran e-Arşiv’de fatura kesmez, kaydını tutar.
        </p>

        <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
          {odemeler.map((o) => {
            const k = odemeAnahtari(o);
            return (
              <li key={k} className="flex items-center justify-between gap-3 px-3 py-2 text-xs text-slate-700 dark:text-slate-200">
                <span className="min-w-0 break-words">
                  <strong>{o.ad}</strong> · {tarihTr(o.tarih)}
                  <br />
                  {o.kalan === null
                    ? `Gelen ${o.gelen.toLocaleString('tr-TR')} ${o.para_birimi}; TL karşılığını yazın`
                    : `Kalan ${tl(o.kalan)}`}
                </span>
                <input
                  aria-label={`${o.ad} için fatura tutarı (TL)`}
                  value={tutarlar[k]}
                  onChange={(e) => setTutarlar((p) => ({ ...p, [k]: e.target.value }))}
                  inputMode="decimal"
                  className="w-28 shrink-0 rounded-lg border border-slate-300 px-2 py-1.5 text-right text-sm dark:border-slate-600 dark:bg-slate-950"
                />
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-right text-sm text-slate-700 dark:text-slate-200">
          Fatura toplamı (KDV dahil): <strong>{tl(toplam)}</strong>
        </p>

        <label className={etiket}>
          Fatura türü
          <select value={tur} onChange={(e) => setTur(e.target.value as FaturaTuru | '')} className={alan}>
            <option value="">Seçin</option>
            {Object.entries(FATURA_TURU_ADI).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className={etiket}>
            Fatura no
            <input value={no} onChange={(e) => setNo(e.target.value)} placeholder="GIB2026…" maxLength={40} className={alan} />
          </label>
          <label className={etiket}>
            Fatura tarihi
            <input type="date" value={tarih} onChange={(e) => setTarih(e.target.value)} className={alan} />
          </label>
        </div>
        <label className={etiket}>
          Açıklama (isteğe bağlı)
          <input value={aciklama} onChange={(e) => setAciklama(e.target.value)} maxLength={300} className={alan} />
        </label>

        {hata ? <p role="alert" className="mt-3 text-xs font-semibold text-red-700">{hata}</p> : null}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={mesgul}
            onClick={onKapat}
            className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-600 dark:text-slate-200"
          >
            Vazgeç
          </button>
          <button
            type="button"
            disabled={mesgul}
            onClick={() => void kaydet()}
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
