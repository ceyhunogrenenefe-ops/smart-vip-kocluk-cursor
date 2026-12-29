/**
 * Yeni kayıt "hoş geldiniz" penceresi: son 30 günde kaydolan öğrenci ve velisi, hesabı açılan öğretmen.
 * Metinler Junior VIP rehberinden gelir; tarif tek yerde (junior-vip-guide.js) durur.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { JUNIOR_VIP_GUIDE } from './junior-vip-guide.js';
import { JUNIOR_VIP_TEACHER_GUIDE } from './junior-vip-teacher-guide.js';

export const YENI_KAYIT_GUN = 30;

const SECENEKLER = [
  ['canli_ders', 'Canlı ders'],
  ['ozel_ders', 'Özel ders'],
  ['etut', 'Etüt'],
  ['deneme_giris', 'Deneme'],
  ['yazili_pdf', "Yazılı PDF'leri"]
];

const OGRETMEN_SECENEKLERI = [
  ['ders_ekle', 'Özel ders ekleme'],
  ['ders_ertele', 'Ders saatini değiştirme'],
  ['canli_ders', 'Grup dersine girme'],
  ['yoklama', 'Yoklama alma'],
  ['ses_mikrofon', 'Ses ve mikrofon'],
  ['deneme_sonuc', 'Deneme sonuçları'],
  ['yazili_pdf', "Yazılı PDF'leri"],
  ['musaitlik', 'Müsaitlik takvimim']
];

/** Öğretmende düğme önce tarifi gösterir, oradan sayfaya geçilir. */
export function ogretmenSecenekleri() {
  return OGRETMEN_SECENEKLERI.map(([id, ad]) => {
    const { reply, action } = JUNIOR_VIP_TEACHER_GUIDE.find((g) => g.id === id).teacher;
    // "… açıyorum" sohbet içindir; pencerede sayfayı öğretmen düğmeyle açar
    const metin = reply.replace(/, (şimdi )?açıyorum\./, '.').replace(/^("[^"]+") sayfasını açıyorum\./, '$1 sayfasını kullanırsınız.');
    return { id, ad, metin, ...(action ? { path: action.path } : {}) };
  });
}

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
  const roller = scope.accessCtx?.roleSet;
  if (roller?.has('teacher')) {
    if (roller.has('admin') || roller.has('super_admin') || !scope.userId) return { goster: false };
    const { data, error } = await supabaseAdmin.from('users').select('created_at').eq('id', scope.userId).maybeSingle();
    if (error) throw error;
    if (!yeniKayitMi(data?.created_at)) return { goster: false };
    return { goster: true, panel: 'teacher', secenekler: ogretmenSecenekleri() };
  }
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
