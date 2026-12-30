import type { UserRole } from '../types';

/**
 * Yetki matrisi (özet)
 *
 * - super_admin: Tüm kurumlar + yönetici oluşturma (admin_limits bootstrap) + tam API/UI.
 * - admin: institution_id kapsamı — kullanıcı/koç/öğrenci, kota ayarı (PATCH /api/quota), raporlar, WhatsApp, sistem sayfaları.
 * - coach: Yalnızca coach_id ile eşleşen öğrenciler; haftalık/kitap/yazılı/AI vb.; görüşme oluşturma.
 * - teacher: Kurum içi — users’ta yalnızca student; öğrenci POST (koç zorunlu); kullanıcı silme yok; coaches salt okuma.
 *   Haftalık/kitap/yazılı API’de yalnızca GET (kurum filtresi); PATCH/POST yok. Görüşme oluşturma yok.
 * - student: Yalnızca kendi student_id verisi.
 *
 * UI rotaları aşağıda; API ayrıca satır/kurum bazında doğrular (JWT zorunlu hassas uçlar).
 */
export const ROUTE_ALLOWED_ROLES = {
  '/dashboard': ['super_admin', 'admin', 'teacher'],
  '/students': ['super_admin', 'admin', 'coach'],
  '/teachers': ['super_admin', 'admin', 'coach'],
  '/coaches': ['super_admin', 'admin'],
  '/topics': ['super_admin', 'admin'],
  '/topic-tracking': ['admin', 'coach', 'student'],
  '/exam-tracking': ['admin', 'coach', 'student'],
  '/edesis': ['super_admin', 'admin', 'coach'],
  '/edesis-analiz': ['super_admin', 'admin', 'coach', 'teacher', 'student'],
  '/student-edesis': ['student'],
  '/book-tracking': ['admin', 'coach'],
  '/written-exam': ['super_admin', 'admin', 'coach'],
  /** Kurum / sınıf yazılı sonuç raporu (zayıf öğrenciler, doldurma durumu) */
  '/yazili-sonuc-raporu': ['super_admin', 'admin'],
  '/pdf-import': ['admin', 'coach'],
  '/analytics': ['admin', 'coach'],
  '/attendance-report': ['super_admin', 'admin', 'coach', 'teacher'],
  '/class-lesson-topic-progress': ['super_admin', 'admin', 'coach'],
  '/coach-stats': ['super_admin', 'admin', 'coach'],
  '/ai-coach': ['super_admin', 'admin', 'coach'],
  '/reports': ['admin'],
  '/whatsapp': ['admin'],
  '/message-templates': ['admin', 'super_admin'],
  '/webhooks': ['super_admin', 'admin'],
  '/settings': ['super_admin', 'admin', 'teacher'],
  '/tracking': ['admin'],
  '/weekly-planner': ['super_admin', 'admin', 'coach', 'student'],
  '/my-profile': ['super_admin', 'admin', 'coach', 'student', 'teacher'],
  '/academic-center': ['super_admin', 'admin', 'coach', 'student', 'teacher'],
  '/academic-center/bbb-join': ['super_admin', 'admin', 'coach', 'student', 'teacher'],
  '/super-admin': ['super_admin', 'admin'],
  /** user_manager + CRM temsilcisi: yönetici olmayan personele bu sayfa (kurum kapsamı) */
  '/user-management': ['super_admin', 'admin', 'user_manager', 'crm_agent'],
  '/private-lesson-assignments': ['super_admin', 'admin'],
  '/subscription': ['super_admin', 'admin'],
  '/system-management': ['super_admin', 'admin'],
  '/student-dashboard': ['student'],
  '/student-reports': ['student'],
  '/student-analytics': ['student'],
  '/student-meetings': ['student'],
  '/coach-dashboard': ['coach'],
  '/coach-kilavuz': ['coach'],
  '/coach-reports': ['coach', 'admin', 'super_admin'],
  /** Arama temsilcisi kendi listesini gorur; yonetici hepsini */
  '/veli-memnuniyet': ['admin', 'super_admin', 'crm_agent', 'coach'],
  '/coach-whatsapp-settings': ['super_admin', 'admin', 'coach', 'teacher'],
  '/meetings': ['super_admin', 'admin', 'coach'],
  '/live-lessons': ['super_admin', 'admin', 'teacher', 'coach'],
  '/canli-ozel-ders': ['super_admin', 'admin', 'teacher', 'coach', 'student'],
  '/canli-ozel-ders/derslerim': ['super_admin', 'admin', 'teacher', 'coach'],
  '/canli-ozel-ders/takvim': ['super_admin', 'admin', 'teacher', 'coach', 'student'],
  '/canli-ozel-ders/ogrenciler': ['super_admin', 'admin', 'teacher', 'coach'],
  '/canli-ozel-ders/paketler': ['super_admin', 'admin'],
  '/canli-ozel-ders/odemeler': ['super_admin', 'admin', 'coach'],
  '/canli-ozel-ders/gecmis': ['super_admin', 'admin', 'teacher', 'coach', 'student'],
  '/canli-ozel-ders/raporlar': ['super_admin', 'admin', 'teacher', 'coach'],
  '/teacher-panel': ['teacher'],
  '/yazili-hazirlik': ['super_admin', 'admin', 'coach', 'teacher', 'student'],
  '/yazili-hazirlik-takip': ['super_admin', 'admin'],
  '/video-cozum-merkezi': ['super_admin', 'admin', 'coach', 'teacher'],
  '/ders-saatleri-yeni-donem/yazili-hazirlik': ['super_admin', 'admin'],
  '/teacher-solution-appointments': ['teacher', 'super_admin', 'admin'],
  '/class-live-lessons': ['super_admin', 'admin', 'coach', 'teacher'],
  '/schedule-planner': ['super_admin', 'admin'],
  '/ders-saatleri-yeni-donem': ['super_admin', 'admin'],
  '/class-schedule': ['student'],
  '/veli-onay': ['super_admin', 'admin', 'coach'],
  '/tahsilat-muhasebe': ['super_admin', 'admin'],
  '/muhasebe': ['super_admin', 'admin'],
  '/misafir-ogrenciler': ['super_admin', 'admin', 'coach'],
  '/soru-sor': ['student'],
  '/yardim': ['student', 'teacher', 'coach', 'admin', 'super_admin'],
  '/soru-deposu': ['super_admin', 'admin', 'teacher', 'coach', 'student'],
  '/soru-havuzu': ['super_admin', 'admin', 'teacher', 'coach'],
  '/soru-analitik': ['super_admin', 'admin', 'coach'],
  '/notifications': ['super_admin', 'admin', 'coach', 'teacher'],
  '/events': ['super_admin', 'admin', 'coach'],
  '/toplanti-takip': ['super_admin', 'admin'],
  '/crm': ['super_admin', 'admin', 'crm_agent'],
  '/crm/dashboard': ['super_admin', 'admin', 'crm_agent'],
  '/crm/gorevler': ['super_admin', 'admin', 'crm_agent'],
  '/crm/toplu-mesaj': ['super_admin', 'admin', 'crm_agent'],
  '/crm/etkinlik-formlari': ['super_admin', 'admin', 'crm_agent'],
  '/crm/web-siparisler': ['super_admin', 'admin', 'crm_agent'],
  '/crm/gunluk-rapor': ['super_admin', 'admin', 'crm_agent'],
  '/crm/inbox': ['super_admin', 'admin', 'crm_agent', 'coach'],
  '/crm/yorumlar': ['super_admin', 'admin'],
  '/crm/widgetler': ['super_admin', 'admin'],
  '/crm/sablonlar': ['super_admin', 'admin', 'crm_agent'],
  '/ogretmen-beyanlari': ['super_admin', 'admin'],
  // Reklam Videoları: öğretmen kendi görevleri; yönetici + kurgu ekibi (yetki sunucuda, ayarlardan)
  '/reklam-videolari': ['super_admin', 'admin', 'teacher', 'coach', 'crm_agent', 'user_manager'],
  '/trend-radar': ['super_admin', 'admin', 'teacher'],
  // Temsilciler de listeyi görür; ekleme/çıkarma sayfa içinde yöneticiye kapalı
  '/crm/agents': ['super_admin', 'admin', 'crm_agent'],
  '/kayit-takibi': ['super_admin', 'admin'],
  '/toplantilarim': ['coach', 'teacher'],
  '/kitap-siparisleri': ['super_admin', 'admin'],
  '/ozel-ders-talepleri': ['super_admin', 'admin'],
  '/ogretmen-profil-onaylari': ['super_admin', 'admin'],
  '/profilimi-duzenle': ['teacher', 'coach'],
  '/musaitlik-takvimim': ['teacher', 'coach'],
  '/edu-panel': ['super_admin', 'admin', 'coach', 'teacher'],
  '/edu-derslerim': ['student'],
  // AI Ders Ajanları geliştirme aşamasında: şimdilik yalnız süper admin
  '/ai-agents-admin': ['super_admin'],
  '/ai-agents': ['super_admin', 'admin', 'teacher', 'coach', 'student'],
  '/ai-agents/:id': ['super_admin', 'admin', 'teacher', 'coach', 'student'],
  '/exams': ['super_admin', 'admin', 'teacher', 'coach', 'student'],
  '/exams/take/:id': ['super_admin', 'admin', 'teacher', 'coach', 'student'],
  '/exams/result/:id': ['super_admin', 'admin', 'teacher', 'coach', 'student'],
  '/mobile/dersler': ['super_admin', 'admin', 'coach', 'teacher', 'student'],
  '/mobile/akademik': ['super_admin', 'admin', 'coach', 'teacher', 'student'],
  '/mobile/yonetim': ['super_admin', 'admin'],
  // Kitap Pazaryeri — Süper Admin yönetim paneli
  '/kitap-pazaryeri': ['super_admin', 'admin'],
  '/kitap-pazaryeri/saticilar': ['super_admin', 'admin'],
  '/kitap-pazaryeri/onaylar': ['super_admin', 'admin'],
  '/kitap-pazaryeri/kitaplar': ['super_admin', 'admin'],
  '/kitap-pazaryeri/teklifler': ['super_admin', 'admin'],
  '/kitap-pazaryeri/siparisler': ['super_admin', 'admin'],
  '/kitap-pazaryeri/kargo': ['super_admin', 'admin'],
  '/kitap-pazaryeri/hakedisler': ['super_admin', 'admin'],
  '/kitap-pazaryeri/kuponlar': ['super_admin', 'admin'],
  '/kitap-pazaryeri/raporlar': ['super_admin', 'admin'],
  '/kitap-pazaryeri/ayarlar': ['super_admin', 'admin'],
  // Edesis hata karneleri — öğrenci yalnız kendi karnesi (sunucu zorlar)
  '/hata-karnesi': ['student', 'super_admin', 'admin', 'coach', 'teacher'],
  // Deneme sınav takvimi — öğrenci yalnız kendi sınıfı (sunucu filtreler)
  '/deneme-takvimi': ['student', 'super_admin', 'admin', 'coach', 'teacher'],
  // Öğrenci/Veli Kitap Mağazası. CRM temsilcisi: yalnız hediye göndermek için (sepette kart/IBAN görmez).
  '/kitap-magazasi': ['student', 'parent', 'super_admin', 'admin', 'coach', 'teacher', 'crm_agent'],
  '/kitap-magazasi/:slug': ['student', 'parent', 'super_admin', 'admin', 'coach', 'teacher', 'crm_agent'],
  '/sepet': ['student', 'parent', 'super_admin', 'admin', 'crm_agent'],
  '/kitap-odeme': ['student', 'parent', 'super_admin', 'admin'],
  // Veli paneli (kullanıcı adı = veli telefonu) ve yönetim ekranları
  '/veli-paneli': ['parent'],
  '/veli-hesaplari': ['super_admin', 'admin', 'coach'],
  '/veli-talepleri': ['super_admin', 'admin'],
  // Satıcı paneli
  '/vendor-panel': ['vendor_admin', 'super_admin'],
  '/vendor-panel/genel': ['vendor_admin', 'super_admin'],
  '/vendor-panel/kitaplarim': ['vendor_admin', 'super_admin'],
  '/vendor-panel/tekliflerim': ['vendor_admin', 'super_admin'],
  '/vendor-panel/siparislerim': ['vendor_admin', 'super_admin'],
  '/vendor-panel/hakedislerim': ['vendor_admin', 'super_admin']
} as const satisfies Record<string, readonly UserRole[]>;

export type ProtectedAppPath = keyof typeof ROUTE_ALLOWED_ROLES;

/** Kitap mağazasında «Hediye olarak gönder» yetkisi. Sunucu: api/_lib/commerce-gift.js GIFT_SENDER_ROLES. */
export const GIFT_SENDER_ROLES: readonly UserRole[] = ['super_admin', 'admin', 'crm_agent'];

/** Sepette kartla / IBAN ile kendi adına ödeme yapabilen roller (/kitap-odeme ile aynı). */
export const STORE_BUYER_ROLES: readonly UserRole[] = ['student', 'parent', 'super_admin', 'admin'];

export function rolesForProtectedRoute(path: ProtectedAppPath): UserRole[] {
  return [...ROUTE_ALLOWED_ROLES[path]];
}

/** JWT / kullanıcı satırı `roles[]` ile birincil `role` tekilleştirilir */
export type UserWithRoleTags = { role: UserRole; roles?: UserRole[] };

export function userRoleTags(user: UserWithRoleTags | null | undefined): UserRole[] {
  if (!user) return [];
  const from = Array.isArray(user.roles) && user.roles.length ? user.roles : [];
  const set = new Set<UserRole>([...from, user.role]);
  return [...set];
}

export function userHasAnyRole(
  user: UserWithRoleTags | null | undefined,
  allowed: readonly UserRole[]
): boolean {
  if (!allowed.length) return true;
  const tags = userRoleTags(user);
  return tags.some((t) => (allowed as readonly UserRole[]).includes(t));
}
