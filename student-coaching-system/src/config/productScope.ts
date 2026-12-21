/**
 * Kurum ürün kapsamı.
 * - full: ders / koçluk / akademik takip + CRM (mevcut davranış, varsayılan)
 * - crm:  "Sadece CRM" paketi; ders ve koçluk ekranları menüden çıkar ve adresle de açılmaz
 *
 * Kaynak: `institution_features.crm_only` (süper admin, CRM ekranındaki şeritten açar).
 * Okunamazsa 'full' sayılır; böylece mevcut kurumlar hiçbir koşulda kısıtlanmaz.
 */
export type ProductScope = 'full' | 'crm';

/** Yalnız-CRM kurumunda girişten sonra açılan sayfa */
export const CRM_ONLY_HOME_PATH = '/crm/dashboard';

/**
 * Yalnız-CRM kurumunda açık olan sayfalar (kendisi ve alt yolları).
 * `/crm` bütün CRM sayfalarını kapsar (pipeline, inbox, görevler, şablonlar...).
 */
const CRM_ONLY_ALLOWED_PREFIXES = [
  '/crm',
  '/user-management',
  '/coach-whatsapp-settings',
  '/settings',
  '/my-profile',
  '/yardim',
  '/notifications',
  '/subscription'
] as const;

export function isPathAllowedForProductScope(pathname: string, scope: ProductScope): boolean {
  if (scope !== 'crm') return true;
  const p = String(pathname || '').split('?')[0] || '/';
  return CRM_ONLY_ALLOWED_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}

/**
 * Kapsamı kullanıcıya uygula. Süper admin bütün kurumları yönettiği için hiçbir zaman kısıtlanmaz.
 */
export function effectiveProductScope(crmOnly: unknown, roleTags: readonly string[]): ProductScope {
  if (roleTags.includes('super_admin')) return 'full';
  return crmOnly === true ? 'crm' : 'full';
}
