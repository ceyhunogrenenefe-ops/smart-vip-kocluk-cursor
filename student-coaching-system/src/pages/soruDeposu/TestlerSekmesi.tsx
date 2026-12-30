import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  depoAnahtar,
  depoTest,
  depoTestler,
  depoTestSonuclari,
  type DepoGiris,
  type KonuSatiri,
  type SonucOzeti,
  type TestOzeti
} from '../../lib/soruDeposuApi';
import { kagitPenceresi, kagitYaz } from './kagit';
import { KonuTablosu } from './SonucGorunumu';

const dugme = 'rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const anaDugme = 'rounded-lg bg-[#173b70] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';
const tarih = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

/** Bitmiş testlerin konu toplamı: en zayıf konu en üstte. */
export function konuTopla(sonuclar: SonucOzeti[]): KonuSatiri[] {
  const m = new Map<string, KonuSatiri>();
  for (const s of sonuclar)
    for (const k of s.konular) {
      const id = `${k.ders}|${k.konu}`;
      const o = m.get(id) || { ders: k.ders, konu: k.konu, soru: 0, dogru: 0, yanlis: 0, bos: 0, bekleyen: 0 };
      for (const a of ['soru', 'dogru', 'yanlis', 'bos', 'bekleyen'] as const) o[a] += k[a];
      m.set(id, o);
    }
  const oran = (k: KonuSatiri) => (k.soru - k.bekleyen ? k.dogru / (k.soru - k.bekleyen) : 2);
  return [...m.values()].sort((a, b) => oran(a) - oran(b) || b.soru - a.soru);
}

export default function TestlerSekmesi({
  giris,
  studentId,
  onCoz,
  onSonuc
}: {
  giris: DepoGiris;
  /** Veli panelinde seçili çocuk */
  studentId?: string;
  onCoz: (testId: string) => Promise<void>;
  onSonuc: (sonucId: string) => Promise<void>;
}) {
  const [veri, setVeri] = useState<{ testler: TestOzeti[]; sonuclar: SonucOzeti[] } | null>(null);
  const [hata, setHata] = useState('');
  const [mesgul, setMesgul] = useState('');
  const [acik, setAcik] = useState<{ id: string; sonuclar: SonucOzeti[] } | null>(null);

  const yukle = useCallback(() => {
    setHata('');
    depoTestler()
      .then(setVeri)
      .catch((e: Error) => setHata(e.message));
  }, []);
  useEffect(yukle, [yukle]);

  const calistir = async (id: string, is: () => Promise<void>) => {
    setMesgul(id);
    try {
      await is();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    } finally {
      setMesgul('');
    }
  };

  const yazdir = (t: TestOzeti, anahtarli: boolean) =>
    calistir(t.id, async () => {
      const w = kagitPenceresi();
      try {
        const [d, a] = await Promise.all([depoTest(t.id), anahtarli ? depoAnahtar(t.id) : undefined]);
        kagitYaz(w, d.sorular, d.gorseller, { baslik: t.baslik }, a, a?.karekodlar);
      } catch (e) {
        w.close();
        throw e;
      }
    });

  if (hata)
    return (
      <p className="rounded-xl bg-red-50 p-4 text-sm text-red-800">
        {hata}{' '}
        <button type="button" onClick={yukle} className="font-semibold underline">
          Tekrar dene
        </button>
      </p>
    );
  if (!veri)
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-7 w-7 animate-spin text-slate-400" />
      </div>
    );

  const personel = giris.tip === 'personel';
  const testler = studentId ? veri.testler.filter((t) => t.ogrenci_ids.includes(studentId)) : veri.testler;
  const sonuclar = studentId ? veri.sonuclar.filter((s) => s.student_id === studentId) : veri.sonuclar;
  const sinifAdi = new Map(giris.siniflar.map((c) => [c.id, c.name]));

  return (
    <div className="space-y-4">
      {!personel && sonuclar.length ? (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="mb-1 font-bold text-slate-900">Konu durumu</h2>
          <p className="mb-3 text-sm text-slate-600">Bitirilen {sonuclar.length} testin toplamı. En çok çalışılması gereken konu en üstte.</p>
          <KonuTablosu konular={konuTopla(sonuclar)} />
        </section>
      ) : null}
      {!testler.length ? (
        <p className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          Henüz test yok. Soru deposundan soruları seçip ilk testi hazırlayın.
        </p>
      ) : null}
      {testler.map((t) => {
        const s = sonuclar.find((x) => x.test_id === t.id);
        return (
          <section key={t.id} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1 basis-56">
                <h3 className="font-semibold text-slate-900">{t.baslik}</h3>
                <p className="text-sm text-slate-600">
                  {[
                    `${t.soru_sayisi} soru`,
                    tarih(t.created_at),
                    personel && t.sinif_ids.length ? t.sinif_ids.map((c) => sinifAdi.get(c) || 'Sınıf').join(', ') : '',
                    personel ? `${t.cozen || 0} öğrenci çözdü` : t.benim ? '' : 'Öğretmenden',
                    s ? `${s.dogru} doğru, ${s.yanlis} yanlış, ${s.bos} boş` : ''
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {s?.id ? (
                  <button type="button" className={anaDugme} disabled={mesgul === t.id} onClick={() => void calistir(t.id, () => onSonuc(s.id as string))}>
                    Sonucu aç
                  </button>
                ) : (
                  <button type="button" className={giris.tip === 'ogrenci' ? anaDugme : dugme} disabled={mesgul === t.id} onClick={() => void calistir(t.id, () => onCoz(t.id))}>
                    {giris.tip === 'ogrenci' ? 'Çöz' : 'Dene'}
                  </button>
                )}
                {personel ? (
                  <button
                    type="button"
                    className={dugme}
                    disabled={mesgul === t.id || !t.cozen}
                    aria-expanded={acik?.id === t.id}
                    onClick={() =>
                      acik?.id === t.id
                        ? setAcik(null)
                        : void calistir(t.id, async () => setAcik({ id: t.id, sonuclar: (await depoTestSonuclari(t.id)).sonuclar }))
                    }
                  >
                    Sonuçlar
                  </button>
                ) : null}
                <button type="button" className={dugme} disabled={mesgul === t.id} onClick={() => void yazdir(t, false)}>
                  Yazdır
                </button>
                {t.benim && giris.tip !== 'ogrenci' ? (
                  <button type="button" className={dugme} disabled={mesgul === t.id} onClick={() => void yazdir(t, true)}>
                    Cevap anahtarı
                  </button>
                ) : null}
              </div>
            </div>
            {acik?.id === t.id ? (
              <div className="mt-4 space-y-4 border-t border-slate-200 pt-4">
                <ul className="divide-y divide-slate-100">
                  {acik.sonuclar.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                      <span className="flex-1 font-medium text-slate-800">{r.ogrenci}</span>
                      <span className="tabular-nums text-slate-600">
                        {r.dogru} doğru, {r.yanlis} yanlış, {r.bos} boş
                      </span>
                      <button type="button" className={dugme} onClick={() => void calistir(t.id, () => onSonuc(r.id as string))}>
                        Aç
                      </button>
                    </li>
                  ))}
                </ul>
                <div>
                  <h4 className="mb-2 text-sm font-bold text-slate-800">Sınıfın konu durumu</h4>
                  <KonuTablosu konular={konuTopla(acik.sonuclar)} />
                </div>
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
