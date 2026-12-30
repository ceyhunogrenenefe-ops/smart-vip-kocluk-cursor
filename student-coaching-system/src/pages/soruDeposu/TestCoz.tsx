import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { depoTestBitir, type SonucDetay, type TestDetay } from '../../lib/soruDeposuApi';

type Taslak = { cevaplar: Record<string, string>; bas: number };
const anahtar = (id: string) => `soru-deposu-test-${id}`;

/** Yarım kalan test aynı cihazda kaldığı yerden sürer. */
function taslakOku(id: string): Taslak {
  try {
    const t = JSON.parse(localStorage.getItem(anahtar(id)) || '') as Taslak;
    if (t && typeof t.bas === 'number' && t.cevaplar) return t;
  } catch {
    /* taslak yok */
  }
  return { cevaplar: {}, bas: Date.now() };
}

export default function TestCoz({
  detay,
  ogrenci,
  onBitti,
  onGeri
}: {
  detay: TestDetay;
  /** Öğrenci değilse sonuç kaydedilmez, yalnız denenir */
  ogrenci: boolean;
  onBitti: (s: SonucDetay) => void;
  onGeri: () => void;
}) {
  const id = detay.test.id;
  const [ilk] = useState(() => taslakOku(id));
  const [cevaplar, setCevaplar] = useState(ilk.cevaplar);
  const [bitiyor, setBitiyor] = useState(false);
  const bas = useRef(ilk.bas);

  useEffect(() => {
    try {
      localStorage.setItem(anahtar(id), JSON.stringify({ cevaplar, bas: bas.current }));
    } catch {
      /* depolama kapalı: test yine çözülür */
    }
  }, [cevaplar, id]);

  const yaz = (kod: string, v: string) =>
    setCevaplar((c) => {
      const y = { ...c };
      if (v) y[kod] = v;
      else delete y[kod];
      return y;
    });

  const dolu = detay.sorular.filter((s) => cevaplar[s.kod]?.trim()).length;

  const bitir = async () => {
    const bos = detay.sorular.length - dolu;
    if (!window.confirm(bos ? `${bos} soru boş. Testi bitirmek istiyor musunuz?` : 'Testi bitirmek istiyor musunuz?')) return;
    setBitiyor(true);
    try {
      const s = await depoTestBitir(id, cevaplar, Math.round((Date.now() - bas.current) / 1000));
      localStorage.removeItem(anahtar(id));
      onBitti(s);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Test bitirilemedi. Cevaplarınız duruyor, tekrar deneyin.');
      setBitiyor(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-sm">
        <button type="button" onClick={onGeri} className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">
          <ArrowLeft className="h-4 w-4" /> Geri
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900">{detay.test.baslik}</p>
          <p className="text-xs text-slate-600">
            {dolu} / {detay.sorular.length} cevaplandı{ogrenci ? '' : ' · deneme amaçlı, sonuç kaydedilmez'}
          </p>
        </div>
        <button
          type="button"
          disabled={bitiyor}
          onClick={() => void bitir()}
          className="inline-flex items-center gap-2 rounded-lg bg-[#173b70] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {bitiyor ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Testi bitir
        </button>
      </div>

      {detay.sorular.map((s, i) => (
        <section key={s.kod} className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="mb-2 text-sm font-bold text-slate-700">{i + 1}. soru</h2>
          {detay.gorseller[s.kod] ? (
            <img src={detay.gorseller[s.kod] || ''} alt={`${i + 1}. soru, ${s.konu}`} className="mx-auto w-full max-w-2xl" />
          ) : (
            <p className="text-sm text-red-700">Soru görseli açılamadı. Sayfayı yenileyin.</p>
          )}
          {s.tur === 'acik' ? (
            <textarea
              aria-label={`${i + 1}. sorunun cevabı`}
              value={cevaplar[s.kod] || ''}
              onChange={(e) => yaz(s.kod, e.target.value)}
              maxLength={4000}
              placeholder="Cevabınızı buraya yazın ya da kâğıda çözün"
              className="mt-3 min-h-24 w-full rounded-lg border border-slate-300 p-3 text-sm"
            />
          ) : (
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              {s.secenekler.map((h) => (
                <button
                  key={h}
                  type="button"
                  aria-pressed={cevaplar[s.kod] === h}
                  onClick={() => yaz(s.kod, cevaplar[s.kod] === h ? '' : h)}
                  className={`h-11 min-w-12 rounded-lg border font-semibold ${
                    cevaplar[s.kod] === h ? 'border-[#173b70] bg-[#173b70] text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-slate-500'
                  }`}
                >
                  {h}
                </button>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
