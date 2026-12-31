import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import {
  FATURA_TURU_ADI,
  getAylikFaturalar,
  odemeAnahtari,
  odemeTuruAdi,
  type AyinFaturasi,
  type AylikFaturaVerisi,
  type AylikOdeme
} from '../../lib/aylikFaturaApi';
import { deleteSozlesmeFaturasi } from '../../lib/sozlesmeFaturaApi';
import { todayYmdLocal } from '../../lib/taksitMuhasebe';
import AylikFaturaModal from './AylikFaturaModal';
import { FATURA_ETIKET, tarihTr, tl } from './SozlesmeFaturaModal';

const kucuk = (s: string) => s.toLocaleLowerCase('tr-TR');

export default function AylikFaturalarPanel({ onOdemeEkle }: { onOdemeEkle: () => void }) {
  const { effectiveUser } = useAuth();
  const { activeInstitutionId } = useApp();
  const isSuper = effectiveUser?.role === 'super_admin';
  const institutionId = String(
    isSuper
      ? activeInstitutionId || effectiveUser?.institution_id || ''
      : effectiveUser?.institution_id || activeInstitutionId || ''
  ).trim();

  const [ay, setAy] = useState(() => todayYmdLocal().slice(0, 7));
  const [veri, setVeri] = useState<AylikFaturaVerisi | null>(null);
  const [yukleniyor, setYukleniyor] = useState(true);
  const [hata, setHata] = useState('');
  const [durum, setDurum] = useState('');
  const [arama, setArama] = useState('');
  const [secili, setSecili] = useState<Set<string>>(new Set());
  const [modal, setModal] = useState<AylikOdeme[] | null>(null);
  const [silinen, setSilinen] = useState('');
  const istek = useRef(0);

  const yukle = useCallback(async () => {
    if (!/^\d{4}-\d{2}$/.test(ay)) return;
    // Ay hızlı değiştirilirse geç gelen eski cevap ekrana yazılmasın.
    const no = ++istek.current;
    setYukleniyor(true);
    setHata('');
    try {
      const v = await getAylikFaturalar(ay, institutionId || undefined);
      if (no !== istek.current) return;
      setVeri(v);
      setSecili(new Set());
    } catch (e) {
      if (no !== istek.current) return;
      setVeri(null);
      setHata(e instanceof Error ? e.message : 'Liste yüklenemedi');
    } finally {
      if (no === istek.current) setYukleniyor(false);
    }
  }, [ay, institutionId]);

  useEffect(() => {
    void yukle();
  }, [yukle]);

  const satirlar = useMemo(() => {
    const q = kucuk(arama.trim());
    return (veri?.satirlar || []).filter(
      (s) =>
        (!durum || (durum === 'acik' ? s.durum !== 'kesildi' : s.durum === 'kesildi')) &&
        (!q || kucuk(`${s.ad} ${s.ogrenci} ${s.aciklama}`).includes(q))
    );
  }, [veri, durum, arama]);
  const seciliOdemeler = (veri?.satirlar || []).filter((s) => secili.has(odemeAnahtari(s)));

  const sec = (k: string) =>
    setSecili((p) => {
      const n = new Set(p);
      if (!n.delete(k)) n.add(k);
      return n;
    });

  const faturaSil = async (f: AyinFaturasi) => {
    if (!window.confirm(`${f.fatura_no || tl(Number(f.tutar))} kaydı silinsin mi? (e-Arşiv'deki fatura iptal olmaz.)`)) return;
    setSilinen(f.id);
    try {
      await deleteSozlesmeFaturasi(f.id);
      toast.success('Fatura kaydı silindi');
      await yukle();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Fatura kaydı silinemedi');
    } finally {
      setSilinen('');
    }
  };

  const kutu = 'rounded-lg border border-slate-200 px-2.5 py-2 text-sm dark:border-slate-600 dark:bg-slate-900';
  const th = 'px-3 py-2 font-semibold';

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">Aylık faturalar</h2>
          <p className="mt-0.5 max-w-xl text-sm text-slate-600 dark:text-slate-400">
            O ay gelen ödemeler ve onlara kesilen faturalar. Listede olmayan ödemeyi{' '}
            <button type="button" onClick={onOdemeEkle} className="font-semibold text-indigo-700 underline dark:text-indigo-300">
              Öğrenci ödemeleri
            </button>{' '}
            sekmesinden ekleyin.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-slate-500">
            Ay
            <input type="month" value={ay} onChange={(e) => setAy(e.target.value)} className={`mt-1 block ${kutu}`} />
          </label>
          <select aria-label="Fatura durumu" value={durum} onChange={(e) => setDurum(e.target.value)} className={kutu}>
            <option value="">Tümü</option>
            <option value="acik">Faturası eksik olanlar</option>
            <option value="kesildi">Faturası kesilenler</option>
          </select>
          <input
            type="search"
            aria-label="Listede ara"
            placeholder="Veli ya da öğrenci ara"
            value={arama}
            onChange={(e) => setArama(e.target.value)}
            className={kutu}
          />
        </div>
      </div>

      {hata ? (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Liste yüklenemedi: {hata}{' '}
          <button type="button" onClick={() => void yukle()} className="font-semibold underline">
            Yeniden dene
          </button>
        </p>
      ) : null}

      {yukleniyor && !veri ? (
        <p className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Yükleniyor…
        </p>
      ) : null}

      {veri ? (
        <div className={yukleniyor ? 'space-y-4 opacity-50' : 'space-y-4'} aria-busy={yukleniyor}>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {(
              [
                ['Gelen', veri.ozet.gelen],
                ['Faturalanan', veri.ozet.faturalanan],
                ['Faturası kalan', veri.ozet.kalan]
              ] as const
            ).map(([ad, n]) => (
              <div key={ad} className="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-900">
                <dt className="text-xs text-slate-500 dark:text-slate-400">{ad}</dt>
                <dd className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{tl(n)}</dd>
              </div>
            ))}
          </dl>
          {veri.ozet.dovizli ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {veri.ozet.dovizli} dövizli ödeme listede var, TL toplamlarına katılmadı.
            </p>
          ) : null}

          {seciliOdemeler.length ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-sm text-indigo-900 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-100">
              <span>{seciliOdemeler.length} ödeme seçildi</span>
              <button
                type="button"
                disabled={yukleniyor}
                onClick={() => setModal(seciliOdemeler)}
                className="rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-600"
              >
                Tek faturada işle
              </button>
            </div>
          ) : null}

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
            <table className="w-full min-w-[760px] text-left text-sm text-slate-800 dark:text-slate-100">
              <thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                <tr>
                  <th className={th}><span className="sr-only">Seç</span></th>
                  <th className={th}>Veli</th>
                  <th className={th}>Ödeme</th>
                  <th className={`${th} text-right`}>Gelen</th>
                  <th className={`${th} text-right`}>Faturalanan</th>
                  <th className={`${th} text-right`}>Kalan</th>
                  <th className={th}>Durum</th>
                  <th className={th}><span className="sr-only">İşlem</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {satirlar.map((s) => {
                  const k = odemeAnahtari(s);
                  return (
                    <tr key={k} className="align-top">
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          aria-label={`${s.ad} ödemesini seç`}
                          checked={secili.has(k)}
                          disabled={s.durum === 'kesildi'}
                          onChange={() => sec(k)}
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold">{s.ad}</div>
                        {s.ogrenci && kucuk(s.ogrenci) !== kucuk(s.ad) ? (
                          <div className="text-xs text-slate-500 dark:text-slate-400">{s.ogrenci}</div>
                        ) : null}
                      </td>
                      <td className="max-w-[260px] px-3 py-2.5">
                        <div>
                          {odemeTuruAdi(s.odeme_turu)}
                          {s.kaynak === 'ozel_ders' ? '' : ` · ${tarihTr(s.tarih)}`}
                        </div>
                        {s.aciklama ? (
                          <div className="line-clamp-2 break-words text-xs text-slate-500 dark:text-slate-400" title={s.aciklama}>
                            {s.aciklama}
                          </div>
                        ) : null}
                        {s.olasi_cift ? (
                          <div className="mt-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                            Aynı ödeme iki kez kayıtlı olabilir: {s.olasi_cift}
                          </div>
                        ) : null}
                        {s.sozlesme_bagsiz ? (
                          <div className="mt-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                            Sözleşmesine aya bağlanmadan {tl(s.sozlesme_bagsiz)} fatura girilmiş
                          </div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                        {s.kalan === null ? `${s.gelen.toLocaleString('tr-TR')} ${s.para_birimi}` : tl(s.gelen)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{tl(s.faturalanan)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">
                        {s.kalan === null ? '—' : tl(s.kalan)}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`inline-block whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold ${FATURA_ETIKET[s.durum].cls}`}>
                          {FATURA_ETIKET[s.durum].ad}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {s.durum === 'kesildi' ? null : (
                          <button
                            type="button"
                            disabled={yukleniyor}
                            onClick={() => setModal([s])}
                            className="whitespace-nowrap rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-600"
                          >
                            Fatura işle
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {satirlar.length ? null : (
              <p className="px-4 py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                {veri.satirlar.length ? 'Bu filtreye uyan ödeme yok.' : 'Bu ay için kayıtlı ödeme yok.'}
              </p>
            )}
          </div>

          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Bu ay tarihli faturalar</h3>
            {veri.faturalar.length ? (
              <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
                {veri.faturalar.map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm text-slate-800 dark:text-slate-100">
                    <span className="min-w-0 break-words">
                      <strong>{f.alici_ad}</strong> · {tl(Number(f.tutar))} · {f.tur ? FATURA_TURU_ADI[f.tur] : 'Tür girilmedi'}
                      <span className="block text-xs text-slate-500 dark:text-slate-400">
                        {f.fatura_no || 'No girilmedi'} · {tarihTr(f.fatura_tarihi)}
                        {f.aciklama ? ` · ${f.aciklama}` : ''}
                        {f.baglar.length
                          ? f.baglar.map((b) => ` · ${b.etiket}: ${tl(Number(b.tutar))}`).join('')
                          : ' · Bir ödemeye bağlanmamış'}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={silinen === f.id}
                      onClick={() => void faturaSil(f)}
                      aria-label={`${f.fatura_no || f.alici_ad} fatura kaydını sil`}
                      className="shrink-0 rounded p-1 text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Henüz fatura işlenmedi.</p>
            )}
          </div>
        </div>
      ) : null}

      {modal ? (
        <AylikFaturaModal
          odemeler={modal}
          institutionId={institutionId || undefined}
          onKapat={() => setModal(null)}
          onKaydedildi={() => {
            setModal(null);
            toast.success('Fatura işlendi');
            void yukle();
          }}
        />
      ) : null}
    </section>
  );
}
