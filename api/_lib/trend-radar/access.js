/** Trend Radar yetkisi. Koç, öğrenci ve CRM temsilcisi girmez. */

const ORDER = ['super_admin', 'admin', 'teacher'];

export function trendRadarAccess(roleSet) {
  const roles = roleSet instanceof Set ? roleSet : new Set(roleSet || []);
  const role = ORDER.find((code) => roles.has(code)) || null;
  if (!role) {
    return { ok: false, role: null, canManageAccounts: false, canReview: false };
  }
  const canManageAccounts = role === 'super_admin' || role === 'admin';
  return { ok: true, role, canManageAccounts, canReview: canManageAccounts };
}
