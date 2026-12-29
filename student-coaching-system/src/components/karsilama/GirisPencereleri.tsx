import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../lib/session';
import YaziliKarsilama from '../yazili/YaziliKarsilama';
import HosGeldiniz, { type HosGeldinizVerisi } from './HosGeldiniz';

/** Velinin ilk girişteki zorunlu şifre değişimi bitince gönderilir. */
export const VELI_SIFRE_TAMAM = 'veli:sifre-tamam';

const YONETIM = ['super_admin', 'admin'];
const PERSONEL = [...YONETIM, 'coach', 'teacher'];
const anahtar = (userId: string) => `hos_geldiniz:${userId}`;

function goruldu(userId: string): boolean {
  try {
    return localStorage.getItem(anahtar(userId)) === '1';
  } catch {
    return false;
  }
}

function gorulduYaz(userId: string) {
  try {
    localStorage.setItem(anahtar(userId), '1');
  } catch {
    /* depolama kapalıysa pencere bir sonraki girişte yeniden çıkar */
  }
}

/** 'yok': gösterilecek karşılama yok, sıra yazılı duyurusunda. */
type Durum = { userId: string; sonuc: 'yok' | 'bekle' | 'kapandi' | HosGeldinizVerisi };

/**
 * Girişte açılan pencereler sırayla: önce yeni kayıt karşılaması. O gösterildiyse yazılı duyurusu
 * bir sonraki girişe kalır; ikisi üst üste ya da art arda açılmaz.
 */
export default function GirisPencereleri() {
  const { effectiveUser, isImpersonating } = useAuth();
  const [durum, setDurum] = useState<Durum | null>(null);

  const userId = effectiveUser?.id || '';
  const roller = [effectiveUser?.role, ...(effectiveUser?.roles || [])].map(String);
  const uygun =
    !isImpersonating &&
    (roller.includes('teacher')
      ? !roller.some((r) => YONETIM.includes(r))
      : (roller.includes('student') || roller.includes('parent')) && !roller.some((r) => PERSONEL.includes(r)));

  useEffect(() => {
    if (!userId || !uygun || goruldu(userId)) return;
    let iptal = false;
    const sor = async () => {
      let sonuc: Durum['sonuc'] = 'yok';
      try {
        const res = await apiFetch('/api/junior-vip?op=hos-geldiniz');
        if (res.ok) {
          const j = (await res.json()) as Partial<HosGeldinizVerisi> & { goster?: boolean; bekle?: boolean };
          if (j.goster && j.panel && j.secenekler?.length) sonuc = { panel: j.panel, secenekler: j.secenekler };
          else if (j.bekle) sonuc = 'bekle';
        }
      } catch {
        /* karşılama açılamazsa sayfa etkilenmez */
      }
      if (!iptal) setDurum({ userId, sonuc });
    };
    const yeniden = () => void sor();
    void sor();
    window.addEventListener(VELI_SIFRE_TAMAM, yeniden);
    return () => {
      iptal = true;
      window.removeEventListener(VELI_SIFRE_TAMAM, yeniden);
    };
  }, [userId, uygun]);

  const kapat = useCallback(() => {
    gorulduYaz(userId);
    setDurum({ userId, sonuc: 'kapandi' });
  }, [userId]);

  const simdiki = durum && durum.userId === userId ? durum.sonuc : null;
  if (simdiki && typeof simdiki === 'object') return <HosGeldiniz veri={simdiki} onKapat={kapat} />;
  const siraYazilida = simdiki ? simdiki === 'yok' : !userId || !uygun || goruldu(userId);
  return siraYazilida ? <YaziliKarsilama /> : null;
}
