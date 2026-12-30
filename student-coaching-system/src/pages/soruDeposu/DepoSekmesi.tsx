import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  depoGorsel,
  depoKarekod,
  depoOnay,
  depoPaketYukle,
  type Adresler,
  type DepoGiris,
  type DepoSorusu,
  type Durum
} from '../../lib/soruDeposuApi';
import { kagitPenceresi, kagitYaz, type KagitAyari } from './kagit';

const SAYFA = 20;
const EN_FAZLA = 100;
const tr = (a: string, b: string) => a.localeCompare(b, 'tr', { numeric: true });
const kucuk = (s: string) => s.toLocaleLowerCase('tr');
const DURUM_AD: Record<Durum, string> = { taslak: 'Onay bekliyor', onayli: 'Onaylı', ret: 'Geri çevrildi' };
const BOS = { sinav: '', sinif: '', ders: '', tur: '', sekil: '', video: '', zorluk: '', durum: '' };
type Suzgec = typeof BOS;
const ALANLAR: { k: 'sinav' | 'sinif' | 'ders'; ad: string }[] = [
  { k: 'sinav', ad: 'Sınav' },
  { k: 'sinif', ad: 'Sınıf' },
  { k: 'ders', ad: 'Ders' }
];
const kutu = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const dugme = 'rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const anaDugme = 'rounded-lg bg-[#173b70] px-3 py-2 text-sm font-semibold text-white hover:bg-[#0f2c56] disabled:opacity-50';

function say(l: string[]): [string, number][] {
  const m = new Map<string, number>();
  for (const x of l) if (x) m.set(x, (m.get(x) || 0) + 1);
  return [...m].sort((a, b) => tr(a[0], b[0]));
}

function karistir<T>(l: T[]): T[] {
  const a = [...l];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export default function DepoSekmesi({
  dar,
  giris,
  sepet,
  setSepet,
  onSoruDegisti,
  onYenile,
  onTestKur
}: {
  /** Veli panelindeki dar alan: test kutusu yanda değil üstte durur */
  dar?: boolean;
  giris: DepoGiris;
  sepet: string[];
  setSepet: React.Dispatch<React.SetStateAction<string[]>>;
  onSoruDegisti: (kodlar: string[], durum: Durum) => void;
  onYenile: () => Promise<void>;
  /** coz: hemen çöz; kaydet: listeye ekle; sinif: seçilen sınıflara ver */
  onTestKur: (baslik: string, is: 'coz' | 'kaydet' | 'sinif', sinifIds: string[]) => Promise<void>;
}) {
  const personel = giris.tip === 'personel';
  const [s, setS] = useState<Suzgec>(BOS);
  const [konular, setKonular] = useState<string[]>([]);
  const [konuAra, setKonuAra] = useState('');
  const [goster, setGoster] = useState(SAYFA);
  const [adet, setAdet] = useState(10);
  const [baslik, setBaslik] = useState('Konu Testi');
  const [sinifIds, setSinifIds] = useState<string[]>([]);
  const [ayar, setAyar] = useState<Omit<KagitAyari, 'baslik'>>({ sube: '', ogretmen: '', grup: '', boslukMm: 6, optik: false, karekod: true });
  const [gorseller, setGorseller] = useState<Adresler>({});
  const [cozumler, setCozumler] = useState<Adresler>({});
  const [acikCozum, setAcikCozum] = useState<string[]>([]);
  const [mesgul, setMesgul] = useState('');
  const istenen = useRef(new Set<string>());
  const testKutusu = useRef<HTMLElement>(null);

  const degis = (k: keyof Suzgec, v: string) => {
    setS((o) => ({ ...o, [k]: v }));
    setGoster(SAYFA);
  };

  const suz = useMemo(
    () => (atla?: string) =>
      giris.sorular.filter(
        (x) =>
          (atla === 'sinav' || !s.sinav || x.sinav === s.sinav) &&
          (atla === 'sinif' || !s.sinif || x.sinif === s.sinif) &&
          (atla === 'ders' || !s.ders || x.ders === s.ders) &&
          (!s.tur || x.tur === s.tur) &&
          (!s.sekil || x.sekil) &&
          (!s.video || x.video) &&
          (!s.zorluk || x.zorluk === s.zorluk) &&
          (!s.durum || x.durum === s.durum) &&
          (atla === 'konu' || !konular.length || konular.includes(x.konu))
      ),
    [giris.sorular, s, konular]
  );
  const liste = useMemo(() => suz(), [suz]);
  const gorunen = useMemo(() => liste.slice(0, goster), [liste, goster]);
  const konuListesi = useMemo(() => {
    const m = say(suz('konu').map((x) => x.konu));
    // Seçili konu başka süzgeçle sıfıra düşse de görünür kalır; yoksa seçim kaldırılamaz.
    for (const k of konular) if (!m.some(([a]) => a === k)) m.unshift([k, 0]);
    return m.filter(([k]) => konular.includes(k) || kucuk(k).includes(kucuk(konuAra)));
  }, [suz, konular, konuAra]);
  const soruMap = useMemo(() => new Map(giris.sorular.map((x) => [x.kod, x])), [giris.sorular]);
  const secili = sepet.map((k) => soruMap.get(k)).filter((x): x is DepoSorusu => Boolean(x));

  useEffect(() => {
    const eksik = gorunen.map((x) => x.kod).filter((k) => !istenen.current.has(k));
    if (!eksik.length) return;
    eksik.forEach((k) => istenen.current.add(k));
    depoGorsel(eksik)
      .then((a) => setGorseller((g) => ({ ...g, ...a })))
      .catch((e: Error) => {
        eksik.forEach((k) => istenen.current.delete(k));
        toast.error(e.message);
      });
  }, [gorunen]);

  const cozumAc = async (kod: string) => {
    if (acikCozum.includes(kod)) return setAcikCozum((l) => l.filter((k) => k !== kod));
    try {
      if (!cozumler[kod]) {
        const a = await depoGorsel([kod], true);
        setCozumler((c) => ({ ...c, ...a }));
      }
      setAcikCozum((l) => [...l, kod]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Çözüm açılamadı.');
    }
  };

  const ekle = (kod: string) =>
    setSepet((l) => {
      if (l.includes(kod)) return l.filter((k) => k !== kod);
      if (l.length >= EN_FAZLA) {
        toast.error(`Bir testte en fazla ${EN_FAZLA} soru olabilir.`);
        return l;
      }
      return [...l, kod];
    });

  const rastgele = () => {
    const aday = liste.filter((x) => !sepet.includes(x.kod));
    const n = Math.min(Math.max(1, adet || 1), EN_FAZLA - sepet.length);
    const sec = karistir(aday).slice(0, n).map((x) => x.kod);
    if (!sec.length) return void toast.error('Bu süzgeçte eklenecek başka soru yok.');
    setSepet((l) => [...l, ...sec]);
    toast.success(`${sec.length} soru eklendi.`);
  };

  const calistir = async (ad: string, is: () => Promise<void>) => {
    setMesgul(ad);
    try {
      await is();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    } finally {
      setMesgul('');
    }
  };

  const kagit = (anahtarli: boolean) =>
    calistir('kagit', async () => {
      const w = kagitPenceresi();
      try {
        const g = await depoGorsel(sepet);
        const c = anahtarli ? await depoGorsel(sepet, true) : null;
        const kk = personel && (anahtarli || ayar.karekod) && secili.some((x) => x.video) ? await depoKarekod(sepet) : {};
        kagitYaz(
          w,
          secili,
          g,
          { baslik: baslik.trim() || 'Konu Testi', ...ayar },
          c ? { cevaplar: Object.fromEntries(secili.map((x) => [x.kod, x.cevap])), cozumler: c } : undefined,
          kk
        );
      } catch (e) {
        w.close();
        throw e;
      }
    });

  const onayla = (kodlar: string[], durum: Durum) =>
    calistir('onay', async () => {
      const r = await depoOnay(kodlar, durum);
      onSoruDegisti(r.guncellenen, durum);
      toast.success(durum === 'onayli' ? `${r.guncellenen.length} soru öğrencilere açıldı.` : 'Kaydedildi.');
    });

  const bekleyen = gorunen.filter((x) => x.durum === 'taslak');

  const paketSec = (e: React.ChangeEvent<HTMLInputElement>) => {
    const dosyalar = [...(e.target.files || [])];
    e.target.value = '';
    if (!dosyalar.length) return;
    void calistir('paket', async () => {
      let n = 0;
      const t = toast.loading('Paket okunuyor');
      try {
        for (const d of dosyalar) {
          n += await depoPaketYukle(d, (a, b) => toast.loading(`${d.name}: ${a} / ${b} görsel`, { id: t }));
        }
        toast.success(`${n} soru depoya eklendi, onay bekliyor.`, { id: t });
        await onYenile();
      } catch (err) {
        toast.dismiss(t);
        throw err;
      }
    });
  };

  return (
    <div className={`grid items-start gap-4 lg:grid-cols-[240px_minmax(0,1fr)] ${dar ? '' : 'xl:grid-cols-[240px_minmax(0,1fr)_280px]'}`}>
      <section aria-label="Süzgeçler" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        {ALANLAR.map(({ k, ad }) => (
          <label key={k} className="block text-sm text-slate-700">
            {ad}
            <select value={s[k]} onChange={(e) => degis(k, e.target.value)} className={kutu}>
              <option value="">Hepsi</option>
              {say(suz(k).map((x) => x[k])).map(([v, n]) => (
                <option key={v} value={v}>
                  {/^\d+$/.test(v) ? `${v}. sınıf` : v} ({n})
                </option>
              ))}
            </select>
          </label>
        ))}
        <label className="block text-sm text-slate-700">
          Soru türü
          <select value={s.tur} onChange={(e) => degis('tur', e.target.value)} className={kutu}>
            <option value="">Hepsi</option>
            <option value="kapali">Kapalı uçlu (seçenekli)</option>
            <option value="acik">Açık uçlu (yazılı)</option>
          </select>
        </label>
        <label className="block text-sm text-slate-700">
          Zorluk
          <select value={s.zorluk} onChange={(e) => degis('zorluk', e.target.value)} className={kutu}>
            <option value="">Hepsi</option>
            <option value="kolay">Kolay</option>
            <option value="orta">Orta</option>
            <option value="zor">Zor</option>
          </select>
        </label>
        {personel ? (
          <label className="block text-sm text-slate-700">
            Onay durumu
            <select value={s.durum} onChange={(e) => degis('durum', e.target.value)} className={kutu}>
              <option value="">Hepsi</option>
              {(Object.keys(DURUM_AD) as Durum[]).map((d) => (
                <option key={d} value={d}>
                  {DURUM_AD[d]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={Boolean(s.sekil)} onChange={(e) => degis('sekil', e.target.checked ? '1' : '')} />
          Yalnız şekilli ya da tablolu
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={Boolean(s.video)} onChange={(e) => degis('video', e.target.checked ? '1' : '')} />
          Yalnız çözüm videosu olan
        </label>
        <div>
          <label className="block text-sm text-slate-700">
            Konu
            <input value={konuAra} onChange={(e) => setKonuAra(e.target.value)} placeholder="Konu ara" className={kutu} />
          </label>
          <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-slate-200 p-1">
            {konuListesi.map(([k, n]) => (
              <label key={k} className="flex items-start gap-2 rounded px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={konular.includes(k)}
                  onChange={(e) => {
                    setKonular((l) => (e.target.checked ? [...l, k] : l.filter((x) => x !== k)));
                    setGoster(SAYFA);
                  }}
                />
                <span className="min-w-0 flex-1">{k}</span>
                <span className="tabular-nums text-slate-500">{n}</span>
              </label>
            ))}
          </div>
        </div>
        <button
          type="button"
          className={`${dugme} w-full`}
          onClick={() => {
            setS(BOS);
            setKonular([]);
            setKonuAra('');
            setGoster(SAYFA);
          }}
        >
          Süzgeçleri temizle
        </button>
        {giris.yonetici ? (
          <label className={`${dugme} block w-full cursor-pointer text-center ${mesgul === 'paket' ? 'pointer-events-none opacity-50' : ''}`}>
            Soru paketi yükle
            <input type="file" accept="application/json,.json" multiple onChange={paketSec} className="sr-only" />
          </label>
        ) : null}
      </section>

      <section className="min-w-0 space-y-3">
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
          <b className="mr-auto text-lg text-slate-900 tabular-nums">{liste.length} soru</b>
          {giris.onaylayabilir && bekleyen.length ? (
            <button
              type="button"
              className={dugme}
              disabled={Boolean(mesgul)}
              onClick={() => {
                if (window.confirm(`Ekranda görünen ve onay bekleyen ${bekleyen.length} soru öğrencilere açılacak. Hepsini kontrol ettiniz mi?`))
                  void onayla(bekleyen.map((x) => x.kod), 'onayli');
              }}
            >
              Görünen {bekleyen.length} soruyu onayla
            </button>
          ) : null}
          {secili.length ? (
            <button type="button" className={`${dugme} ${dar ? '' : 'xl:hidden'}`} onClick={() => testKutusu.current?.scrollIntoView({ block: 'nearest' })}>
              Teste git ({secili.length})
            </button>
          ) : null}
          <input
            type="number"
            min={1}
            max={EN_FAZLA}
            value={adet}
            aria-label="Rastgele soru sayısı"
            onChange={(e) => setAdet(Number(e.target.value))}
            className="w-20 rounded-lg border border-slate-300 px-2 py-2 text-sm"
          />
          <button type="button" className={anaDugme} disabled={!liste.length} onClick={rastgele}>
            rastgele soru ekle
          </button>
        </div>

        {!liste.length ? (
          <p className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
            {giris.sorular.length ? 'Bu süzgeçlere uyan soru yok.' : personel ? 'Depoda henüz soru yok.' : 'Öğretmenlerimiz soruları kontrol ediyor. Onaylanan sorular burada açılacak.'}
          </p>
        ) : null}

        <div className="gap-3 2xl:columns-2">
          {gorunen.map((x) => {
            const var_ = sepet.includes(x.kod);
            return (
              <article key={x.kod} className={`mb-3 break-inside-avoid overflow-hidden rounded-xl border bg-white ${var_ ? 'border-emerald-600 ring-1 ring-emerald-600' : 'border-slate-200'}`}>
                {gorseller[x.kod] ? (
                  <img src={gorseller[x.kod] || ''} alt={`${x.konu} sorusu, ${x.kod}`} loading="lazy" className="w-full" />
                ) : (
                  <div className="flex h-40 items-center justify-center text-slate-400">
                    {x.kod in gorseller ? <span className="text-sm">Görsel açılamadı</span> : <Loader2 className="h-5 w-5 animate-spin" />}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-3 py-2 text-xs text-slate-600">
                  <span className={`rounded px-2 py-0.5 font-semibold ${x.tur === 'acik' ? 'bg-amber-50 text-amber-900' : 'bg-blue-50 text-blue-900'}`}>
                    {x.tur === 'acik' ? 'Açık uçlu' : 'Kapalı uçlu'}
                  </span>
                  <span>{[x.sinav, x.ders, x.konu, x.zorluk].filter(Boolean).join(' · ')}</span>
                  {x.durum && x.durum !== 'onayli' ? (
                    <span className={`rounded px-2 py-0.5 font-semibold ${x.durum === 'ret' ? 'bg-red-50 text-red-800' : 'bg-slate-100 text-slate-700'}`}>{DURUM_AD[x.durum]}</span>
                  ) : null}
                  {x.kilit ? <span>Öğrenciye açılış: {x.kilit.split('-').reverse().join('.')}</span> : null}
                  <span className="ml-auto flex flex-wrap gap-2">
                    {personel ? (
                      <button type="button" className={dugme} aria-expanded={acikCozum.includes(x.kod)} onClick={() => void cozumAc(x.kod)}>
                        Cevap{x.cevap && acikCozum.includes(x.kod) ? `: ${x.cevap}` : ''}
                      </button>
                    ) : null}
                    {giris.onaylayabilir && x.durum !== 'onayli' ? (
                      <button type="button" className={dugme} disabled={Boolean(mesgul)} onClick={() => void onayla([x.kod], 'onayli')}>
                        Onayla
                      </button>
                    ) : null}
                    {giris.onaylayabilir && x.durum !== 'ret' ? (
                      <button type="button" className={dugme} disabled={Boolean(mesgul)} onClick={() => void onayla([x.kod], 'ret')}>
                        Geri çevir
                      </button>
                    ) : null}
                    <button type="button" className={var_ ? dugme : `${anaDugme} inline-flex items-center gap-1 !py-1.5`} onClick={() => ekle(x.kod)}>
                      {var_ ? 'Çıkar' : (<><Plus className="h-4 w-4" /> Teste ekle</>)}
                    </button>
                  </span>
                </div>
                {acikCozum.includes(x.kod) && cozumler[x.kod] ? (
                  <img src={cozumler[x.kod] || ''} alt="Çözüm" className="w-full border-t border-dashed border-slate-300" />
                ) : null}
              </article>
            );
          })}
        </div>
        {liste.length > goster ? (
          <button type="button" className={`${dugme} mx-auto block`} onClick={() => setGoster((g) => g + SAYFA)}>
            Daha fazla göster
          </button>
        ) : null}
      </section>

      <section ref={testKutusu} aria-label="Hazırlanan test" className={`space-y-3 rounded-xl border border-slate-200 bg-white p-4 ${dar ? 'order-first lg:col-span-2' : 'lg:col-span-2 xl:sticky xl:top-4 xl:col-span-1 xl:max-h-[calc(100vh-2rem)] xl:overflow-auto'}`}>
        <label className="block text-sm text-slate-700">
          Testin adı
          <input value={baslik} maxLength={120} onChange={(e) => setBaslik(e.target.value)} className={kutu} />
        </label>
        <p className="text-sm text-slate-600">{secili.length ? `${secili.length} soru seçildi.` : 'Soruları tek tek ya da rastgele ekleyin.'}</p>
        {secili.length ? (
          <ol className="max-h-56 list-decimal space-y-1 overflow-auto pl-6 text-sm text-slate-700">
            {secili.map((x, i) => (
              <li key={x.kod}>
                {x.ders}: {x.konu}
                <button type="button" aria-label={`${i + 1}. soruyu çıkar`} onClick={() => ekle(x.kod)} className="ml-1 rounded p-1 align-middle text-red-700 hover:bg-red-50">
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ol>
        ) : null}
        <button type="button" disabled={!secili.length || Boolean(mesgul)} className={`${anaDugme} w-full`} onClick={() => void calistir('coz', () => onTestKur(baslik, 'coz', []))}>
          Online çöz
        </button>
        {!personel ? (
          <button type="button" disabled={!secili.length || Boolean(mesgul)} className={`${dugme} w-full`} onClick={() => void calistir('kaydet', () => onTestKur(baslik, 'kaydet', []))}>
            {giris.tip === 'veli' ? 'Çocuğumun testlerine ekle' : 'Testlerime kaydet'}
          </button>
        ) : null}
        <button type="button" disabled={!secili.length || Boolean(mesgul)} className={`${dugme} w-full`} onClick={() => void kagit(false)}>
          Kâğıda hazırla
        </button>
        {personel ? (
          <button type="button" disabled={!secili.length || Boolean(mesgul)} className={`${dugme} w-full`} onClick={() => void kagit(true)}>
            Cevap anahtarlı kâğıt
          </button>
        ) : null}
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold text-slate-700">Kâğıt ayarları</summary>
          <div className="mt-2 space-y-2">
            <label className="block text-slate-700">
              Sınıf / şube
              <input value={ayar.sube} onChange={(e) => setAyar((a) => ({ ...a, sube: e.target.value }))} placeholder="11/A" className={kutu} />
            </label>
            {personel ? (
              <label className="block text-slate-700">
                Öğretmen adı
                <input value={ayar.ogretmen} onChange={(e) => setAyar((a) => ({ ...a, ogretmen: e.target.value }))} className={kutu} />
              </label>
            ) : null}
            <label className="block text-slate-700">
              Grup
              <select value={ayar.grup} onChange={(e) => setAyar((a) => ({ ...a, grup: e.target.value as '' | 'A' | 'B' }))} className={kutu}>
                <option value="">Grup yok</option>
                <option>A</option>
                <option>B</option>
              </select>
            </label>
            <label className="block text-slate-700">
              Sorular arası boşluk (mm)
              <input type="number" min={0} max={80} value={ayar.boslukMm} onChange={(e) => setAyar((a) => ({ ...a, boslukMm: Number(e.target.value) }))} className={kutu} />
            </label>
            <label className="flex items-center gap-2 text-slate-700">
              <input type="checkbox" checked={ayar.optik} onChange={(e) => setAyar((a) => ({ ...a, optik: e.target.checked }))} /> Optik form ekle
            </label>
            {personel ? (
              <label className="flex items-center gap-2 text-slate-700">
                <input type="checkbox" checked={ayar.karekod} onChange={(e) => setAyar((a) => ({ ...a, karekod: e.target.checked }))} /> Videolu sorulara çözüm karekodu ekle
              </label>
            ) : null}
          </div>
        </details>
        {personel && giris.siniflar.length ? (
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold text-slate-700">Sınıfa ver</summary>
            <div className="mt-2 max-h-48 space-y-1 overflow-auto rounded-lg border border-slate-200 p-2">
              {giris.siniflar.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-slate-700">
                  <input type="checkbox" checked={sinifIds.includes(c.id)} onChange={(e) => setSinifIds((l) => (e.target.checked ? [...l, c.id] : l.filter((x) => x !== c.id)))} />
                  {c.name}
                </label>
              ))}
            </div>
            <button
              type="button"
              disabled={!secili.length || !sinifIds.length || Boolean(mesgul)}
              className={`${anaDugme} mt-2 w-full`}
              onClick={() =>
                void calistir('sinif', async () => {
                  await onTestKur(baslik, 'sinif', sinifIds);
                  setSinifIds([]);
                })
              }
            >
              Seçilen sınıflara ver
            </button>
          </details>
        ) : null}
        {secili.length ? (
          <button type="button" className={`${dugme} w-full`} onClick={() => setSepet([])}>
            Testi boşalt
          </button>
        ) : null}
      </section>
    </div>
  );
}
