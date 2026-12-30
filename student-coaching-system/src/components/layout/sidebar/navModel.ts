import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard,
  Users,
  GraduationCap,
  BarChart3,
  Settings,
  BookOpen,
  MessageCircle,
  TrendingUp,
  Calendar,
  CheckSquare,
  Brain,
  ClipboardList,
  Webhook,
  BookMarked,
  FileCheck,
  UserCog,
  CreditCard,
  Server,
  Radio,
  MessageSquareText,
  Sparkles,
  Video,
  FileText,
  Wallet,
  CircleHelp,
  HelpCircle,
  Bell,
  Presentation,
  MapPin,
  User,
  CalendarDays,
  Bot,
  CloudDownload,
  ScrollText,
  ClipboardCheck,
  UserCheck,
  ShoppingBag,
  Store,
  Puzzle,
  PhoneCall,
  School,
  Clapperboard,
  Radar
} from 'lucide-react';
import type { UserRole } from '../../../types';
import { isPathAllowedForProductScope, type ProductScope } from '../../../config/productScope';

export type FlatNavItem = { path: string; label: string; icon: LucideIcon };

/** Eski üst menü — artık Kitap Pazaryeri → Sipariş formu */
export const NAV_KITAP_SIPARISLERI: FlatNavItem = {
  path: '/kitap-pazaryeri',
  icon: BookOpen,
  label: 'Kitap Pazaryeri'
};

/** Admin / süper admin — veli hesapları (kullanıcı adı = veli telefonu) ve veli talepleri */
export const NAV_VELI_HESAPLARI: FlatNavItem = {
  path: '/veli-hesaplari',
  icon: UserCheck,
  label: 'Veli Hesapları'
};
export const NAV_VELI_TALEPLERI: FlatNavItem = {
  path: '/veli-talepleri',
  icon: MessageSquareText,
  label: 'Veli Talepleri'
};

/** Veli menüsü */
export const PARENT_NAV_ITEMS: FlatNavItem[] = [
  { path: '/veli-paneli', icon: LayoutDashboard, label: 'Veli Paneli' },
  { path: '/kitap-magazasi', icon: ShoppingBag, label: 'Kitap Mağazası' }
];

/** Admin / süper admin — web sitesinden gelen özel ders talepleri */
export const NAV_OZEL_DERS_TALEPLERI: FlatNavItem = {
  path: '/ozel-ders-talepleri',
  icon: GraduationCap,
  label: 'Özel ders talepleri'
};

/** Reklam Videoları — öğretmen görevleri, yönetici/kurgu incelemesi */
export const NAV_AD_VIDEOS: FlatNavItem = {
  path: '/reklam-videolari',
  icon: Clapperboard,
  label: 'Reklam Videoları'
};

/** Trend Radar — süper admin, admin, öğretmen */
export const NAV_TREND_RADAR: FlatNavItem = {
  path: '/trend-radar',
  icon: Radar,
  label: 'Trend Radar'
};

/** Admin / süper admin — öğretmen vitrin profil onayları */
export const NAV_TEACHER_PROFILE_APPROVALS: FlatNavItem = {
  path: '/ogretmen-profil-onaylari',
  icon: FileCheck,
  label: 'Öğretmen profil & yorum onayları'
};

/** Öğretmen — özel ders vitrin profili */
export const NAV_TEACHER_VITRINE_PROFILE: FlatNavItem = {
  path: '/profilimi-duzenle',
  icon: User,
  label: 'Profilimi Düzenle'
};

/** Öğretmen — özel ders müsaitlik takvimi */
export const NAV_TEACHER_AVAILABILITY: FlatNavItem = {
  path: '/musaitlik-takvimim',
  icon: CalendarDays,
  label: 'Müsaitlik Takvimim'
};

/** Öğrenci — Akademik Merkez (grup başlığı; alt menü STUDENT_ACADEMIC_CENTER_NAV_ITEMS) */
export const STUDENT_NAV_ACADEMIC_CENTER: FlatNavItem = {
  path: '/academic-center',
  icon: Sparkles,
  label: 'Akademik Merkez'
};

/** Öğrenci — Akademik Merkez alt menüsü (mevcut ?tab= rotaları) */
export const STUDENT_ACADEMIC_CENTER_NAV_ITEMS: FlatNavItem[] = [
  { path: '/academic-center?tab=study', icon: School, label: 'Etüt Sınıfları' },
  { path: '/academic-center?tab=exam', icon: ClipboardList, label: 'Deneme Optik' },
  { path: '/academic-center?tab=pool', icon: BookOpen, label: 'Soru Havuzları' }
];

/** Öğrenci — Soru Sor (sidebar’da yalnız, grup dışı) */
export const NAV_MY_PROFILE: FlatNavItem = {
  path: '/my-profile',
  icon: User,
  label: 'Profilim'
};

export const STUDENT_NAV_SORU_SOR: FlatNavItem = {
  path: '/soru-sor',
  icon: CircleHelp,
  label: 'Soru Sor'
};

export const STUDENT_NAV_YARDIM: FlatNavItem = {
  path: '/yardim',
  icon: HelpCircle,
  label: 'Yardım'
};

/** Öğretmen / koç menüsünde ortak Yardım girişi */
export const STAFF_NAV_YARDIM: FlatNavItem = {
  path: '/yardim',
  icon: HelpCircle,
  label: 'Yardım'
};

/** Ödev + animasyon içerik sayfası (öğrenci / koç / öğretmen) */
export const EDU_HOMEWORK_ANIMATIONS_LABEL = 'Ödevlerim ve Animasyonlarım';

/** Öğrenci — Ders & görüşmeler (Akademik Merkez’in altında) */
export const STUDENT_LESSON_NAV_ITEMS: FlatNavItem[] = [
  { path: '/edu-derslerim', icon: Presentation, label: EDU_HOMEWORK_ANIMATIONS_LABEL },
  { path: '/ai-agents', icon: Bot, label: 'AI Koçlarım' },
  { path: '/exams', icon: ClipboardList, label: 'AI Denemelerim' },
  { path: '/class-schedule', icon: Calendar, label: 'Canlı Grup Dersleri' },
  { path: '/canli-ozel-ders', icon: Radio, label: 'Canlı özel derslerim' },
  { path: '/student-meetings', icon: Video, label: 'Görüşmelerim' }
];

/** Öğrenci Paneli — Sidebar’da accordion altında */
export const STUDENT_PANEL_SUBMENU_ITEMS: FlatNavItem[] = [
  { path: '/weekly-planner', icon: Calendar, label: 'Haftalık plan' },
  { path: '/topic-tracking', icon: CheckSquare, label: 'Konu takibi' },
  { path: '/student-dashboard/denemeler', icon: ClipboardList, label: 'Deneme sınavları' },
  { path: '/student-dashboard/yazili', icon: FileCheck, label: 'Yazılılarım' },
  { path: '/student-dashboard/kitaplar', icon: BookMarked, label: 'Kitaplarım' },
  { path: '/yazili-hazirlik', icon: FileText, label: 'Yazılıya Hazırlık' },
  { path: '/soru-deposu', icon: BookMarked, label: 'Soru Deposu' },
];

export const NAV_SORU_DEPOSU: FlatNavItem = {
  path: '/soru-deposu',
  icon: BookMarked,
  label: 'Soru Deposu'
};

export const NAV_YAZILI_HAZIRLIK: FlatNavItem = {
  path: '/yazili-hazirlik',
  icon: FileText,
  label: 'Yazılıya Hazırlık'
};

/** Yönetici: hangi öğretmen kaç yazılı hazırlık çalışması yükledi */
export const NAV_YAZILI_HAZIRLIK_TAKIP: FlatNavItem = {
  path: '/yazili-hazirlik-takip',
  icon: ClipboardCheck,
  label: 'Yazılı Hazırlık Takibi'
};

/** Yönetici: kurum / sınıf yazılı ortalamaları, eylem gereken öğrenciler */
export const NAV_YAZILI_SONUC_RAPORU: FlatNavItem = {
  path: '/yazili-sonuc-raporu',
  icon: FileCheck,
  label: 'Yazılı Sonuç Raporu'
};

export const NAV_VIDEO_SOLUTION_CENTER: FlatNavItem = {
  path: '/video-cozum-merkezi',
  icon: Video,
  label: 'Video Çözüm Merkezi'
};

/** Tüm dashboard'lar tek "Dashboard" grubunda: ana panel + yazılı hazırlık + video çözüm */
const DASHBOARD_ORDER = [
  '/dashboard',
  '/coach-dashboard',
  '/teacher-panel',
  '/yazili-hazirlik',
  '/soru-deposu',
  '/yazili-hazirlik-takip',
  '/video-cozum-merkezi'
] as const;
const DASHBOARD_PATHS = new Set<string>(DASHBOARD_ORDER);

/**
 * Koç ve öğretmen (yönetici olmayan) için "Ayarlar" grubu: profil, müsaitlik,
 * bildirimler, kullanım kılavuzu, WhatsApp merkezi.
 */
const STAFF_SETTINGS_ORDER = [
  '/profilimi-duzenle',
  '/musaitlik-takvimim',
  '/notifications',
  '/coach-kilavuz',
  '/yardim',
  '/coach-whatsapp-settings',
  '/settings'
] as const;
const STAFF_SETTINGS_PATHS = new Set<string>(STAFF_SETTINGS_ORDER);

/** Ayarlar grubunu kullanan roller: koç / öğretmen, yönetici değil. */
export function usesStaffSettingsGroup(tags: UserRole[]): boolean {
  return (
    (tags.includes('coach') || tags.includes('teacher')) &&
    !tags.includes('admin') &&
    !tags.includes('super_admin')
  );
}

const PANEL_PATHS = new Set([
  '/student-dashboard',
  /** Koc/ogretmen vitrin profili — panel satirinda (rest'e dusmesin) */
  '/profilimi-duzenle',
  '/musaitlik-takvimim'
]);

const LESSON_PATHS = new Set([
  '/class-live-lessons',
  '/reklam-videolari',
  '/trend-radar',
  '/ders-saatleri-yeni-donem',
  '/schedule-planner',
  '/canli-ozel-ders',
  '/live-lessons',
  '/meetings',
  '/class-schedule',
  '/student-meetings',
  '/edu-panel',
  '/edu-derslerim',
  '/ai-agents',
  '/ai-agents-admin',
  '/exams'
]);

/** Sidebar’da tek giriş; alt sekmeler sayfa üst menüsünde (PrivateLiveLayout). */
export function privateLiveNavForRoles(tags: UserRole[]): FlatNavItem[] {
  const isStudentOnly =
    tags.includes('student') &&
    !tags.some((t) => ['super_admin', 'admin', 'coach', 'teacher'].includes(t));
  if (isStudentOnly) {
    return [{ path: '/canli-ozel-ders', icon: Radio, label: 'Canlı özel derslerim' }];
  }
  return [{ path: '/canli-ozel-ders', icon: Radio, label: 'Canlı Özel Ders' }];
}

/** Mobil alt sekme — Ders & Görüşmeler aktif eşleşmesi */
export const MOBILE_LESSON_MATCH_PATHS = [...LESSON_PATHS] as const;

/** Mobil alt sekme — Akademik takip aktif eşleşmesi */
export const MOBILE_ACADEMIC_MATCH_PATHS = [
  '/mobile/akademik',
  '/academic-center',
  '/weekly-planner',
  '/tracking',
  '/book-tracking',
  '/exam-tracking',
  '/edesis',
  '/edesis-analiz',
  '/written-exam',
  '/yazili-sonuc-raporu',
  '/topic-tracking',
  '/analytics',
  '/attendance-report',
  '/class-lesson-topic-progress',
  '/soru-sor',
  '/soru-havuzu',
  '/soru-analitik',
  '/student-dashboard',
  '/yazili-hazirlik',
  '/soru-deposu',
  '/student-analytics',
  '/exam-tracking',
  '/deneme-takvimi',
  '/ai-coach'
] as const;

const ACADEMIC_CENTER_PATH = '/academic-center';

const ACADEMIC_PATHS = new Set([
  '/weekly-planner',
  '/tracking',
  '/book-tracking',
  '/exam-tracking',
  '/deneme-takvimi',
  '/edesis',
  '/edesis-analiz',
  '/written-exam',
  '/yazili-sonuc-raporu',
  '/topic-tracking',
  '/analytics',
  '/attendance-report',
  '/class-lesson-topic-progress',
  '/soru-sor',
  '/soru-havuzu',
  '/soru-analitik',
  '/ai-coach'
]);

/** Öğrenci, öğretmen ve koçlar — tek alt menü */
const TEAM_PATHS = new Set(['/students', '/veli-hesaplari', '/veli-talepleri', '/teachers', '/coaches']);
const TEAM_ORDER = ['/students', '/veli-hesaplari', '/veli-talepleri', '/teachers', '/coaches'] as const;

/** WhatsApp paneli + şablonlar + koç merkezi */
const WHATSAPP_PATHS = new Set(['/whatsapp', '/message-templates', '/coach-whatsapp-settings']);
const WHATSAPP_ORDER = ['/whatsapp', '/message-templates', '/coach-whatsapp-settings'] as const;

/** Kurum / kullanıcı / sistem (öğrenci–öğretmen–koç listeleri ayrı grupta) */
const ORG_SYSTEM_PATHS = new Set([
  '/super-admin',
  '/user-management',
  '/notifications',
  '/system-management',
  '/veli-onay',
  '/muhasebe',
  // Ayarlar ayri bir grup degil; Kurum & Sistem'in altinda duruyor
  '/settings',
  '/webhooks'
]);
const ORG_SYSTEM_ORDER = [
  '/super-admin',
  '/user-management',
  '/notifications',
  '/system-management',
  '/veli-onay',
  '/muhasebe',
  '/settings',
  '/webhooks'
] as const;

/** CRM — tek açılır grup; sıra: günlük kullanım önce */
const CRM_ORDER = [
  '/crm/inbox',
  '/crm/web-siparisler',
  '/crm',
  '/crm/gorevler',
  '/crm/toplu-mesaj',
  '/crm/dashboard',
  '/crm/gunluk-rapor',
  '/crm/yorumlar',
  '/crm/widgetler',
  '/crm/sablonlar'
] as const;
const CRM_PATHS = new Set<string>(CRM_ORDER);
/** Grup başlığı "CRM" olduğu için alt öğelerde tekrar edilmez */
const CRM_LABELS: Record<string, string> = {
  '/crm/inbox': 'Gelen Kutusu',
  '/crm/web-siparisler': 'Web Sitesinden Gelen Siparişler',
  '/crm': 'Pipeline',
  '/crm/gorevler': 'Görevler',
  '/crm/toplu-mesaj': 'Toplu Mesaj',
  '/crm/dashboard': 'Dashboard',
  '/coach-reports': 'Koç Raporları',
  '/veli-memnuniyet': 'Veli Memnuniyet ve Takip',
  '/crm/gunluk-rapor': 'Günlük Rapor',
  '/crm/yorumlar': 'Instagram Yorumları',
  '/crm/widgetler': 'Widgetler',
  '/crm/sablonlar': 'WhatsApp Şablonları'
};

/**
 * Ayarlar artik kendi grubu degil (Kurum & Sistem altinda). Bu kume yalnizca
 * "koc panelinde ayarlar gorunmesin" suzgeci icin duruyor.
 */
const SETTINGS_PATHS = new Set(['/settings', '/webhooks']);

const LESSON_LABELS: Record<string, string> = {
  '/class-live-lessons': 'Canlı Grup Dersleri',
  '/ders-saatleri-yeni-donem': 'Ders Programı Planlayıcısı',
  '/schedule-planner': 'Ders Programı Planlayıcı',
  '/canli-ozel-ders': 'Canlı Özel Ders',
  '/live-lessons': 'Canlı Özel Dersler',
  '/meetings': 'Online Görüşmeler',
  '/class-schedule': 'Canlı Grup Dersleri',
  '/student-meetings': 'Online Görüşmeler',
  '/edu-panel': EDU_HOMEWORK_ANIMATIONS_LABEL,
  '/edu-derslerim': EDU_HOMEWORK_ANIMATIONS_LABEL,
  '/reklam-videolari': 'Reklam Videoları',
  '/trend-radar': 'Trend Radar',
  '/ai-agents': 'AI Koçlarım',
  '/ai-agents-admin': 'AI Ders Ajanları',
  '/exams': 'AI Denemelerim'
};

const ACADEMIC_LABELS: Record<string, string> = {
  '/weekly-planner': 'Haftalık Plan',
  '/tracking': 'Haftalık Takip',
  '/book-tracking': 'Kitap Takibi',
  '/exam-tracking': 'Sınav Takibi',
  '/deneme-takvimi': 'Deneme Sınav Takvimi',
  '/edesis': 'Edesis',
  '/edesis-analiz': 'Edesis sınav analizi',
  '/written-exam': 'Yazılı Takibi',
  '/topic-tracking': 'Konu Takibi',
  '/academic-center': 'Akademik Merkez',
  '/analytics': 'Analiz Paneli',
  '/attendance-report': 'Yoklama raporu',
  '/class-lesson-topic-progress': 'Grup dersi konu ilerlemesi',
  '/soru-sor': 'Soru Sor',
  '/soru-havuzu': 'Soru Havuzu',
  '/soru-analitik': 'Soru Analitiği',
  '/ai-coach': 'AI Koç'
};

function withProfileNav(items: FlatNavItem[]): FlatNavItem[] {
  // Profilim sidebar’da yok — TopBar kullanıcı menüsünden açılır
  return items.filter((i) => i.path !== NAV_MY_PROFILE.path);
}

function mergeSideMenus(groups: FlatNavItem[][]): FlatNavItem[] {
  const map = new Map<string, FlatNavItem>();
  for (const group of groups) {
    for (const item of group) {
      if (!map.has(item.path)) map.set(item.path, item);
    }
  }
  return [...map.values()];
}

/**
 * Yalnız platform (Online VIP) kurumunda görünen sayfalar. Yeni kurumlarda
 * (ör. TÜRKÇE UZMANI) menüde çıkmaz; ilgili içerik platforma özeldir.
 */
const PLATFORM_ONLY_PATHS = new Set<string>([
  '/kitap-pazaryeri',
  '/ozel-ders-talepleri',
  '/ogretmen-profil-onaylari',
  '/reports',
  '/private-lesson-assignments'
]);

const PLATFORM_PRIMARY_INSTITUTION_ID = '73323d75-eea1-4552-8bba-d50555423589';

/**
 * Kurum platform kurumu değilse platforma özel sayfaları ayıkla.
 * "Sadece CRM" paketindeki kurumda yalnız CRM ve hesap sayfaları kalır.
 */
export function filterNavForInstitution(
  items: FlatNavItem[],
  institutionId?: string | null,
  productScope: ProductScope = 'full'
): FlatNavItem[] {
  const id = String(institutionId || '').trim();
  const scoped =
    productScope === 'crm' ? items.filter((i) => isPathAllowedForProductScope(i.path, 'crm')) : items;
  if (!id || id === PLATFORM_PRIMARY_INSTITUTION_ID) return scoped;
  return scoped.filter((i) => !PLATFORM_ONLY_PATHS.has(i.path));
}

/** Rol birleşimine göre düz menü (mevcut davranışla uyumlu). */
export function getFlatMenuForRoles(tags: UserRole[]): FlatNavItem[] {
  if (tags.includes('super_admin')) {
    return [
      { path: '/dashboard', icon: LayoutDashboard, label: 'Ana Panel' },
      NAV_YAZILI_HAZIRLIK,
    NAV_SORU_DEPOSU,
      NAV_YAZILI_HAZIRLIK_TAKIP,
      NAV_VIDEO_SOLUTION_CENTER,
      { path: '/weekly-planner', icon: Calendar, label: 'Haftalık plan' },
      { path: '/attendance-report', icon: ClipboardList, label: 'Yoklama raporu' },
      { path: '/class-lesson-topic-progress', icon: MapPin, label: 'Grup dersi konu ilerlemesi' },
      { path: '/coach-stats', icon: BarChart3, label: 'Koç İstatistikleri' },
      { path: '/academic-center', icon: Sparkles, label: 'Akademik Merkez' },
      { path: '/deneme-takvimi', icon: CalendarDays, label: 'Deneme Sınav Takvimi' },
      { path: '/written-exam', icon: FileCheck, label: 'Yazılı Takip' },
      NAV_YAZILI_SONUC_RAPORU,
      ...privateLiveNavForRoles(['super_admin']),
      { path: '/class-live-lessons', icon: Calendar, label: 'Canlı Grup Dersi' },
      { path: '/misafir-ogrenciler', icon: Users, label: 'Misafir Öğrenciler' },
      { path: '/ders-saatleri-yeni-donem', icon: CalendarDays, label: 'Ders Programı Planlayıcısı' },
      { path: '/meetings', icon: Video, label: 'Online görüşmeler' },
      { path: '/edu-panel', icon: Presentation, label: EDU_HOMEWORK_ANIMATIONS_LABEL },
      NAV_AD_VIDEOS,
      NAV_TREND_RADAR,
      STAFF_NAV_YARDIM,
      { path: '/students', icon: GraduationCap, label: 'Öğrenciler' },
      { path: '/veli-memnuniyet', icon: PhoneCall, label: 'Veli Memnuniyet ve Takip' },
      NAV_VELI_HESAPLARI,
      NAV_VELI_TALEPLERI,
      { path: '/teachers', icon: GraduationCap, label: 'Öğretmenler' },
      { path: '/coaches', icon: Users, label: 'Koçlar' },
      { path: '/super-admin', icon: Server, label: 'Kurum Yönetimi' },
      { path: '/user-management', icon: UserCog, label: 'Kullanıcı Yönetimi' },
      { path: '/notifications', icon: Bell, label: 'Bildirimler' },
      { path: '/events', icon: CalendarDays, label: 'Etkinlikler' },
      { path: '/crm/dashboard', icon: BarChart3, label: 'CRM Dashboard' },
      { path: '/crm/gorevler', icon: ClipboardCheck, label: 'CRM Görevler' },
      { path: '/crm/toplu-mesaj', icon: MessageCircle, label: 'CRM Toplu mesaj' },
      { path: '/crm/gunluk-rapor', icon: FileText, label: 'CRM Günlük Rapor' },
      { path: '/crm/inbox', icon: ClipboardList, label: 'CRM Inbox' },
      { path: '/crm/yorumlar', icon: MessageCircle, label: 'CRM Instagram Yorumları' },
    { path: '/crm/widgetler', icon: Puzzle, label: 'CRM Widgetler' },
      { path: '/crm/sablonlar', icon: FileText, label: 'WhatsApp Şablonları' },
      { path: '/crm', icon: ClipboardList, label: 'CRM Pipeline' },
      NAV_OZEL_DERS_TALEPLERI,
      NAV_TEACHER_PROFILE_APPROVALS,
      { path: '/edesis', icon: CloudDownload, label: 'Edesis' },
      { path: '/edesis-analiz', icon: BarChart3, label: 'Edesis sınav analizi' },
      { path: '/coach-whatsapp-settings', icon: MessageCircle, label: 'WhatsApp merkezi' },
      { path: '/subscription', icon: CreditCard, label: 'Abonelik / Paketler' },
      { path: '/topics', icon: BookOpen, label: 'Konu Havuzu' },
      { path: '/system-management', icon: Server, label: 'Sistem Yönetimi' },
      { path: '/veli-onay', icon: FileText, label: 'Veli onayı & e-imza' },
      { path: '/muhasebe', icon: Wallet, label: 'Muhasebe' },
      { path: '/kitap-pazaryeri', icon: ShoppingBag, label: 'Kitap Pazaryeri' },
      { path: '/kitap-magazasi', icon: ShoppingBag, label: 'Kitap Mağazası' },
      { path: '/ai-coach', icon: Brain, label: 'AI KOÇ' },
      { path: '/settings', icon: Settings, label: 'Ayarlar' }
    ];
  }

  // Veli: yalnız veli paneli + kitap mağazası
  if (tags.includes('parent') && !tags.some((t) => ['super_admin', 'admin', 'coach', 'teacher', 'student'].includes(t as string))) {
    return PARENT_NAV_ITEMS;
  }

  // Satıcı paneli (vendor_admin)
  if (tags.includes('vendor_admin') && !tags.some((t) => ['super_admin', 'admin', 'coach', 'teacher'].includes(t as string))) {
    return [
      { path: '/vendor-panel/genel', icon: LayoutDashboard, label: 'Genel Bakış' },
      { path: '/vendor-panel/kitaplarim', icon: BookOpen, label: 'Kitaplarım' },
      { path: '/vendor-panel/tekliflerim', icon: Store, label: 'Tekliflerim' },
      { path: '/vendor-panel/siparislerim', icon: ShoppingBag, label: 'Siparişlerim' },
      { path: '/vendor-panel/hakedislerim', icon: Wallet, label: 'Hakedişlerim' },
    ];
  }


  // CRM temsilcisi (yalnız inbox)
  if (tags.includes('crm_agent') && !tags.some((t) => ['super_admin', 'admin', 'coach', 'teacher', 'student', 'vendor_admin'].includes(t as string))) {
    return [
      { path: '/crm/dashboard', icon: BarChart3, label: 'CRM Dashboard' },
      { path: '/crm/gorevler', icon: ClipboardCheck, label: 'CRM Görevler' },
      { path: '/crm/toplu-mesaj', icon: MessageCircle, label: 'CRM Toplu mesaj' },
      { path: '/crm/gunluk-rapor', icon: FileText, label: 'CRM Günlük Rapor' },
      { path: '/crm/inbox', icon: ClipboardList, label: 'CRM Gelen Kutusu' },
      { path: '/crm/sablonlar', icon: FileText, label: 'WhatsApp Şablonları' },
      { path: '/veli-memnuniyet', icon: PhoneCall, label: 'Veli Memnuniyet ve Takip' },
      // Öğrenciye hediye kitap/deneme göndermek için
      { path: '/kitap-magazasi', icon: ShoppingBag, label: 'Kitap Mağazası' },
      // Temsilci Kullanıcı Yönetimi'nden kullanıcı ekleyebilir (kendi kurumu)
      { path: '/user-management', icon: UserCog, label: 'Kullanıcı Yönetimi' },
    ];
  }

  const isStudentOnlyNav =
    tags.includes('student') &&
    !tags.some((t) => ['super_admin', 'admin', 'coach', 'teacher'].includes(t));
  if (isStudentOnlyNav) {
    /** Akademik Merkez, Ders&Görüşme, panel ve Soru Sor Sidebar.tsx’te ayrı */
    return [
      { path: '/student-analytics', icon: BarChart3, label: 'Analizlerim' },
      { path: '/exam-tracking', icon: ClipboardList, label: 'Deneme analizi' },
      { path: '/deneme-takvimi', icon: CalendarDays, label: 'Deneme Sınav Takvimi' },
      { path: '/edesis-analiz', icon: BarChart3, label: 'Edesis sınav analizi' },
      { path: '/kitap-magazasi', icon: ShoppingBag, label: 'Kitap Mağazası' },
    ];
  }

  const MENU_ADMIN: FlatNavItem[] = [
    { path: '/dashboard', icon: LayoutDashboard, label: 'Ana Panel' },
    NAV_YAZILI_HAZIRLIK,
    NAV_SORU_DEPOSU,
    NAV_YAZILI_HAZIRLIK_TAKIP,
    NAV_VIDEO_SOLUTION_CENTER,
    ...privateLiveNavForRoles(['admin']),
    { path: '/private-lesson-assignments', icon: UserCheck, label: 'Özel ders atamaları' },
    { path: '/class-live-lessons', icon: Calendar, label: 'Canlı Grup Dersi' },
    { path: '/misafir-ogrenciler', icon: Users, label: 'Misafir Öğrenciler' },
    { path: '/ders-saatleri-yeni-donem', icon: CalendarDays, label: 'Ders Programı Planlayıcısı' },
    { path: '/meetings', icon: Video, label: 'Online görüşmeler' },
    { path: '/edu-panel', icon: Presentation, label: EDU_HOMEWORK_ANIMATIONS_LABEL },
      NAV_AD_VIDEOS,
      NAV_TREND_RADAR,
    STAFF_NAV_YARDIM,
    { path: '/students', icon: GraduationCap, label: 'Öğrenciler' },
    { path: '/veli-memnuniyet', icon: PhoneCall, label: 'Veli Memnuniyet ve Takip' },
    NAV_VELI_HESAPLARI,
    NAV_VELI_TALEPLERI,
    { path: '/teachers', icon: GraduationCap, label: 'Öğretmenler' },
    { path: '/coaches', icon: Users, label: 'Koçlar' },
    { path: '/weekly-planner', icon: Calendar, label: 'Haftalık plan' },
    { path: '/academic-center', icon: Sparkles, label: 'Akademik Merkez' },
    { path: '/book-tracking', icon: BookMarked, label: 'Kitap Takibi' },
    { path: '/exam-tracking', icon: ClipboardList, label: 'Sınav Takibi (Denemelerim)' },
    { path: '/deneme-takvimi', icon: CalendarDays, label: 'Deneme Sınav Takvimi' },
    NAV_YAZILI_SONUC_RAPORU,
    { path: '/edesis', icon: CloudDownload, label: 'Edesis' },
    { path: '/edesis-analiz', icon: BarChart3, label: 'Edesis sınav analizi' },
    { path: '/reports', icon: FileCheck, label: 'Raporlar' },
    { path: '/ai-coach', icon: Brain, label: 'AI KOÇ' },
    { path: '/whatsapp', icon: MessageCircle, label: 'Mesaj gönder' },
    { path: '/message-templates', icon: MessageSquareText, label: 'Mesaj şablonları' },
    // Kurum yöneticisi kendi WhatsApp hattını QR ile bağlayabilsin
    { path: '/coach-whatsapp-settings', icon: MessageCircle, label: 'WhatsApp merkezi' },
    { path: '/topics', icon: BookOpen, label: 'Konu Havuzu' },
    { path: '/topic-tracking', icon: CheckSquare, label: 'Konu Takibi' },
    { path: '/written-exam', icon: FileCheck, label: 'Yazılı Takip' },
    { path: '/attendance-report', icon: ClipboardList, label: 'Yoklama raporu' },
    { path: '/class-lesson-topic-progress', icon: MapPin, label: 'Grup dersi konu ilerlemesi' },
    { path: '/coach-stats', icon: BarChart3, label: 'Koç İstatistikleri' },
    { path: '/analytics', icon: BarChart3, label: 'Analiz Paneli' },
    { path: '/soru-havuzu', icon: CircleHelp, label: 'Soru Havuzu' },
    { path: '/webhooks', icon: Webhook, label: 'Webhook Ayarları' },
    { path: '/user-management', icon: UserCog, label: 'Kullanıcı Yönetimi' },
    { path: '/notifications', icon: Bell, label: 'Bildirimler' },
    { path: '/events', icon: CalendarDays, label: 'Etkinlikler' },
    { path: '/crm/dashboard', icon: BarChart3, label: 'CRM Dashboard' },
    { path: '/crm/gorevler', icon: ClipboardCheck, label: 'CRM Görevler' },
    { path: '/crm/toplu-mesaj', icon: MessageCircle, label: 'CRM Toplu mesaj' },
    { path: '/crm/gunluk-rapor', icon: FileText, label: 'CRM Günlük Rapor' },
    { path: '/crm/inbox', icon: ClipboardList, label: 'CRM Inbox' },
    { path: '/crm/yorumlar', icon: MessageCircle, label: 'CRM Instagram Yorumları' },
    { path: '/crm/widgetler', icon: Puzzle, label: 'CRM Widgetler' },
    { path: '/crm/sablonlar', icon: FileText, label: 'WhatsApp Şablonları' },
    { path: '/crm', icon: ClipboardList, label: 'CRM Pipeline' },
    { path: '/kitap-pazaryeri', icon: ShoppingBag, label: 'Kitap Pazaryeri' },
    { path: '/kitap-magazasi', icon: ShoppingBag, label: 'Kitap Mağazası' },
    NAV_OZEL_DERS_TALEPLERI,
    NAV_TEACHER_PROFILE_APPROVALS,
    { path: '/system-management', icon: Server, label: 'Sistem Yönetimi' },
    { path: '/veli-onay', icon: FileText, label: 'Veli onayı & e-imza' },
    { path: '/muhasebe', icon: Wallet, label: 'Muhasebe' },
    { path: '/settings', icon: Settings, label: 'Ayarlar' }
  ];

  const MENU_TEACHER: FlatNavItem[] = [
    { path: '/teacher-panel', icon: LayoutDashboard, label: 'Öğretmen Paneli' },
    NAV_YAZILI_HAZIRLIK,
    NAV_SORU_DEPOSU,
    NAV_VIDEO_SOLUTION_CENTER,
    NAV_TEACHER_VITRINE_PROFILE,
    NAV_TEACHER_AVAILABILITY,
    { path: '/teacher-solution-appointments', icon: Calendar, label: 'Bugünkü Randevular' },
    { path: '/toplantilarim', icon: ClipboardCheck, label: 'Toplantılarım' },
    { path: '/edu-panel', icon: Presentation, label: EDU_HOMEWORK_ANIMATIONS_LABEL },
      NAV_AD_VIDEOS,
      NAV_TREND_RADAR,
    STAFF_NAV_YARDIM,
    { path: '/soru-havuzu', icon: CircleHelp, label: 'Soru Havuzu' },
    { path: '/academic-center', icon: Sparkles, label: 'Akademik Merkez' },
    { path: '/edesis-analiz', icon: BarChart3, label: 'Edesis sınav analizi' },
    { path: '/deneme-takvimi', icon: CalendarDays, label: 'Deneme Sınav Takvimi' },
    ...privateLiveNavForRoles(['teacher']),
    { path: '/class-live-lessons', icon: Calendar, label: 'Canlı Grup Dersi' },
    { path: '/attendance-report', icon: ClipboardList, label: 'Yoklama raporu' },
    { path: '/class-lesson-topic-progress', icon: MapPin, label: 'Grup dersi konu ilerlemesi' },
    { path: '/notifications', icon: Bell, label: 'Bildirimler' },
    { path: '/coach-whatsapp-settings', icon: MessageCircle, label: 'WhatsApp merkezi' },
    { path: '/kitap-magazasi', icon: ShoppingBag, label: 'Kitap Mağazası' },
    { path: '/settings', icon: Settings, label: 'Hesap ayarları' }
  ];

  const MENU_COACH: FlatNavItem[] = [
    { path: '/coach-dashboard', icon: LayoutDashboard, label: 'Koç Paneli' },
    NAV_YAZILI_HAZIRLIK,
    NAV_SORU_DEPOSU,
    NAV_VIDEO_SOLUTION_CENTER,
    { path: '/coach-kilavuz', icon: ScrollText, label: 'Kullanım kılavuzu' },
    { path: '/class-live-lessons', icon: Calendar, label: 'Canlı Grup Dersi' },
    { path: '/edu-panel', icon: Presentation, label: EDU_HOMEWORK_ANIMATIONS_LABEL },
      NAV_AD_VIDEOS,
    STAFF_NAV_YARDIM,
    ...privateLiveNavForRoles(['coach']),
    { path: '/meetings', icon: Video, label: 'Online görüşmeler' },
    { path: '/toplantilarim', icon: ClipboardCheck, label: 'Toplantılarım' },
    { path: '/veli-memnuniyet', icon: PhoneCall, label: 'Veli Memnuniyet ve Takip' },
    { path: '/students', icon: GraduationCap, label: 'Öğrenciler' },
    NAV_VELI_HESAPLARI,
    { path: '/teachers', icon: GraduationCap, label: 'Öğretmenler' },
    { path: '/weekly-planner', icon: Calendar, label: 'Haftalık plan' },
    { path: '/academic-center', icon: Sparkles, label: 'Akademik Merkez' },
    { path: '/book-tracking', icon: BookMarked, label: 'Kitap Takibi' },
    { path: '/exam-tracking', icon: ClipboardList, label: 'Sınav Takibi (Denemelerim)' },
    { path: '/deneme-takvimi', icon: CalendarDays, label: 'Deneme Sınav Takvimi' },
    { path: '/edesis', icon: CloudDownload, label: 'Edesis' },
    { path: '/edesis-analiz', icon: BarChart3, label: 'Edesis sınav analizi' },
    { path: '/topic-tracking', icon: CheckSquare, label: 'Konu Takibi' },
    { path: '/analytics', icon: BarChart3, label: 'Analiz Paneli' },
    { path: '/coach-stats', icon: BarChart3, label: 'Koç İstatistikleri' },
    { path: '/soru-analitik', icon: CircleHelp, label: 'Soru Analitiği' },
    { path: '/soru-havuzu', icon: CircleHelp, label: 'Soru Havuzu' },
    { path: '/notifications', icon: Bell, label: 'Bildirimler' },
    { path: '/ai-coach', icon: Brain, label: 'AI KOÇ' },
    { path: '/coach-whatsapp-settings', icon: MessageCircle, label: 'WhatsApp merkezi' },
    { path: '/written-exam', icon: FileCheck, label: 'Yazılı Takip' },
    { path: '/attendance-report', icon: ClipboardList, label: 'Yoklama raporu' },
    { path: '/class-lesson-topic-progress', icon: MapPin, label: 'Grup dersi konu ilerlemesi' },
    { path: '/kitap-magazasi', icon: ShoppingBag, label: 'Kitap Mağazası' },
    { path: '/veli-onay', icon: FileText, label: 'Veli onayı & e-imza' }
  ];

  const isCoachPanelUser =
    tags.includes('coach') && !tags.includes('admin') && !tags.includes('super_admin');

  const chunks: FlatNavItem[][] = [];
  if (tags.includes('admin')) chunks.push(MENU_ADMIN);
  if (tags.includes('coach')) {
    // Koc (ve koc+ogretmen): vitrin profili her zaman Koc Paneli altinda.
    // Yalnız öğretmen rolü de varsa Trend Radar eklenir; salt koç görmez.
    const coachHead = [MENU_COACH[0], NAV_TEACHER_VITRINE_PROFILE, NAV_TEACHER_AVAILABILITY];
    if (tags.includes('teacher') && !tags.includes('admin')) coachHead.push(NAV_TREND_RADAR);
    chunks.push([...coachHead, ...MENU_COACH.slice(1)]);
  }
  /** Koç paneli varken öğretmen paneli menüsü birleştirilmez */
  if (tags.includes('teacher') && !tags.includes('coach')) chunks.push(MENU_TEACHER);

  if (chunks.length === 0) return [];

  let merged = mergeSideMenus(chunks);
  if (tags.includes('coach')) {
    merged = merged.filter((m) => m.path !== '/teacher-panel');
  }
  // Kullanıcı Yönetimi yetkisi (yönetici olmayan personel): Kurum & Sistem altında tek sayfa
  if (
    ((tags as string[]).includes('user_manager') || (tags as string[]).includes('crm_agent')) &&
    !merged.some((m) => m.path === '/user-management')
  ) {
    merged = [...merged, { path: '/user-management', icon: UserCog, label: 'Kullanıcı Yönetimi' }];
  }
  if (isCoachPanelUser) {
    merged = merged.filter((m) => !SETTINGS_PATHS.has(m.path));
    return merged;
  }
  return withProfileNav(merged);
}

export type NavGroupKind =
  | 'dashboards'
  | 'lessons'
  | 'academic'
  | 'org'
  | 'settings'
  | 'studentPanel'
  | 'studentLessons'
  | 'studentAcademicCenter'
  | 'team'
  | 'whatsapp'
  | 'crm';

export type StructuredNav = {
  /** Ana panel + yazılı hazırlık + video çözüm (tek "Dashboard" grubu) */
  dashboards: FlatNavItem[];
  panels: FlatNavItem[];
  academicCenter: FlatNavItem | null;
  lessons: FlatNavItem[];
  team: FlatNavItem[];
  academic: FlatNavItem[];
  whatsapp: FlatNavItem[];
  crm: FlatNavItem[];
  orgSystem: FlatNavItem[];
  settings: FlatNavItem[];
  rest: FlatNavItem[];
};

/** Gruplar + panel + kalan öğeler (sıra korunur). */
export function structureNavFromFlat(
  flat: FlatNavItem[],
  opts: { staffSettings?: boolean } = {}
): StructuredNav {
  const staffSettings = Boolean(opts.staffSettings);
  const dashboards: FlatNavItem[] = [];
  const panels: FlatNavItem[] = [];
  let academicCenter: FlatNavItem | null = null;
  const lessons: FlatNavItem[] = [];
  const team: FlatNavItem[] = [];
  const academic: FlatNavItem[] = [];
  const whatsapp: FlatNavItem[] = [];
  const crm: FlatNavItem[] = [];
  const orgSystem: FlatNavItem[] = [];
  const settings: FlatNavItem[] = [];
  const rest: FlatNavItem[] = [];

  for (const it of flat) {
    if (it.path === ACADEMIC_CENTER_PATH) {
      academicCenter = {
        ...it,
        label: ACADEMIC_LABELS[ACADEMIC_CENTER_PATH] ?? it.label,
        icon: Sparkles
      };
      continue;
    }
    if (DASHBOARD_PATHS.has(it.path)) {
      dashboards.push(it);
      continue;
    }
    if (staffSettings && STAFF_SETTINGS_PATHS.has(it.path)) {
      settings.push(
        it.path === '/yardim' && !flat.some((x) => x.path === '/coach-kilavuz')
          ? { ...it, label: 'Kullanım kılavuzu' }
          : it
      );
      continue;
    }
    if (PANEL_PATHS.has(it.path)) {
      panels.push({
        ...it,
        // Vitrine linki kendi ikonunu korusun; diger panel kokleri dashboard ikonu
        icon:
          it.path === NAV_TEACHER_VITRINE_PROFILE.path ||
          it.path === NAV_TEACHER_AVAILABILITY.path ||
          it.path === NAV_YAZILI_HAZIRLIK.path ||
          it.path === NAV_YAZILI_HAZIRLIK_TAKIP.path ||
          it.path === NAV_VIDEO_SOLUTION_CENTER.path
            ? it.icon
            : LayoutDashboard,
        label: it.label
      });
      continue;
    }
    if (LESSON_PATHS.has(it.path) || it.path.startsWith('/canli-ozel-ders')) {
      lessons.push({
        ...it,
        label: LESSON_LABELS[it.path] ?? it.label
      });
      continue;
    }
    if (TEAM_PATHS.has(it.path)) {
      team.push(it);
      continue;
    }
    if (WHATSAPP_PATHS.has(it.path)) {
      whatsapp.push(it);
      continue;
    }
    if (CRM_PATHS.has(it.path)) {
      crm.push({ ...it, label: CRM_LABELS[it.path] ?? it.label });
      continue;
    }
    if (ACADEMIC_PATHS.has(it.path)) {
      academic.push({
        ...it,
        label: ACADEMIC_LABELS[it.path] ?? it.label
      });
      continue;
    }
    if (ORG_SYSTEM_PATHS.has(it.path)) {
      orgSystem.push(it);
      continue;
    }
    if (SETTINGS_PATHS.has(it.path)) {
      settings.push(it);
      continue;
    }
    rest.push(it);
  }

  const orgRank = (p: string) => {
    const i = (ORG_SYSTEM_ORDER as readonly string[]).indexOf(p);
    return i === -1 ? 99 : i;
  };
  orgSystem.sort((a, b) => orgRank(a.path) - orgRank(b.path));

  const rankIn = (order: readonly string[]) => (p: string) => {
    const i = order.indexOf(p);
    return i === -1 ? 99 : i;
  };
  const dashRank = rankIn(DASHBOARD_ORDER);
  dashboards.sort((a, b) => dashRank(a.path) - dashRank(b.path));
  const setRank = rankIn(STAFF_SETTINGS_ORDER);
  if (staffSettings) settings.sort((a, b) => setRank(a.path) - setRank(b.path));

  const teamRank = (p: string) => {
    const i = (TEAM_ORDER as readonly string[]).indexOf(p);
    return i === -1 ? 99 : i;
  };
  team.sort((a, b) => teamRank(a.path) - teamRank(b.path));

  const waRank = (p: string) => {
    const i = (WHATSAPP_ORDER as readonly string[]).indexOf(p);
    return i === -1 ? 99 : i;
  };
  whatsapp.sort((a, b) => waRank(a.path) - waRank(b.path));

  const crmRank = (p: string) => {
    const i = (CRM_ORDER as readonly string[]).indexOf(p);
    return i === -1 ? 99 : i;
  };
  crm.sort((a, b) => crmRank(a.path) - crmRank(b.path));

  /** Akademik Takip içinde tutarlı sıra: plan → merkez → takip türleri */
  const academicOrder = [
    '/weekly-planner',
    '/tracking',
    '/book-tracking',
  '/exam-tracking',
    // Yazılı Takip + Yazılı Sonuç Raporu, Deneme Sınav Takvimi'nin hemen altında
    '/deneme-takvimi',
    '/written-exam',
    '/yazili-sonuc-raporu',
  '/analytics',
    '/topic-tracking',
    '/attendance-report',
    '/class-lesson-topic-progress',
    '/ai-coach'
  ] as const;
  const acRank = (p: string) => {
    const i = (academicOrder as readonly string[]).indexOf(p);
    return i === -1 ? 99 : i;
  };
  academic.sort((a, b) => acRank(a.path) - acRank(b.path));

  return { dashboards, panels, academicCenter, lessons, team, academic, whatsapp, crm, orgSystem, settings, rest };
}

/** Sidebar alt öğesi aktif mi? (path içinde ?tab= gibi sorgu destekler) */
export function pathnameAndSearchMatchNavItem(
  pathname: string,
  search: string,
  itemPath: string,
  itemMatchExact = false
): boolean {
  const qIdx = itemPath.indexOf('?');
  if (qIdx >= 0) {
    const base = itemPath.slice(0, qIdx);
    if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
    const want = new URLSearchParams(itemPath.slice(qIdx + 1));
    const cur = new URLSearchParams(search.replace(/^\?/, ''));
    const wantTab = want.get('tab');
    if (wantTab) {
      const curTab = cur.get('tab');
      if (wantTab === 'study') return !curTab || curTab === 'study';
      return curTab === wantTab;
    }
    for (const [k, v] of want.entries()) {
      if (cur.get(k) !== v) return false;
    }
    return true;
  }
  if (itemMatchExact) return pathname === itemPath;
  return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
}

export function pathnameMatchesGroup(
  pathname: string,
  kind: NavGroupKind,
  items: FlatNavItem[],
  search = ''
): boolean {
  if (kind === 'studentAcademicCenter') {
    return (
      pathname === '/academic-center' ||
      pathname.startsWith('/academic-center/') ||
      items.some((it) => pathnameAndSearchMatchNavItem(pathname, search, it.path))
    );
  }
  if (kind === 'studentPanel') {
    return (
      pathname === '/student-dashboard' ||
      pathname.startsWith('/student-dashboard/') ||
      pathname === '/weekly-planner' ||
      pathname.startsWith('/weekly-planner/') ||
      pathname === '/topic-tracking' ||
      pathname.startsWith('/topic-tracking/') ||
      items.some((it) => pathname === it.path || pathname.startsWith(`${it.path}/`))
    );
  }
  return items.some((it) => pathname === it.path || pathname.startsWith(`${it.path}/`));
}

export function getStructuredNavForRoles(tags: UserRole[]): StructuredNav {
  return structureNavFromFlat(getFlatMenuForRoles(tags), {
    staffSettings: usesStaffSettingsGroup(tags)
  });
}

export function pathnameMatchesMobileTab(
  pathname: string,
  tabPath: string,
  matchPaths?: readonly string[]
): boolean {
  if (pathname === tabPath || pathname.startsWith(`${tabPath}/`)) return true;
  if (!matchPaths?.length) return false;
  return matchPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
