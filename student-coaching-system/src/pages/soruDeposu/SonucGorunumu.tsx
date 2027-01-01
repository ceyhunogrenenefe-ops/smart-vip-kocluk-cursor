import React, { useState } from 'react';
import { ArrowLeft, PlayCircle } from 'lucide-react';
import { toast } from 'sonner';
import { depoOzPuan, type KonuSatiri, type OzPuan, type SonucDetay } from '../../lib/soruDeposuApi';

export function KonuTablosu({ konular }: { konular: KonuSatiri[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs text-slate-600">
            <th className="py-2 pr-2">Konu</th>
            {['Soru', 'Doğru', 'Yanlış', 'Boş'].map((a) => (
              <th key={a} className="px-2 py-2 text-right">
                {a}
              </th>
            ))}
            <th className="min-w-28 py-2 pl-3">Başarı</th>
          </tr>
        </thead>
        <tbody>
          {konular.map((k) => {
            const n = k.soru - k.bekleyen;
            const r = n ? k.dogru / n : null;
            return (
              <tr key={`${k.ders}|${k.konu}`} className="border-b border-slate-100">
                <td className="py-2 pr-2 text-slate-800">
                  {k.konu} <span className="text-xs text-slate-500">({k.ders})</span>
                </td>
                {[k.soru, k.dogru, k.yanlis, k.bos].map((v, i) => (
                  <td key={i} className="px-2 py-2 text-right tabular-nums">
                    {v}
                  </td>
                ))}
                <td className="py-2 pl-3">
                  {r === null ? (
                    <span className="text-xs text-slate-500">işaretlenecek</span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <span className="h-2 flex-1 overflow-hidden rounded bg-slate-200">
                        <span
                          className={`block h-full ${r < 0.5 ? 'bg-red-600' : r < 0.75 ? 'bg-amber-500' : 'bg-emerald-600'}`}
                          style={{ width: `${r * 100}%` }}
                        />
                      </span>
                      <span className="w-10 text-right text-xs tabular-nums">%{Math.round(r * 100)}</span>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const OZ: [OzPuan, string][] = [
  ['dogru', 'Doğru yaptım'],
  ['yanlis', 'Yanlış yaptım'],
  ['bos', 'Boş bıraktım']
];

export default function SonucGorunumu({
  ilk,
  ozPuanVerebilir,
  onGeri,
  onEksikTest
}: {
  ilk: SonucDetay;
  ozPuanVerebilir: boolean;
  onGeri: () => void;
  onEksikTest?: (konular: KonuSatiri[], cozulenler: string[]) => void;
}) {
  const [sonuc, setSonuc] = useState(ilk.sonuc);
  const [mesgul, setMesgul] = useState('');
  const eksik = sonuc.konular.filter((k) => k.yanlis + k.bos > 0);

  const isaretle = async (kod: string, v: OzPuan) => {
    if (!sonuc.id) return;
    setMesgul(kod);
    try {
      setSonuc(await depoOzPuan(sonuc.id, { [kod]: v }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Kaydedilemedi.');
    } finally {
      setMesgul('');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onGeri} className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">
          <ArrowLeft className="h-4 w-4" /> Geri
        </button>
        <h2 className="min-w-0 flex-1 truncate text-lg font-bold text-slate-900">{ilk.test.baslik}: sonuç</h2>
        {onEksikTest && eksik.length ? (
          <button
            type="button"
            onClick={() => onEksikTest(eksik, ilk.sorular.map((s) => s.kod))}
            className="rounded-lg bg-[#173b70] px-4 py-2 text-sm font-semibold text-white"
          >
            Eksik konulardan yeni test
          </button>
        ) : null}
      </div>
      {ilk.kaydedildi === false ? (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950">Deneme amaçlı çözüldü, sonuç hiçbir öğrenciye yazılmadı.</p>
      ) : null}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <dl className="mb-4 flex flex-wrap gap-6">
          {(
            [
              ['Doğru', sonuc.dogru],
              ['Yanlış', sonuc.yanlis],
              ['Boş', sonuc.bos],
              ...(sonuc.bekleyen ? [['İşaretlenecek', sonuc.bekleyen]] : []),
              ['Dakika', Math.max(1, Math.round((sonuc.sure_sn || 0) / 60))]
            ] as [string, number][]
          ).map(([ad, n]) => (
            <div key={ad} className="flex flex-col-reverse">
              <dt className="text-sm text-slate-600">{ad}</dt>
              <dd className="text-2xl font-bold text-[#173b70] tabular-nums">{n}</dd>
            </div>
          ))}
        </dl>
        <KonuTablosu konular={sonuc.konular} />
      </section>

      {ilk.sorular.map((s, i) => {
        const c = sonuc.cevaplar[s.kod];
        return (
          <section key={s.kod} className="rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="mb-2 text-sm font-bold text-slate-700">
              {i + 1}. soru · {s.konu}
              {s.tur === 'kapali' && !c ? <span className="ml-2 font-normal text-slate-500">boş bırakıldı</span> : null}
            </h3>
            <img src={ilk.gorseller[s.kod] || ''} alt={`${i + 1}. soru`} loading="lazy" className="mx-auto w-full max-w-2xl" />
            {s.tur === 'kapali' ? (
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                {s.secenekler.map((h) => (
                  <span
                    key={h}
                    className={`flex h-10 min-w-11 items-center justify-center rounded-lg border font-semibold ${
                      h === s.cevap
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : h === c
                          ? 'border-red-600 bg-red-600 text-white'
                          : 'border-slate-200 text-slate-500'
                    }`}
                  >
                    {h}
                    <span className="sr-only">{h === s.cevap ? ' doğru cevap' : h === c ? ' verilen cevap, yanlış' : ''}</span>
                  </span>
                ))}
              </div>
            ) : (
              <>
                {c ? <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{c}</p> : null}
                {ozPuanVerebilir && sonuc.id ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-sm text-slate-600">Çözümle karşılaştırın:</span>
                    {OZ.map(([v, ad]) => (
                      <button
                        key={v}
                        type="button"
                        disabled={mesgul === s.kod}
                        aria-pressed={sonuc.oz_puan[s.kod] === v}
                        onClick={() => void isaretle(s.kod, v)}
                        className={`rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50 ${
                          sonuc.oz_puan[s.kod] === v ? 'border-[#173b70] bg-[#173b70] text-white' : 'border-slate-300 text-slate-700'
                        }`}
                      >
                        {ad}
                      </button>
                    ))}
                  </div>
                ) : null}
              </>
            )}
            <img src={ilk.cozumler[s.kod] || ''} alt={`${i + 1}. sorunun çözümü`} loading="lazy" className="mx-auto mt-3 w-full max-w-2xl border-t border-dashed border-slate-300 pt-3" />
            {ilk.videolar?.[s.kod] ? (
              <a href={ilk.videolar[s.kod]} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[#173b70] px-4 py-2 text-sm font-semibold text-[#173b70]">
                <PlayCircle className="h-4 w-4" /> {/youtu/.test(ilk.videolar[s.kod]) ? 'Çözüm videosunu izle' : 'Çözüm sayfasını aç'}
              </a>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
