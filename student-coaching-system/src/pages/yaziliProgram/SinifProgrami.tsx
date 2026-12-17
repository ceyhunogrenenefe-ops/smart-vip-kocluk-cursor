import React, { useMemo, useState } from 'react';
import { AlertTriangle, Ban, Check, Link2, Loader2, Pencil, Plus, Repeat, Sparkles, Trash2, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../../lib/session';
import type { Ders, Durum, Mesgul, Satir } from './YaziliProgramPage';
import { bagliSiniflar, ortakIptal, ortakNotu, ortakOlustur, ortakTasi } from './ortak';
import {
  birlesikEsler,
  birlesikHaritasi,
  hedefPlani,
  ogretmeninDigerDersleri,
  ortaklarlaDurum,
  ortaklarSor,
  saat5,
  sinifListesi,
  siniflaraBirlestir,
  type BirlestirSonuc
} from './dersBirlestir';
import { seviye } from './birlestirme';
import { etutMu } from './oturumIslem';
import { cakismalar } from './cakisma';
import { atlananYaz, gunEkle, haftalaraEkle, seriEsleri, seriyeUygula, seriyiIptalEt, sonrakiHaftalar, type SeriKapsam, type TekrarSonuc } from './tekrar';
import ProgramCizelgesi from './ProgramCizelgesi';
import SinifBirlestir from './SinifBirlestir';

const GUN_ADI = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const HAZIRLIK_EKI = ' (Yazılıya Hazırlık)';
const dk = (t: string) => {
  const m = String(t || '').match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
const tarihNesne = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const gunEtiketi = (iso: string) => {
  const t = tarihNesne(iso);
  return `${t.getUTCDate()} ${t.toLocaleDateString('tr-TR', { month: 'long', timeZone: 'UTC' })} ${GUN_ADI[t.getUTCDay()]}`;
};
const kisaTarih = (iso: string | null) =>
  iso ? tarihNesne(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—';
const haftasonuMu = (iso: string) => [0, 6].includes(tarihNesne(iso).getUTCDay());
const hazirlikMi = (subject: string) => /yazılıya hazırlık/i.test(subject || '');

type Oturum = Mesgul & { id: string; lesson_date: string };
type OturumPencere = { tur: 'duzenle'; oturum: Oturum } | { tur: 'ekle'; tarih: string; bas?: string; bit?: string };

async function istek(url: string, init?: RequestInit) {
  const res = await apiFetch(url, init);
  const j = (await res.json().catch(() => ({}))) as { error?: string; message?: string; hint?: string };
  if (!res.ok) {
    const msg = j.message || j.hint || j.error || `İşlem başarısız (${res.status})`;
    throw new Error(/teacher_required/.test(msg) ? 'Öğretmen seçin.' : msg);
  }
  return j;
}

/**
 * Seçili sınıfın, seçili tarih aralığındaki gerçek ders programı (class_sessions) +
 * yazılıya hazırlık taslakları. Gerçek dersler burada düzenlenir / iptal edilir / eklenir.
 */
export default function SinifProgrami({
  durum,
  gunler,
  sinifId,
  setSinifId,
  sinifAd,
  ogretmenAd,
  satirMap,
  sorunlarTaslak,
  taslakDuzenle,
  taslakSil,
  mesgulIs,
  yenile,
  kurumQs = ''
}: {
  durum: Durum;
  gunler: string[];
  sinifId: string;
  setSinifId: (id: string) => void;
  sinifAd: Map<string, string>;
  ogretmenAd: Map<string, string>;
  satirMap: Map<string, Satir>;
  sorunlarTaslak: (d: Ders) => string[];
  taslakDuzenle: (d: Ders) => void;
  taslakSil: (d: Ders) => void;
  mesgulIs: string | null;
  yenile: () => Promise<void>;
  kurumQs?: string;
}) {
  const [pencere, setPencere] = useState<OturumPencere | null>(null);
  const [gorunum, setGorunum] = useState<'cizelge' | 'liste'>(() => {
    try {
      return localStorage.getItem('yazili-program-gorunum') === 'liste' ? 'liste' : 'cizelge';
    } catch {
      return 'cizelge';
    }
  });
  const gorunumSec = (g: 'cizelge' | 'liste') => {
    setGorunum(g);
    try {
      localStorage.setItem('yazili-program-gorunum', g);
    } catch {
      /* yok say */
    }
  };
  const [iptalEdilen, setIptalEdilen] = useState<string | null>(null);
  const [birlestirAcik, setBirlestirAcik] = useState(false);
  const tumSiniflar = sinifId === 'all';
  const ortaklar = useMemo(() => birlesikHaritasi(durum), [durum]);

  const oturumlar = useMemo(
    () => (durum.sessions as Oturum[]).filter((s) => s.id && s.lesson_date && (tumSiniflar ? false : s.class_id === sinifId)),
    [durum.sessions, sinifId, tumSiniflar]
  );

  /** Gerçek dersin çakışmaları (öğretmen / sınıf; farklı sınıfta aynı ders = ortak ders, çakışma değil) */
  const oturumSorunlari = (o: Oturum) => cakismalar(durum, o, sinifAd, ogretmenAd);

  const iptalEt = async (o: Oturum) => {
    if (!window.confirm(`${gunEtiketi(o.lesson_date)} ${o.start_time} ${o.subject} dersi iptal edilsin mi?\nÖğrenciler bu dersi artık görmez.`)) return;
    setIptalEdilen(o.id);
    try {
      const d = ortaklarSor(durum, o, sinifAd, 'iptal', bagliSiniflar(durum, o.class_id, o.lesson_date));
      const s = await ortakIptal(d, o);
      toast.success(`Ders iptal edildi.${ortakNotu(s, sinifAd)}`);
      await yenile();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'İptal edilemedi');
    } finally {
      setIptalEdilen(null);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <h2 className="text-lg font-bold text-[#173b70]">Sınıfın ders programı</h2>
        {!tumSiniflar ? (
          <button
            type="button"
            onClick={() => setBirlestirAcik(true)}
            className="ml-auto inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
            title="Başka bir sınıfı bu sınıfın programıyla birleştir (ortak ders)"
          >
            <Link2 className="h-4 w-4" /> Sınıfları birleştir
          </button>
        ) : null}
        <select
          value={sinifId}
          onChange={(e) => setSinifId(e.target.value)}
          className={`${tumSiniflar ? 'ml-auto ' : ''}rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold`}
          aria-label="Programı gösterilecek sınıf"
        >
          <option value="all">Sınıf seçin (tüm hazırlık dersleri)</option>
          {durum.classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {tumSiniflar ? (
        <p className="rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-3 text-sm text-indigo-950">
          Bir sınıf seçin: o sınıfın bu tarihlerdeki <b>mevcut ders programı</b> burada açılır; dersleri taşıyabilir, iptal
          edebilir, yazılıya hazırlık dersine çevirebilir veya yeni ders ekleyebilirsiniz. Şu an yalnız hazırlık dersleri
          gösteriliyor.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <div className="flex gap-1 rounded-lg border border-slate-200 bg-white p-0.5 text-sm font-semibold" role="tablist">
            {(
              [
                ['cizelge', 'Çizelge'],
                ['liste', 'Liste']
              ] as const
            ).map(([k, ad]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={gorunum === k}
                onClick={() => gorunumSec(k)}
                className={`rounded-md px-3 py-1 ${gorunum === k ? 'bg-[#173b70] text-white' : 'text-slate-600 hover:bg-slate-50'}`}
              >
                {ad}
              </button>
            ))}
          </div>
          <span className="flex items-center gap-1">
            <span className="h-3 w-3 rounded bg-slate-200" /> Mevcut ders
          </span>
          <span className="flex items-center gap-1">
            <span className="h-3 w-3 rounded bg-emerald-200" /> Yazılıya hazırlık (yayında)
          </span>
          <span className="flex items-center gap-1">
            <span className="h-3 w-3 rounded bg-amber-200" /> Taslak (henüz görünmez)
          </span>
        </div>
      )}

      {!tumSiniflar && gorunum === 'cizelge' ? (
        <ProgramCizelgesi
          durum={durum}
          gunler={gunler}
          sinifId={sinifId}
          sinifAd={sinifAd}
          ogretmenAd={ogretmenAd}
          kurumQs={kurumQs}
          onDuzenle={(o) => setPencere({ tur: 'duzenle', oturum: o as Oturum })}
          onTaslakDuzenle={taslakDuzenle}
          onEkle={(tarih, bas, bit) => setPencere({ tur: 'ekle', tarih, bas, bit })}
          yenile={yenile}
        />
      ) : (
        <>
      {gunler.map((gun) => {
        const taslaklar = durum.items.filter((i) => i.lesson_date === gun && (tumSiniflar || i.class_id === sinifId));
        const gercek = oturumlar.filter((o) => o.lesson_date === gun);
        type Kalem = { tur: 'oturum'; o: Oturum } | { tur: 'taslak'; d: Ders };
        const kalemler: Kalem[] = [
          ...gercek.map((o) => ({ tur: 'oturum' as const, o })),
          ...taslaklar.map((d) => ({ tur: 'taslak' as const, d }))
        ].sort((a, b) => {
          const sa = a.tur === 'oturum' ? a.o.start_time : a.d.start_time;
          const sb = b.tur === 'oturum' ? b.o.start_time : b.d.start_time;
          return sa.localeCompare(sb);
        });
        return (
          <div key={gun} className="rounded-xl border border-slate-200 bg-white">
            <div className={`flex items-center justify-between rounded-t-xl px-3 py-2 ${haftasonuMu(gun) ? 'bg-indigo-50' : 'bg-slate-50'}`}>
              <span className="font-semibold text-slate-800">{gunEtiketi(gun)}</span>
              <span className="flex items-center gap-2">
                <span className="text-xs text-slate-500">{kalemler.length ? `${kalemler.length} ders` : 'Ders yok'}</span>
                {!tumSiniflar ? (
                  <button
                    type="button"
                    onClick={() => setPencere({ tur: 'ekle', tarih: gun })}
                    className="inline-flex items-center gap-0.5 rounded-lg border border-indigo-200 bg-white px-2 py-0.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> Ders ekle
                  </button>
                ) : null}
              </span>
            </div>
            {kalemler.length ? (
              <ul className="divide-y divide-slate-100">
                {kalemler.map((k) => {
                  if (k.tur === 'oturum') {
                    const o = k.o;
                    const s = oturumSorunlari(o);
                    const hz = hazirlikMi(o.subject);
                    return (
                      <li key={`o-${o.id}`} className={`flex flex-wrap items-start gap-2 px-3 py-2 text-sm ${hz ? 'bg-emerald-50/60' : ''}`}>
                        <span className="w-24 shrink-0 font-semibold tabular-nums text-slate-700">
                          {o.start_time}–{o.end_time}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="font-medium text-slate-800">{o.subject}</span>
                          <span className="block text-xs text-slate-500">
                            {o.teacher_id ? ogretmenAd.get(o.teacher_id) || 'Öğretmen' : 'Öğretmen yok'}
                          </span>
                          {ortaklar.get(o.id)?.length ? (
                            <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 text-xs font-semibold text-sky-800">
                              <Link2 className="h-3 w-3" /> Ortak ders: {sinifListesi(ortaklar.get(o.id) || [], sinifAd)}
                            </span>
                          ) : null}
                          {s.map((m) => (
                            <span key={m} className="mt-0.5 flex items-center gap-1 text-xs text-red-700">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {m}
                            </span>
                          ))}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${hz ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                          {hz ? 'Hazırlık' : 'Ders'}
                        </span>
                        <span className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => setPencere({ tur: 'duzenle', oturum: o })}
                            className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
                            aria-label="Düzenle"
                            title="Düzenle / yazılıya hazırlığa çevir"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void iptalEt(o)}
                            disabled={iptalEdilen === o.id}
                            className="rounded border border-red-200 p-1 text-red-700 hover:bg-red-50"
                            aria-label="İptal et"
                            title="Dersi iptal et"
                          >
                            {iptalEdilen === o.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                          </button>
                        </span>
                      </li>
                    );
                  }
                  const d = k.d;
                  const s = sorunlarTaslak(d);
                  return (
                    <li
                      key={`d-${d.id}`}
                      className={`flex flex-wrap items-start gap-2 px-3 py-2 text-sm ${d.status === 'published' ? 'bg-emerald-50/60' : 'bg-amber-50/60'}`}
                    >
                      <span className="w-24 shrink-0 font-semibold tabular-nums text-slate-700">
                        {d.start_time}–{d.end_time}
                      </span>
                      <span className="min-w-0 flex-1">
                        {tumSiniflar ? <span className="font-medium text-slate-800">{sinifAd.get(d.class_id) || 'Sınıf'} · </span> : null}
                        <span className="font-medium text-slate-800">{d.subject}</span>
                        <span className="text-slate-500"> · Yazılıya hazırlık</span>
                        <span className="block text-xs text-slate-500">
                          {d.teacher_id ? ogretmenAd.get(d.teacher_id) || 'Öğretmen' : 'Öğretmen yok'}
                        </span>
                        {s.map((m) => (
                          <span key={m} className="mt-0.5 flex items-center gap-1 text-xs text-red-700">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {m}
                          </span>
                        ))}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                          d.status === 'published' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {d.status === 'published' ? 'Yayında' : 'Taslak'}
                      </span>
                      <span className="flex gap-1">
                        {d.status === 'draft' ? (
                          <button
                            type="button"
                            onClick={() => taslakDuzenle(d)}
                            className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
                            aria-label="Taslağı düzenle"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => taslakSil(d)}
                          disabled={mesgulIs === `sil-${d.id}`}
                          className="rounded border border-red-200 p-1 text-red-700 hover:bg-red-50"
                          aria-label="Kaldır"
                        >
                          {mesgulIs === `sil-${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        );
      })}
        </>
      )}

      {birlestirAcik && !tumSiniflar ? (
        <SinifBirlestir
          durum={durum}
          sinifId={sinifId}
          sinifAd={sinifAd}
          ogretmenAd={ogretmenAd}
          kurumQs={kurumQs}
          kapat={() => setBirlestirAcik(false)}
          bitti={async () => {
            setBirlestirAcik(false);
            await yenile();
          }}
        />
      ) : null}

      {pencere && !tumSiniflar ? (
        <OturumPenceresi
          pencere={pencere}
          sinifId={sinifId}
          durum={durum}
          satirMap={satirMap}
          sinifAd={sinifAd}
          kapat={() => setPencere(null)}
          kaydedildi={async () => {
            setPencere(null);
            await yenile();
          }}
        />
      ) : null}
    </section>
  );
}

function OturumPenceresi({
  pencere,
  sinifId,
  durum,
  satirMap,
  sinifAd,
  kapat,
  kaydedildi
}: {
  pencere: OturumPencere;
  sinifId: string;
  durum: Durum;
  satirMap: Map<string, Satir>;
  sinifAd: Map<string, string>;
  kapat: () => void;
  kaydedildi: () => Promise<void>;
}) {
  const o = pencere.tur === 'duzenle' ? pencere.oturum : null;
  const [tarih, setTarih] = useState(o ? o.lesson_date : pencere.tur === 'ekle' ? pencere.tarih : '');
  const [bas, setBas] = useState(o?.start_time || (pencere.tur === 'ekle' ? pencere.bas || '' : ''));
  const [bit, setBit] = useState(o?.end_time || (pencere.tur === 'ekle' ? pencere.bit || '' : ''));
  const [ders, setDers] = useState(o?.subject || '');
  const [ogretmen, setOgretmen] = useState(o?.teacher_id || '');
  const [kaydediliyor, setKaydediliyor] = useState(false);
  const [ilerleme, setIlerleme] = useState<string | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  /** Düzenle: sadece bu hafta / bu ve sonraki haftalar / her hafta. Ekle: her hafta aynı dersi uygula. */
  const [kapsam, setKapsam] = useState<SeriKapsam>('tek');
  const bitis = durum.ayar.bitis;
  const esler = useMemo(() => (o ? seriEsleri(durum, o, bitis) : new Map()), [durum, o, bitis]);
  const sonrakiler = useMemo(
    () => (/^\d{4}-\d{2}-\d{2}$/.test(tarih) ? sonrakiHaftalar(tarih, bitis) : []),
    [tarih, bitis]
  );

  // Yazılısı olan dersler: tek tıkla hazırlık dersine çevirme
  const yaziliDersleri = useMemo(
    () =>
      durum.rows
        .filter((r) => r.class_id === sinifId && r.exam_date)
        .sort((a, b) => String(a.exam_date).localeCompare(String(b.exam_date))),
    [durum.rows, sinifId]
  );
  const dersOnerileri = useMemo(() => {
    const set = new Set<string>();
    for (const r of durum.rows) if (r.class_id === sinifId) set.add(r.subject);
    for (const s of durum.sessions) if (s.class_id === sinifId) set.add(s.subject);
    return [...set].sort((a, b) => a.localeCompare(b, 'tr'));
  }, [durum.rows, durum.sessions, sinifId]);

  const gecerli = /^\d{4}-\d{2}-\d{2}$/.test(tarih) && dk(bit) > dk(bas) && ders.trim().length > 0;

  // ---- Ders bazında birleştirme (ortak ders) ----
  const etkinOgretmen = (ogretmen || o?.teacher_id || null) as string | null;
  /** Bu dersle zaten ortak olan sınıflar (bağlı sınıflar hariç: onlar zaten birlikte değişir) */
  const bagliler = useMemo(() => (o ? bagliSiniflar(durum, sinifId, o.lesson_date) : []), [durum, o, sinifId]);
  const esDersleri = useMemo(() => (o ? birlesikEsler(durum, o).filter((s) => !bagliler.includes(s.class_id)) : []), [durum, o, bagliler]);
  const esSiniflar = useMemo(() => [...new Set(esDersleri.map((s) => s.class_id))], [esDersleri]);
  /** Ortak sınıflardaki eş derse de uygula (varsayılan: evet) */
  const [esUygula, setEsUygula] = useState(true);
  /** Bu dersin ortak ders olarak konacağı diğer sınıflar */
  const [hedefSiniflar, setHedefSiniflar] = useState<string[]>([]);
  const [birlestirAcik, setBirlestirAcik] = useState(false);
  /** Birleştirmenin uygulanacağı tarihler (seçili hafta kapsamına göre) */
  const hedefTarihler = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih)) return [] as string[];
    if (kapsam === 'tek') return [tarih];
    if (o && kapsam === 'sonraki') return [tarih, ...[...esler.keys()].map((k) => gunEkle(tarih, 7 * k)).filter((t) => t <= bitis)];
    return [tarih, ...sonrakiler];
  }, [tarih, kapsam, o, esler, bitis, sonrakiler]);
  const hedefPlanlari = useMemo(
    () =>
      gecerli && etkinOgretmen
        ? hedefSiniflar.map((c) => ({
            c,
            plan: hedefPlani(durum, c, { teacher_id: etkinOgretmen, subject: ders.trim(), start_time: bas, end_time: bit }, hedefTarihler)
          }))
        : [],
    [gecerli, etkinOgretmen, hedefSiniflar, durum, ders, bas, bit, hedefTarihler]
  );
  /** Kontrol için: birlikte taşınacak eş dersler ve yerine ortak ders konacak dersler çakışma sayılmaz */
  const durumKontrol = useMemo(() => {
    const cikar = new Set<string>();
    if (esUygula) for (const s of esDersleri) cikar.add(s.id);
    for (const h of hedefPlanlari) for (const w of h.plan) for (const s of w.iptal) cikar.add(s.id);
    if (!cikar.size) return durum;
    return { ...durum, sessions: durum.sessions.filter((s) => !s.id || !cikar.has(s.id)) };
  }, [durum, esUygula, esDersleri, hedefPlanlari]);
  /** Öğretmenin bu saatte başka sınıftaki dersleri: "birleştirmek ister misiniz?" */
  const ogretmenDiger = useMemo(
    () =>
      gecerli
        ? ogretmeninDigerDersleri(durumKontrol, {
            id: o?.id,
            class_id: sinifId,
            teacher_id: etkinOgretmen,
            subject: ders.trim(),
            lesson_date: tarih,
            start_time: bas,
            end_time: bit
          }).filter((x) => !hedefSiniflar.includes(x.class_id))
        : [],
    [gecerli, durumKontrol, o, sinifId, etkinOgretmen, ders, tarih, bas, bit, hedefSiniflar]
  );
  const birlesmeTeklifleri = ogretmenDiger.filter((x) => !x.ortak);
  /** Kaydedince bu dersle aynı canlı derse girecek sınıflar */
  const ortakOlacak = useMemo(
    () => [
      ...new Set([
        ...ogretmenDiger.filter((x) => x.ortak).map((x) => x.class_id),
        ...(esUygula ? esSiniflar : []),
        ...hedefSiniflar
      ])
    ],
    [ogretmenDiger, esUygula, esSiniflar, hedefSiniflar]
  );
  const ortakYap = (x: { subject: string; start_time: string; end_time: string; teacher_id: string | null }) => {
    setDers(x.subject);
    setBas(saat5(x.start_time));
    setBit(saat5(x.end_time));
    if (x.teacher_id) setOgretmen(x.teacher_id);
  };
  /** Birleştirilebilecek sınıflar (aynı seviye önce) */
  const adaySiniflar = useMemo(() => {
    const sv = seviye(sinifAd.get(sinifId) || '');
    return durum.classes
      .filter((c) => c.id !== sinifId && !esSiniflar.includes(c.id) && !bagliler.includes(c.id))
      .sort(
        (x, y) =>
          Number(sv != null && seviye(y.name) === sv) - Number(sv != null && seviye(x.name) === sv) || x.name.localeCompare(y.name, 'tr')
      );
  }, [durum.classes, sinifId, sinifAd, esSiniflar, bagliler]);
  /** Kaydet / iptal işlemlerinde kullanılacak durum: ortak sınıflar geçici olarak "bağlı" sayılır */
  const calismaDurumu = () =>
    o && esUygula && esSiniflar.length ? ortaklarlaDurum(durum, sinifId, esSiniflar, o.lesson_date, kapsam === 'tek' ? o.lesson_date : bitis) : durum;

  /** Seçilen tarih/saat/öğretmen için canlı çakışma kontrolü (kaydetmeden önce görünür) */
  const canliCakisma = useMemo(() => {
    if (!gecerli) return [] as string[];
    const ad = new Map(durum.teachers.map((t) => [t.id, t.name]));
    return cakismalar(
      durumKontrol,
      {
        id: o?.id,
        class_id: sinifId,
        teacher_id: ogretmen || o?.teacher_id || null,
        subject: ders.trim(),
        lesson_date: tarih,
        start_time: bas,
        end_time: bit
      },
      sinifAd,
      ad
    );
  }, [gecerli, durum, durumKontrol, o, sinifId, ogretmen, ders, tarih, bas, bit, sinifAd]);
  /** Tekrarda çakışma yüzünden atlanacak haftalar (önizleme) */
  const tekrarCakisan = useMemo(() => {
    if (!gecerli || kapsam !== 'herHafta' || o) return [] as string[];
    const ad = new Map(durum.teachers.map((t) => [t.id, t.name]));
    const out: string[] = [];
    for (const t of sonrakiler) {
      const c = cakismalar(
        durum,
        { class_id: sinifId, teacher_id: ogretmen || null, subject: ders.trim(), lesson_date: t, start_time: bas, end_time: bit },
        sinifAd,
        ad
      );
      if (c.length) out.push(`${kisaTarih(t)}: ${c[0]}`);
    }
    return out;
  }, [gecerli, kapsam, o, durum, sonrakiler, sinifId, ogretmen, ders, bas, bit, sinifAd]);

  const sonucBildir = (baslik: string, r: TekrarSonuc) => {
    const parca = [baslik];
    if (r.islenen) parca.push(`${r.islenen} hafta güncellendi`);
    if (r.eklenen) parca.push(`${r.eklenen} haftaya eklendi`);
    const not = ortakNotu(r.ortak, sinifAd);
    if (r.atlanan.length) {
      toast.warning(`${parca.join(', ')}. ${r.atlanan.length} hafta atlandı.${not}`, {
        description: r.atlanan.map(atlananYaz).join('\n'),
        duration: 20000
      });
    } else {
      toast.success(`${parca.join(', ')}.${not}`);
    }
  };

  const hazirlikSatiri = [...satirMap.values()].find(
    (r) => r.class_id === sinifId && hazirlikMi(ders) && ders.toLocaleLowerCase('tr').startsWith(r.subject.toLocaleLowerCase('tr'))
  );
  const uyari =
    hazirlikSatiri?.exam_date && tarih && tarih >= hazirlikSatiri.exam_date
      ? `Bu dersin yazılısı ${kisaTarih(hazirlikSatiri.exam_date)}; hazırlık dersi yazılıdan sonraya düşüyor.`
      : null;

  const ilerlet = (y: number, t: number) => setIlerleme(`${y}/${t} hafta`);

  const birlesimBildir = (b: BirlestirSonuc) => {
    const parca: string[] = [];
    if (b.eklenen) parca.push(`${b.eklenen} ders eklendi`);
    if (b.degisen) parca.push(`${b.degisen} dersin yerine geçti`);
    if (b.zaten) parca.push(`${b.zaten} ders zaten ortaktı`);
    const baslik = `${sinifListesi(hedefSiniflar, sinifAd)} ile ortak ders yapıldı${parca.length ? `: ${parca.join(', ')}` : ''}.`;
    if (b.atlanan.length) {
      toast.warning(`${baslik} ${b.atlanan.length} ders birleştirilemedi.`, { description: b.atlanan.map(atlananYaz).join('\n'), duration: 20000 });
    } else {
      toast.success(baslik);
    }
  };

  const kaydet = async () => {
    setKaydediliyor(true);
    setHata(null);
    const calisma = calismaDurumu();
    /** Asıl sınıfta kaydedilemeyen günler: oralarda birleştirme de yapılmaz */
    const anaAtlanan = new Set<string>();
    try {
      if (o) {
        const yeni = {
          lesson_date: tarih,
          start_time: bas,
          end_time: bit,
          subject: ders.trim(),
          teacher_id: (ogretmen || o.teacher_id || null) as string | null
        };
        const degisti =
          tarih !== o.lesson_date ||
          bas !== o.start_time ||
          bit !== o.end_time ||
          ders.trim() !== o.subject ||
          Boolean(ogretmen && ogretmen !== (o.teacher_id || ''));
        if (!degisti && kapsam !== 'herHafta' && !hedefSiniflar.length) {
          kapat();
          return;
        }
        let ilk = '';
        let ortakIlk = { uygulanan: 0, eslesmeyen: [] as string[] };
        if (degisti) {
          ortakIlk = await ortakTasi(calisma, o, yeni);
          ilk = tarih !== o.lesson_date ? 'Ders yeni güne taşındı' : 'Ders güncellendi';
        } else {
          ilk = 'Ders aynı kaldı';
        }
        if (kapsam === 'tek') {
          if (degisti) toast.success(`${ilk}.${ortakNotu(ortakIlk, sinifAd)}`);
        } else {
          const r = await seriyeUygula(calisma, o, yeni, kapsam, sinifAd, ilerlet);
          for (const a of r.atlanan) anaAtlanan.add(a.tarih);
          r.ortak.uygulanan += ortakIlk.uygulanan;
          r.ortak.eslesmeyen = [...new Set([...r.ortak.eslesmeyen, ...ortakIlk.eslesmeyen])];
          sonucBildir(ilk, r);
        }
      } else if (kapsam === 'herHafta') {
        const r = await haftalaraEkle(
          durum,
          { class_id: sinifId, teacher_id: ogretmen || null, subject: ders.trim(), start_time: bas, end_time: bit },
          [tarih, ...sonrakiler],
          sinifAd
        );
        if (!r.eklenen) {
          throw new Error(`Hiçbir haftaya eklenemedi.\n${r.atlanan.map(atlananYaz).join('\n')}`);
        }
        for (const a of r.atlanan) anaAtlanan.add(a.tarih);
        sonucBildir(`Ders ${r.eklenen} haftaya eklendi`, { ...r, eklenen: 0 });
      } else {
        const s = await ortakOlustur(durum, {
          class_id: sinifId,
          teacher_id: ogretmen || null,
          lesson_date: tarih,
          start_time: bas,
          end_time: bit,
          subject: ders.trim()
        });
        toast.success(`Ders eklendi.${ortakNotu(s, sinifAd)}`);
      }
      if (hedefSiniflar.length && etkinOgretmen) {
        const b = await siniflaraBirlestir(
          durum,
          { teacher_id: etkinOgretmen, subject: ders.trim(), start_time: bas, end_time: bit },
          hedefSiniflar,
          hedefTarihler.filter((t) => !anaAtlanan.has(t)),
          sinifAd,
          (y, t) => setIlerleme(`birleştirme ${y}/${t}`)
        );
        birlesimBildir(b);
      }
      await kaydedildi();
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'Kaydedilemedi');
    } finally {
      setKaydediliyor(false);
      setIlerleme(null);
    }
  };

  const iptalEt = async () => {
    if (!o) return;
    const seri = kapsam !== 'tek' && esler.size > 0;
    const ortakNot =
      esUygula && esSiniflar.length ? `\nOrtak sınıftaki ders de iptal edilir: ${sinifListesi(esSiniflar, sinifAd)}.` : '';
    const mesaj = seri
      ? `${o.subject} dersi bu hafta ve sonraki ${esler.size} haftada iptal edilsin mi?\nÖğrenciler bu dersleri artık görmez.${ortakNot}`
      : `${o.lesson_date} ${o.start_time} ${o.subject} dersi iptal edilsin mi?\nÖğrenciler bu dersi artık görmez.${ortakNot}`;
    if (!window.confirm(mesaj)) return;
    const calisma = calismaDurumu();
    setKaydediliyor(true);
    setHata(null);
    try {
      if (seri) {
        const r = await seriyiIptalEt(calisma, o);
        if (r.atlanan.length) {
          toast.warning(`${r.islenen} ders iptal edildi, ${r.atlanan.length} ders iptal edilemedi.${ortakNotu(r.ortak, sinifAd)}`, {
            description: r.atlanan.map(atlananYaz).join('\n'),
            duration: 20000
          });
        } else {
          toast.success(`${r.islenen} ders iptal edildi.${ortakNotu(r.ortak, sinifAd)}`);
        }
      } else {
        const s = await ortakIptal(calisma, o);
        toast.success(`Ders iptal edildi.${ortakNotu(s, sinifAd)}`);
      }
      await kaydedildi();
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'İptal edilemedi');
    } finally {
      setKaydediliyor(false);
    }
  };

  const alan = 'mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2';
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" role="dialog" aria-modal="true">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl">
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold text-[#173b70]">{o ? 'Dersi düzenle' : 'Ders ekle'}</h3>
            <p className="text-sm text-slate-600">{sinifAd.get(sinifId)}</p>
          </div>
          <button type="button" onClick={kapat} aria-label="Kapat" className="rounded p-1 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        {yaziliDersleri.length ? (
          <div className="mb-3 rounded-xl bg-emerald-50 p-3">
            <p className="mb-2 flex items-center gap-1 text-sm font-semibold text-emerald-900">
              <Sparkles className="h-4 w-4" /> Yazılıya hazırlık dersi yap
            </p>
            <div className="flex flex-wrap gap-1.5">
              {yaziliDersleri.map((r) => (
                <button
                  key={r.subject_key}
                  type="button"
                  onClick={() => {
                    setDers(`${r.subject}${HAZIRLIK_EKI}`);
                    if (r.teacher_id) setOgretmen(r.teacher_id);
                  }}
                  className="rounded-full border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                  title={`Yazılı ${kisaTarih(r.exam_date)}`}
                >
                  {r.subject} · {kisaTarih(r.exam_date)}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <label className="block text-sm text-slate-700">
          Ders adı
          <input list="sinif-ders-onerileri" value={ders} onChange={(e) => setDers(e.target.value)} className={alan} />
          <datalist id="sinif-ders-onerileri">
            {dersOnerileri.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </label>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <label className="text-sm text-slate-700">
            Tarih
            <input type="date" value={tarih} onChange={(e) => setTarih(e.target.value)} className={alan} />
          </label>
          <label className="text-sm text-slate-700">
            Başlangıç
            <input type="time" value={bas} onChange={(e) => setBas(e.target.value)} className={alan} />
          </label>
          <label className="text-sm text-slate-700">
            Bitiş
            <input type="time" value={bit} onChange={(e) => setBit(e.target.value)} className={alan} />
          </label>
        </div>
        <label className="mt-3 block text-sm text-slate-700">
          Öğretmen
          <select value={ogretmen} onChange={(e) => setOgretmen(e.target.value)} className={alan}>
            <option value="">{o ? 'Değiştirme' : etutMu(ders) ? 'Öğretmen yok (etüt)' : 'Öğretmen seçin'}</option>
            {durum.teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>

        {birlesmeTeklifleri.map((x) => (
          <div key={x.id} className="mt-3 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
            <p className="flex items-start gap-1.5">
              <Users className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Öğretmenin bu saatte <b>{sinifAd.get(x.class_id) || 'başka sınıfta'}</b> sınıfında <b>{x.subject}</b> dersi var (
                {saat5(x.start_time)}–{saat5(x.end_time)}). Bu iki dersi birleştirmek ister misiniz?
              </span>
            </p>
            <p className="mt-1 pl-5 text-xs text-sky-800">
              Birleşince iki sınıf aynı canlı derse girer, öğretmen tek derste anlatır. Ders adı ve saat {sinifAd.get(x.class_id) || 'o sınıftaki'}{' '}
              dersle aynı yapılır. Sınıfların diğer dersleri ayrı kalır.
            </p>
            <div className="mt-2 pl-5">
              <button
                type="button"
                onClick={() => ortakYap(x)}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800"
              >
                <Link2 className="h-3.5 w-3.5" /> Evet, {sinifAd.get(x.class_id) || 'bu sınıf'} ile birleştir
              </button>
            </div>
          </div>
        ))}

        {o && esSiniflar.length ? (
          <label className="mt-3 flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
            <input type="checkbox" checked={esUygula} onChange={(e) => setEsUygula(e.target.checked)} className="mt-1" />
            <span>
              <span className="flex items-center gap-1 font-semibold">
                <Link2 className="h-4 w-4" /> Bu ders {sinifListesi(esSiniflar, sinifAd)} ile ortak ders
              </span>
              <span className="block text-xs text-sky-800">
                İşaretliyse değişiklik ve iptal {sinifListesi(esSiniflar, sinifAd)} sınıfındaki derse de uygulanır. İşareti kaldırırsanız yalnız bu
                sınıfın dersi değişir; saat ya da ders adı değişirse ortaklık bozulur.
              </span>
            </span>
          </label>
        ) : ortakOlacak.length && !hedefSiniflar.length ? (
          <p className="mt-3 flex items-center gap-1 rounded-xl border border-sky-200 bg-sky-50 p-2 text-xs font-semibold text-sky-900">
            <Check className="h-3.5 w-3.5 shrink-0" /> Ortak ders: {sinifListesi(ortakOlacak, sinifAd)} ile aynı canlı derste işlenecek.
          </p>
        ) : null}

        <div className="mt-3 rounded-xl border border-slate-200 p-3 text-sm">
          <button
            type="button"
            onClick={() => setBirlestirAcik((v) => !v)}
            className="flex w-full items-center gap-1 text-left font-semibold text-[#173b70]"
            aria-expanded={birlestirAcik}
          >
            <Link2 className="h-4 w-4" /> Bu dersi başka sınıflarla birleştir
            {hedefSiniflar.length ? (
              <span className="ml-1 rounded-full bg-sky-100 px-2 text-xs text-sky-800">{sinifListesi(hedefSiniflar, sinifAd)}</span>
            ) : null}
            <span className="ml-auto text-xs font-normal text-slate-500">{birlestirAcik ? 'Gizle' : 'Aç'}</span>
          </button>
          {birlestirAcik ? (
            <div className="mt-2 space-y-2">
              <p className="text-xs text-slate-600">
                Sınıfları tümüyle birleştirmeden yalnız bu dersi ortak yapar: seçtiğiniz sınıfa da aynı öğretmen, ders adı ve saatle ders konur, iki
                sınıf aynı canlı derse girer. O sınıfın bu saatteki dersi varsa iptal edilip yerine bu ders konur. Diğer dersler değişmez.
                {kapsam !== 'tek' ? ' Seçili haftaların hepsine uygulanır.' : ''}
              </p>
              {!etkinOgretmen ? (
                <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Önce öğretmen seçin.</p>
              ) : (
                <div className="max-h-44 space-y-0.5 overflow-y-auto rounded-lg border border-slate-100 p-1">
                  {adaySiniflar.map((c) => (
                    <label key={c.id} className="flex items-center gap-2 rounded px-1.5 py-0.5 hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={hedefSiniflar.includes(c.id)}
                        onChange={(e) =>
                          setHedefSiniflar((v) => (e.target.checked ? [...v, c.id] : v.filter((x) => x !== c.id)))
                        }
                      />
                      <span>{c.name}</span>
                    </label>
                  ))}
                  {!adaySiniflar.length ? <p className="p-1 text-xs text-slate-500">Birleştirilecek başka sınıf yok.</p> : null}
                </div>
              )}
              {bagliler.length ? (
                <p className="text-xs text-slate-500">
                  {sinifListesi(bagliler, sinifAd)} bu sınıfa bağlı; değişiklikler oraya zaten uygulanıyor.
                </p>
              ) : null}
              {hedefPlanlari.map(({ c, plan }) => {
                const bos = plan.filter((w) => w.tur === 'bos').length;
                const degisen = plan.filter((w) => w.tur === 'degisecek');
                const zaten = plan.filter((w) => w.tur === 'zaten').length;
                const ornek = [...new Set(degisen.flatMap((w) => w.iptal.map((s) => `${s.subject} ${saat5(s.start_time)}`)))].slice(0, 3);
                return (
                  <div key={c} className="rounded-lg bg-slate-50 p-2 text-xs text-slate-700">
                    <b>{sinifAd.get(c)}:</b>{' '}
                    {[
                      bos ? `${bos} derse yeni eklenecek` : '',
                      degisen.length ? `${degisen.length} derste mevcut dersin yerine geçecek` : '',
                      zaten ? `${zaten} derste zaten ortak` : ''
                    ]
                      .filter(Boolean)
                      .join(', ') || 'uygulanacak ders yok'}
                    {degisen.length ? (
                      <span className="mt-0.5 block text-amber-800">
                        <AlertTriangle className="mr-0.5 inline h-3 w-3" />
                        İptal edilecek: {ornek.join(', ')}
                        {degisen.length > 1 ? ` (${degisen.length} hafta)` : ''}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        {o ? (
          esler.size > 0 || sonrakiler.length > 0 ? (
            <fieldset className="mt-3 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 text-sm text-slate-800">
              <legend className="flex items-center gap-1 px-1 text-sm font-semibold text-indigo-900">
                <Repeat className="h-4 w-4" /> Hangi haftalara uygulansın?
              </legend>
              <label className="flex items-start gap-2 py-0.5">
                <input type="radio" name="kapsam" checked={kapsam === 'tek'} onChange={() => setKapsam('tek')} className="mt-1" />
                <span>Sadece bu hafta</span>
              </label>
              {esler.size > 0 ? (
                <label className="flex items-start gap-2 py-0.5">
                  <input type="radio" name="kapsam" checked={kapsam === 'sonraki'} onChange={() => setKapsam('sonraki')} className="mt-1" />
                  <span>
                    Bu ve sonraki haftalar
                    <span className="block text-xs text-slate-500">
                      Sonraki haftalardaki aynı {esler.size} ders de aynı şekilde değişir ({kisaTarih(bitis)} tarihine kadar).
                    </span>
                  </span>
                </label>
              ) : null}
              <label className="flex items-start gap-2 py-0.5">
                <input type="radio" name="kapsam" checked={kapsam === 'herHafta'} onChange={() => setKapsam('herHafta')} className="mt-1" />
                <span>
                  Her hafta aynı dersi uygula
                  <span className="block text-xs text-slate-500">
                    {kisaTarih(bitis)} tarihine kadar her hafta: ders varsa güncellenir, yoksa eklenir. Çakışan haftalar atlanır.
                  </span>
                </span>
              </label>
            </fieldset>
          ) : null
        ) : sonrakiler.length > 0 ? (
          <div className="mt-3 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 text-sm text-slate-800">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={kapsam === 'herHafta'}
                onChange={(e) => setKapsam(e.target.checked ? 'herHafta' : 'tek')}
                className="mt-1"
              />
              <span>
                <span className="flex items-center gap-1 font-semibold text-indigo-900">
                  <Repeat className="h-4 w-4" /> Her hafta aynı dersi uygula
                </span>
                <span className="block text-xs text-slate-600">
                  Aynı gün ve saatte, {kisaTarih(bitis)} tarihine kadar {sonrakiler.length + 1} haftaya eklenir.
                </span>
              </span>
            </label>
            {tekrarCakisan.length ? (
              <div className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
                <p className="font-semibold">Bu haftalar çakışma yüzünden atlanacak:</p>
                {tekrarCakisan.map((c) => (
                  <p key={c}>{c}</p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {canliCakisma.length ? (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-900">
            {canliCakisma.map((c) => (
              <p key={c} className="flex items-start gap-1">
                <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" /> {c}
              </p>
            ))}
          </div>
        ) : null}
        {uyari ? (
          <p className="mt-3 flex items-center gap-1 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {uyari}
          </p>
        ) : null}
        {hata ? <p className="mt-3 whitespace-pre-line rounded-lg bg-red-50 p-2 text-sm text-red-800">{hata}</p> : null}
        <p className="mt-3 text-xs text-slate-500">
          Değişiklik hemen canlı ders programına ve öğrencilerin programına yansır. Öğretmen çakışması varsa kaydedilmez ve nedeni burada yazar.
        </p>

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {o ? (
            <button
              type="button"
              onClick={() => void iptalEt()}
              disabled={kaydediliyor}
              className="mr-auto inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              <Ban className="h-4 w-4" /> {kapsam !== 'tek' && esler.size > 0 ? `İptal et (${esler.size + 1} hafta)` : 'İptal et'}
            </button>
          ) : null}
          <button type="button" onClick={kapat} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">
            Vazgeç
          </button>
          <button
            type="button"
            disabled={!gecerli || kaydediliyor || (!o && !ogretmen && !etutMu(ders))}
            onClick={() => void kaydet()}
            className="inline-flex items-center gap-1 rounded-lg bg-[#173b70] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {kaydediliyor ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {kaydediliyor && ilerleme
              ? `Uygulanıyor ${ilerleme}`
              : kapsam === 'herHafta'
                ? 'Her haftaya uygula'
                : hedefSiniflar.length
                  ? 'Kaydet ve birleştir'
                  : 'Kaydet'}
          </button>
        </div>
      </div>
    </div>
  );
}
