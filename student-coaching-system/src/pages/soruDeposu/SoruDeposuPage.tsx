// Soru Deposu: süz, test kur, çöz, konu analizini gör. Öğretmen, öğrenci ve veli aynı ekranı kullanır;
// kimin neyi göreceğine sunucu karar verir (handlers/soru-deposu.js).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  depoGiris,
  depoSonuc,
  depoTest,
  depoTestOlustur,
  type DepoGiris,
  type Durum,
  type KonuSatiri,
  type SonucDetay,
  type TestDetay
} from '../../lib/soruDeposuApi';
import DepoSekmesi from './DepoSekmesi';
import TestlerSekmesi from './TestlerSekmesi';
import TestCoz from './TestCoz';
import SonucGorunumu from './SonucGorunumu';

export default function SoruDeposuPage({ studentId, gomulu }: { studentId?: string; gomulu?: boolean }) {
  const [giris, setGiris] = useState<DepoGiris | null>(null);
  const [hata, setHata] = useState('');
  const [sekme, setSekme] = useState<'depo' | 'testler'>('depo');
  const [sepet, setSepet] = useState<string[]>([]);
  const [coz, setCoz] = useState<TestDetay | null>(null);
  const [sonuc, setSonuc] = useState<SonucDetay | null>(null);

  const yukle = useCallback(async () => {
    setHata('');
    try {
      const g = await depoGiris();
      // Şekilli sorular listenin başında
      setGiris({ ...g, sorular: [...g.sorular].sort((a, b) => Number(b.sekil) - Number(a.sekil)) });
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'Soru deposu açılamadı.');
    }
  }, []);
  useEffect(() => {
    void yukle();
  }, [yukle]);
  // Panelde kayan alan pencere değil iç kutudur; test ve sonuç hep baştan açılsın.
  const ust = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!coz && !sonuc) return;
    for (let e = ust.current?.parentElement; e; e = e.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = 0;
    }
    document.documentElement.scrollTop = 0;
  }, [coz, sonuc]);

  const sonucAc = async (id: string) => {
    setSonuc(await depoSonuc(id));
    setCoz(null);
  };
  const cozAc = async (id: string) => {
    const t = await depoTest(id);
    if (t.sonuc_id) return sonucAc(t.sonuc_id);
    if (!t.sorular.length) throw new Error('Bu testte açık soru kalmamış.');
    setSonuc(null);
    setCoz(t);
  };

  const testKur = async (baslik: string, is: 'coz' | 'kaydet' | 'sinif', sinifIds: string[]) => {
    const t = await depoTestOlustur({ baslik, kodlar: sepet, sinif_ids: sinifIds, student_id: studentId });
    setSepet([]);
    if (is === 'coz') return cozAc(t.id);
    toast.success(is === 'sinif' ? 'Test sınıfa verildi.' : 'Test kaydedildi.');
    setSekme('testler');
  };

  const eksikTest = async (konular: KonuSatiri[], cozulenler: string[]) => {
    const aday = (giris?.sorular || [])
      .filter((x) => x.tur === 'kapali' && !cozulenler.includes(x.kod) && konular.some((k) => k.ders === x.ders && k.konu === x.konu))
      .map((x) => ({ kod: x.kod, r: Math.random() }))
      .sort((a, b) => a.r - b.r)
      .slice(0, 10)
      .map((x) => x.kod);
    if (!aday.length) return void toast.error('Bu konularda depoda başka soru yok.');
    try {
      const t = await depoTestOlustur({ baslik: 'Eksik konular testi', kodlar: aday, student_id: studentId });
      await cozAc(t.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Test hazırlanamadı.');
    }
  };

  const durumDegisti = (kodlar: string[], durum: Durum) =>
    setGiris((g) => (g ? { ...g, sorular: g.sorular.map((x) => (kodlar.includes(x.kod) ? { ...x, durum } : x)) } : g));

  if (hata)
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-700">
        <p>{hata}</p>
        <button type="button" onClick={() => void yukle()} className="mt-3 rounded-lg border border-slate-300 px-3 py-2 font-semibold">
          Tekrar dene
        </button>
      </div>
    );
  if (!giris)
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
      </div>
    );

  const kapat = () => {
    setCoz(null);
    setSonuc(null);
    setSekme('testler');
  };
  if (sonuc)
    return (
      <div ref={ust}>
        <SonucGorunumu
          key={sonuc.sonuc.id || 'deneme'}
          ilk={sonuc}
          ozPuanVerebilir={giris.tip === 'ogrenci'}
          onGeri={kapat}
          onEksikTest={giris.tip === 'ogrenci' ? eksikTest : undefined}
        />
      </div>
    );
  if (coz)
    return (
      <div ref={ust}>
        <TestCoz
          key={coz.test.id}
          detay={coz}
          ogrenci={giris.tip === 'ogrenci'}
          onGeri={kapat}
          onBitti={(s) => {
            setCoz(null);
            setSonuc(s);
          }}
        />
      </div>
    );

  return (
    <div className="space-y-4">
      {gomulu ? null : (
        <div className="rounded-2xl bg-gradient-to-r from-[#173b70] to-indigo-700 p-6 text-white">
          <h1 className="text-2xl font-bold">Soru Deposu</h1>
          <p className="mt-1 max-w-2xl text-sm text-indigo-100">
            {giris.tip === 'personel'
              ? 'Konuya göre süzün, testinizi kurun, sınıfınıza verin ya da kâğıda basın. Öğrenciler yalnız onaylanan soruları görür.'
              : 'Konunu seç, testini kur ve çöz. Bitirince hangi konuya çalışman gerektiğini görürsün.'}
          </p>
        </div>
      )}
      <div role="tablist" className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1 text-sm font-semibold">
        {(
          [
            ['depo', 'Soru deposu'],
            ['testler', giris.tip === 'veli' ? 'Testler ve sonuçlar' : 'Testlerim']
          ] as const
        ).map(([k, ad]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={sekme === k}
            onClick={() => setSekme(k)}
            className={`flex-1 rounded-lg px-4 py-2 ${sekme === k ? 'bg-[#173b70] text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            {ad}
          </button>
        ))}
      </div>
      {sekme === 'depo' ? (
        <DepoSekmesi dar={gomulu} giris={giris} sepet={sepet} setSepet={setSepet} onSoruDegisti={durumDegisti} onYenile={yukle} onTestKur={testKur} />
      ) : (
        <TestlerSekmesi giris={giris} studentId={studentId} onCoz={cozAc} onSonuc={sonucAc} />
      )}
    </div>
  );
}
