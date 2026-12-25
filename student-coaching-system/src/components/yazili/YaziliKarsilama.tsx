import React, { useEffect, useRef, useState } from 'react';
import { FileText, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../lib/session';

type Mesaj = { baslik: string; metin: string; kime?: string; kod?: string; git?: boolean };

/** Sunucudaki KARSILAMA_BITIS (api/_lib/yazili-karsilama.js) ile aynı: 15 Ocak gün sonu */
const KARSILAMA_BITIS = Date.parse('2027-01-16T00:00:00+03:00');
const ROLLER = ['student', 'teacher', 'parent'];
const anahtar = (userId: string) => `yazili_karsilama_2027_1d2y:${userId}`;
/** Lise eklenmeden önce "Anladım" diyenlerde kayıt 'tamam'dır; onlara yalnız lise mesajı gösterilir. */
const ESKI_TAMAM = 'tamam';
const TAMAM = 'tamam-lise';
const bugun = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());

function oku(userId: string): string {
  try {
    return localStorage.getItem(anahtar(userId)) || '';
  } catch {
    return '';
  }
}

function yaz(userId: string, deger: string) {
  try {
    localStorage.setItem(anahtar(userId), deger);
  } catch {
    /* depolama kapalıysa pencere bir sonraki girişte yeniden çıkar */
  }
}

/** 5–11. sınıf öğrenci, veli ve öğretmenine yazılı çalışmaları duyurusu: "Anladım" denene kadar günde bir kez. */
export default function YaziliKarsilama() {
  const { effectiveUser } = useAuth();
  const navigate = useNavigate();
  const [acik, setAcik] = useState<{ userId: string; mesajlar: Mesaj[] } | null>(null);
  const dugme = useRef<HTMLButtonElement>(null);

  const userId = effectiveUser?.id || '';
  const uygun = [effectiveUser?.role, ...(effectiveUser?.roles || [])].some((r) => ROLLER.includes(String(r)));

  useEffect(() => {
    if (!userId || !uygun || Date.now() >= KARSILAMA_BITIS) return;
    const kayit = oku(userId);
    if (kayit === TAMAM || kayit === bugun()) return;
    let iptal = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/yazili-hazirlik?op=karsilama');
        if (!res.ok) return;
        const j = (await res.json()) as { mesajlar?: Mesaj[] };
        if (iptal) return;
        const gelen = Array.isArray(j.mesajlar) ? j.mesajlar : [];
        const mesajlar = kayit === ESKI_TAMAM ? gelen.filter((m) => m.kod === 'lise') : gelen;
        yaz(userId, kayit === ESKI_TAMAM && !mesajlar.length ? TAMAM : bugun());
        if (mesajlar.length) setAcik({ userId, mesajlar });
      } catch {
        /* duyuru açılamazsa sayfa etkilenmez */
      }
    })();
    return () => {
      iptal = true;
    };
  }, [userId, uygun]);

  const goster = acik && acik.userId === userId ? acik : null;

  useEffect(() => {
    if (!goster) return;
    dugme.current?.focus();
    const tus = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAcik(null);
    };
    window.addEventListener('keydown', tus);
    return () => window.removeEventListener('keydown', tus);
  }, [goster]);

  if (!goster) return null;

  const anladim = () => {
    yaz(goster.userId, TAMAM);
    setAcik(null);
  };
  const gidebilir = goster.mesajlar.some((m) => m.git);

  return (
    <div className="fixed inset-0 z-[280] flex items-center justify-center bg-slate-950/55 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="yazili-karsilama-baslik"
        className="flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 bg-[#173b70] px-5 py-4 text-white">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <FileText className="h-5 w-5 shrink-0" /> Yazılıya Hazırlık
          </p>
          <button type="button" onClick={() => setAcik(null)} aria-label="Kapat" className="rounded-lg p-1.5 hover:bg-white/15">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-5 overflow-y-auto px-5 py-5">
          {goster.mesajlar.map((m, i) => (
            <div key={i}>
              <h2 id={i === 0 ? 'yazili-karsilama-baslik' : undefined} className="text-lg font-bold text-[#173b70]">
                {m.baslik}
              </h2>
              {m.kime ? <p className="mt-1 text-sm font-semibold text-slate-600">Öğrenci: {m.kime}</p> : null}
              <p className="mt-2 text-[15px] leading-relaxed text-slate-700">{m.metin}</p>
            </div>
          ))}
          <p className="text-sm font-semibold text-slate-500">Online VIP Dershane</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-4">
          <button
            ref={gidebilir ? undefined : dugme}
            type="button"
            onClick={anladim}
            className={`rounded-lg px-4 py-2.5 text-sm font-semibold ${
              gidebilir ? 'border border-slate-300 text-slate-700 hover:bg-slate-50' : 'bg-[#173b70] text-white'
            }`}
          >
            Anladım
          </button>
          {gidebilir ? (
            <button
              ref={dugme}
              type="button"
              onClick={() => {
                anladim();
                navigate('/yazili-hazirlik');
              }}
              className="rounded-lg bg-[#173b70] px-4 py-2.5 text-sm font-semibold text-white"
            >
              Çalışmalara git
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
