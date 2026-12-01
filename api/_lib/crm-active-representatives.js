/**
 * CRM Temsilciler ekranı (crm-admin list_agents) ile aynı “etkin” kuralı.
 *
 * Bir kişi listelenir ancak:
 * - users.is_active !== false (hesap kapalı değil) VE
 * - kurum eşleşir (boş kurum, list_agents’taki gibi her kuruma uyar) VE
 * - CRM’de açıktır: crm_user_assignments.is_active !== false
 *   VEYA users.role / users.roles içinde crm_agent.
 *
 * Koç, öğretmen, yönetici ve süper yönetici bu iki işaretten biri yoksa
 * temsilci değildir. Pasif atama (is_active === false) ve rolü alınmış eski
 * temsilci de listelenmez. Round-robin havuzu (in_round_robin) ayrı bir
 * dağıtım ayarıdır; buradaki etkinlik değildir.
 */

export function softInstitutionMatch(rowInst, filterInst) {
  if (!filterInst) return true;
  const a = String(rowInst || '').trim();
  if (!a) return true;
  return a === String(filterInst);
}

export function userHasRole(user, role) {
  const want = String(role || '').toLowerCase();
  if (!want) return false;
  if (String(user?.role || '').toLowerCase() === want) return true;
  const roles = user?.roles;
  if (Array.isArray(roles)) return roles.some((r) => String(r || '').toLowerCase() === want);
  return false;
}

function roleKind(user) {
  const tags = [];
  const primary = String(user?.role || '').toLowerCase();
  if (primary) tags.push(primary);
  if (Array.isArray(user?.roles)) {
    for (const r of user.roles) {
      const t = String(r || '').toLowerCase();
      if (t) tags.push(t);
    }
  }
  if (tags.includes('crm_agent')) return 'crm_agent';
  if (tags.includes('admin') || tags.includes('super_admin')) return 'admin';
  return 'coach';
}

/**
 * @param {{ users?: object[], assignments?: object[], institutionId?: string|null }} input
 * @returns {{ id: string, name: string, email: string|null, kind: string }[]}
 */
export function selectActiveCrmRepresentatives({ users, assignments, institutionId } = {}) {
  const byId = new Map();
  for (const u of users || []) {
    if (u?.id) byId.set(String(u.id), u);
  }

  const activeAssignIds = new Set();
  for (const a of assignments || []) {
    if (!a?.user_id) continue;
    if (a.is_active === false) continue;
    if (!softInstitutionMatch(a.institution_id, institutionId)) continue;
    activeAssignIds.add(String(a.user_id));
  }

  const out = [];
  for (const [id, u] of byId) {
    if (u.is_active === false) continue;
    const roleHit = userHasRole(u, 'crm_agent') && softInstitutionMatch(u.institution_id, institutionId);
    const assignHit = activeAssignIds.has(id);
    if (!roleHit && !assignHit) continue;
    out.push({
      id,
      name: u.name || u.email || 'Temsilci',
      email: u.email || null,
      kind: roleKind(u)
    });
  }

  out.sort((a, b) => String(a.name).localeCompare(String(b.name), 'tr') || a.id.localeCompare(b.id));
  return out;
}
