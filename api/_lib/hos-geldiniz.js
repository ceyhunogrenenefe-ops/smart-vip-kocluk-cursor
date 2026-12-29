/**
 * Yeni kayıt "hoş geldiniz" penceresi: son 30 günde kaydolan öğrenci ve velisi.
 * Metinler Junior VIP rehberinden gelir; tarif tek yerde (junior-vip-guide.js) durur.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { JUNIOR_VIP_GUIDE } from './junior-vip-guide.js';

export const YENI_KAYIT_GUN = 30;

const SECENEKLER = [
  ['canli_ders', 'Canlı ders'],
  ['ozel_ders', 'Özel ders'],
  ['etut', 'Etüt'],
  ['deneme_giris', 'Deneme'],
  ['yazili_pdf', "Yazılı PDF'leri"]
];

/** Öğrencide düğme sayfayı açar (path), velide tarifi gösterir (metin). */
export function hosGeldinizSecenekleri(panel) {
  return SECENEKLER.flatMap(([id, ad]) => {
    const konu = JUNIOR_VIP_GUIDE.find((g) => g.id === id)?.[panel];
    if (!konu) return [];
    return [panel === 'student' ? { id, ad, path: konu.action.path } : { id, ad, metin: konu.reply }];
  });
}

export function yeniKayitMi(createdAt, simdi = new Date()) {
  const t = Date.parse(String(createdAt || ''));
  return Number.isFinite(t) && simdi.getTime() - t < YENI_KAYIT_GUN * 86400000;
}

/** @param scope resolveJuniorVipScope sonucu; öğrenci kimlikleri yalnız oturumdan gelir. */
export async function hosGeldinizDurumu(scope) {
  const veli = scope.panel === 'parent';
  // Öğrenci adına bakan koç/yöneticiye gösterilmez
  if (!veli && !(scope.panel === 'student' && scope.accessCtx?.roleSet?.has('student'))) return { goster: false };
  const ids = veli ? scope.children.map((c) => c.id) : [scope.studentId];
  if (!ids.length) return { goster: false };
  const { data, error } = await supabaseAdmin.from('students').select('id,created_at').in('id', ids);
  if (error) throw error;
  if (!(data || []).some((s) => yeniKayitMi(s.created_at))) return { goster: false };
  const sonuc = { goster: true, panel: scope.panel, secenekler: hosGeldinizSecenekleri(scope.panel) };
  if (!veli) return sonuc;
  // İlk girişteki zorunlu şifre penceresinin üstüne açılmasın
  const { data: hesap, error: hErr } = await supabaseAdmin
    .from('parent_accounts')
    .select('must_change_password')
    .eq('user_id', scope.userId)
    .maybeSingle();
  if (hErr) throw hErr;
  return hesap?.must_change_password ? { goster: false, bekle: true } : sonuc;
}
