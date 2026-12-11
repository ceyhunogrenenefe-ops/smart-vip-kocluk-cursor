import { requireAuth, hasInstitutionAccess } from '../api/_lib/auth.js';
import { enrichStudentActor } from '../api/_lib/enrich-student-actor.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import { getSupabaseAdmin, hasSupabaseServiceRoleKey, supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { getTeacherPanelStudentScope } from '../api/_lib/teacher-class-scope.js';
import { normalizedUserRolesFromDb } from '../api/_lib/user-roles-fetch.js';
import { normalizeUuidOrGenerate, isUuid } from '../api/_lib/uuid.js';
import { USER_LIST_COLUMNS, USER_LIST_OPTIONAL_COLUMNS } from '../api/_lib/list-query-columns.js';
import { selectWithOptionalColumns } from '../api/_lib/supabase-optional-moderator.js';
import { ensureTeacherProfileForUser } from '../api/_lib/teacher-profile.js';
import { elevateUserManagerActor, rowIsAdminAccount, USER_MANAGER_ROLE } from '../api/_lib/user-manager-scope.js';

const USER_ROLES = ['super_admin', 'admin', 'coach', 'teacher', 'student', 'crm_agent'];
const normalizeRoles = (raw, fallbackRole = 'student') => {
  const arr = Array.isArray(raw) ? raw : [];
  const cleaned = arr.map((x) => String(x || '').trim()).filter((x) => USER_ROLES.includes(x));
  if (!cleaned.length) return [fallbackRole];
  return [...new Set(cleaned)];
};

function normalizeAcademicYearLabel(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  const yaz = s.match(/^(\d{4})\s*[-–/]\s*(\d{4})\s+(yaz\s*dönemi|yaz)$/i);
  if (yaz) return `${yaz[1]}-${yaz[2]} Yaz Dönemi`;
  const m = s.match(/^(\d{4})\s*[-–/]\s*(\d{4})$/);
  if (m) return `${m[1]}-${m[2]}`;
  return s;
}

function existingUserRoles(row) {
  return normalizeRoles(row?.roles, String(row?.role || 'student'));
}

function schemaErrorColumn(err) {
  const m = `${err?.message || ''} ${err?.details || ''} ${err?.hint || ''}`;
  let match = m.match(/Could not find the '([^']+)' column/i);
  if (match) return match[1];
  match = m.match(/column\s+[\w.]+\.(\w+)\s+does not exist/i);
  if (match) return match[1];
  match = m.match(/column\s+"?(\w+)"?\s+does not exist/i);
  return match ? match[1] : null;
}

function stripUserOptionalFields(row) {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row };
  for (const col of USER_LIST_OPTIONAL_COLUMNS) delete out[col];
  return out;
}

async function queryUsersList(applyQuery) {
  return selectWithOptionalColumns(
    'users',
    USER_LIST_COLUMNS,
    USER_LIST_OPTIONAL_COLUMNS,
    applyQuery
  );
}

async function insertUserRow(payload) {
  let current = { ...payload };
  for (let attempt = 0; attempt < USER_LIST_OPTIONAL_COLUMNS.length + 1; attempt++) {
    const result = await supabaseAdmin.from('users').insert(current).select().single();
    if (!result.error) return result;
    const missing = schemaErrorColumn(result.error);
    if (missing && missing in current) {
      const next = { ...current };
      delete next[missing];
      current = next;
      continue;
    }
    return result;
  }
  return supabaseAdmin.from('users').insert(stripUserOptionalFields(payload)).select().single();
}

async function updateUserRow(id, patch) {
  let current = { ...patch };
  for (let attempt = 0; attempt < USER_LIST_OPTIONAL_COLUMNS.length + 1; attempt++) {
    const result = await supabaseAdmin.from('users').update(current).eq('id', id).select().single();
    if (!result.error) return result;
    const missing = schemaErrorColumn(result.error);
    if (missing && missing in current) {
      const next = { ...current };
      delete next[missing];
      current = next;
      continue;
    }
    return result;
  }
  return supabaseAdmin
    .from('users')
    .update(stripUserOptionalFields(patch))
    .eq('id', id)
    .select()
    .single();
}

async function coachAssignedStudentEmails(coachId) {
  if (!coachId) return [];
  const { data, error } = await supabaseAdmin.from('students').select('email').eq('coach_id', coachId);
  if (error) throw error;
  return (data || [])
    .map((r) => String(r.email || '').toLowerCase().trim())
    .filter(Boolean);
}

async function teacherScopeStudentEmails(teacherSub) {
  const { ids } = await getTeacherPanelStudentScope(teacherSub, null);
  if (!ids.length) return new Set();
  const { data, error } = await supabaseAdmin.from('students').select('email').in('id', ids);
  if (error) throw error;
  return new Set((data || []).map((r) => String(r.email || '').toLowerCase().trim()).filter(Boolean));
}

function targetIsSuperAdmin(row) {
  return existingUserRoles(row).includes('super_admin');
}

async function actorCanSeeUserRow(actor, row) {
  if (!row) return false;
  if (actor.role === 'super_admin') return true;
  const rowEmail = String(row.email || '').toLowerCase().trim();

  if (actor.role === 'admin')
    return hasInstitutionAccess(actor, row.institution_id) && !targetIsSuperAdmin(row);

  if (actor.role === 'teacher') {
    if (row.role !== 'student' || !hasInstitutionAccess(actor, row.institution_id)) return false;
    const tel = await teacherScopeStudentEmails(actor.sub);
    return tel.has(rowEmail);
  }

  if (actor.role === 'coach' && row?.role === 'student' && actor.coach_id && row.institution_id) {
    const okInst = actor.institution_id && row.institution_id === actor.institution_id;
    if (!okInst) return false;
    const assignedEmails = await coachAssignedStudentEmails(actor.coach_id);
    if (assignedEmails.includes(rowEmail)) return true;
    const dbRoles = await normalizedUserRolesFromDb(actor.sub);
    if (dbRoles.includes('teacher')) {
      const tel = await teacherScopeStudentEmails(actor.sub);
      return tel.has(rowEmail);
    }
    return false;
  }
  return false;
}

const actorMayAssignRole = (actor, newRole) => {
  if (!USER_ROLES.includes(newRole)) return false;
  if (newRole === 'super_admin') return false;
  if (actor.role === 'super_admin') return ['admin', 'coach', 'teacher', 'student', 'crm_agent'].includes(newRole);
  if (actor.role === 'admin') return ['coach', 'teacher', 'student', 'crm_agent'].includes(newRole);
  if (actor.role === 'teacher') return newRole === 'student';
  if (actor.role === 'coach') return newRole === 'student';
  return false;
};

function actorPrivilegeForRoleAssignment(actor, roleTags = []) {
  const tags = Array.isArray(roleTags) ? roleTags : [];
  if (actor.role === 'super_admin' || tags.includes('super_admin')) return 'super_admin';
  if (actor.role === 'admin' || tags.includes('admin')) return 'admin';
  if (actor.role === 'teacher' || tags.includes('teacher')) return 'teacher';
  if (actor.role === 'coach' || tags.includes('coach')) return 'coach';
  return actor.role;
}

function actorMayAssignRoleWithTags(actor, newRole, roleTags = []) {
  return actorMayAssignRole({ ...actor, role: actorPrivilegeForRoleAssignment(actor, roleTags) }, newRole);
}

function actorMayAssignRoleChangeWithTags(actor, newRole, priorRoles = [], roleTags = []) {
  const role = String(newRole || '').trim();
  if (!USER_ROLES.includes(role)) return false;
  if (priorRoles.includes(role)) return true;
  return actorMayAssignRoleWithTags(actor, role, roleTags);
}

const createdByForInsert = (actor) => {
  if (!actor?.sub || actor.sub === 'anonymous') return null;
  return actor.sub;
};

/** Kullanıcı yönetiminden eklenen kayıtların Supabase Dashboard → Authentication’da görünmesi için auth.users */
async function provisionSupabaseAuthUser({ id, email, passwordPlain, name, role }) {
  if (!hasSupabaseServiceRoleKey()) {
    console.warn(
      '[users POST] SUPABASE_SERVICE_ROLE_KEY tanımlı değil; auth.users oluşturulamıyor. Vercel ortamına service_role ekleyin.'
    );
    return;
  }
  const pwd = String(passwordPlain || '').trim();
  if (pwd.length < 6) return;
  const em = String(email || '')
    .toLowerCase()
    .trim();
  if (!em || !id) return;
  try {
    const sb = getSupabaseAdmin();
    const { data: existing, error: getErr } = await sb.auth.admin.getUserById(String(id));
    if (!getErr && existing?.user?.id) return;

    const { error: cErr } = await sb.auth.admin.createUser({
      id: String(id),
      email: em,
      password: pwd,
      email_confirm: true,
      user_metadata: { name: name || '', app_role: role || '' }
    });
    if (cErr) {
      console.warn('[users POST] auth.admin.createUser:', cErr.message || String(cErr));
    }
  } catch (e) {
    console.warn('[users POST] auth provision:', e instanceof Error ? e.message : e);
  }
}

/** Boş string FK hatasına yol açmasın */
function normalizeInstitutionId(raw) {
  if (raw == null || raw === '') return null;
  const s = String(raw).trim();
  return s.length ? s : null;
}

/** created_by yalnızca gerçekten users tablosunda varsa (aksi FK 23503) */
async function resolveCreatedByFk(actor) {
  const raw = createdByForInsert(actor);
  if (!raw) return null;
  const { data, error } = await supabaseAdmin.from('users').select('id').eq('id', raw).maybeSingle();
  if (error || !data?.id) return null;
  return data.id;
}

/** Başka ekranlardan verilen, kullanıcı formunda gösterilmeyen yetkiler */
const PRESERVED_EXTERNAL_ROLES = ['crm_agent', 'vendor_admin', USER_MANAGER_ROLE];

export default async function handler(req, res) {
  try {
    let actor = await enrichStudentActor(requireAuth(req));
    let actorRoleTags = await normalizedUserRolesFromDb(actor.sub);
    actor = { ...actor, role: actorPrivilegeForRoleAssignment(actor, actorRoleTags) };
    // Kullanıcı Yönetimi yetkisi: bu sayfadan gelen isteklerde kurum yöneticisi gibi davran
    actor = await elevateUserManagerActor(req, actor);
    if (actor.user_manager_elevated) actorRoleTags = ['admin'];

    if (req.method === 'GET') {
      if (!(actor.role === 'super_admin' || actor.role === 'admin' || actor.role === 'teacher' || actor.role === 'coach')) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const email = req.query.email ? String(req.query.email).toLowerCase().trim() : null;

      // Koç (+ öğretmen etiketi olsa bile): kendi öğrencileri + kurumdaki tüm öğretmenler
      // Not: actorPrivilege teacher'ı coach'tan önce seçer; bu yüzden actorRoleTags ile bakılır.
      if (actor.role === 'coach' || actorRoleTags.includes('coach')) {
        if (!actor.institution_id) return res.status(200).json({ data: [] });
        const assignedEmails = actor.coach_id ? await coachAssignedStudentEmails(actor.coach_id) : [];
        const emailSet = new Set(assignedEmails);
        if (actorRoleTags.includes('teacher') || actor.role === 'teacher') {
          const tel = await teacherScopeStudentEmails(actor.sub);
          tel.forEach((e) => emailSet.add(e));
        }

        const scopeEmails = email
          ? emailSet.has(email)
            ? [email]
            : []
          : [...emailSet];

        let filtered = [];
        if (scopeEmails.length) {
          const { data: coachUsers, error: coachErr } = await queryUsersList((q) =>
            q
              .eq('institution_id', actor.institution_id)
              .eq('role', 'student')
              .in('email', scopeEmails.slice(0, 500))
              .order('created_at', { ascending: false })
          );
          if (coachErr) throw coachErr;
          filtered = coachUsers || [];
        }

        // Öğretmenleri doğrudan çek (tüm kurum kullanıcılarını çekip filtrelemek
        // PostgREST satır limiti yüzünden öğretmenleri düşürebilir)
        const teacherById = new Map();
        const { data: byPrimaryRole, error: tErr1 } = await queryUsersList((q) => {
          let query = q
            .eq('institution_id', actor.institution_id)
            .eq('role', 'teacher')
            .order('created_at', { ascending: false });
          if (email) query = query.eq('email', email);
          return query;
        });
        if (tErr1) throw tErr1;
        for (const u of byPrimaryRole || []) teacherById.set(u.id, u);

        // roles jsonb — JS array `.contains(['teacher'])` Postgres text[] sözdizimi
        // üretir ve jsonb'de hata verir; JSON string kullan.
        const { data: byRolesArr, error: tErr2 } = await queryUsersList((q) => {
          let query = q
            .eq('institution_id', actor.institution_id)
            .contains('roles', '["teacher"]')
            .order('created_at', { ascending: false });
          if (email) query = query.eq('email', email);
          return query;
        });
        if (!tErr2) {
          for (const u of byRolesArr || []) teacherById.set(u.id, u);
        } else {
          // Fallback: kurumdaki koçları çek, roles içinde teacher olanları ekle
          const { data: coachRows } = await queryUsersList((q) => {
            let query = q
              .eq('institution_id', actor.institution_id)
              .eq('role', 'coach')
              .order('created_at', { ascending: false });
            if (email) query = query.eq('email', email);
            return query;
          });
          for (const u of coachRows || []) {
            const roleList = Array.isArray(u.roles)
              ? u.roles.map((x) => String(x || '').toLowerCase())
              : [];
            if (roleList.includes('teacher')) teacherById.set(u.id, u);
          }
        }

        // Koç+öğretmen: kendi kaydı listede olsun (Canlı Grup Dersi vb.)
        if (
          (actorRoleTags.includes('teacher') || actor.role === 'teacher') &&
          (!email || String(actor.email || '').toLowerCase() === email)
        ) {
          if (!teacherById.has(actor.sub)) {
            const { data: selfRow } = await queryUsersList((q) => q.eq('id', actor.sub).limit(1));
            if (selfRow?.[0]) teacherById.set(selfRow[0].id, selfRow[0]);
          }
        }

        const byId = new Map();
        for (const u of filtered) byId.set(u.id, u);
        for (const u of teacherById.values()) byId.set(u.id, u);
        return res.status(200).json({ data: [...byId.values()] });
      }

      if (actor.role === 'teacher') {
        if (!actor.institution_id) return res.status(200).json({ data: [] });
        const tel = await teacherScopeStudentEmails(actor.sub);
        if (email && !tel.has(email) && String(actor.email || '').toLowerCase() !== email) {
          return res.status(200).json({ data: [] });
        }
        const scopeEmails = email ? [email] : [...tel];
        const out = [];
        // Öğretmen kendi kaydını da görsün (ders atama listesi vb.)
        const { data: selfRow } = await queryUsersList((q) => q.eq('id', actor.sub).limit(1));
        if (selfRow?.[0]) out.push(selfRow[0]);
        if (scopeEmails.length) {
          const { data, error } = await queryUsersList((q) =>
            q
              .eq('institution_id', actor.institution_id)
              .eq('role', 'student')
              .in('email', scopeEmails.slice(0, 500))
              .order('created_at', { ascending: false })
          );
          if (error) throw error;
          for (const u of data || []) {
            if (!out.some((x) => x.id === u.id)) out.push(u);
          }
        }
        return res.status(200).json({ data: out });
      }

      if (actor.role === 'admin' && !actor.institution_id) return res.status(200).json({ data: [] });

      const { data, error } = await queryUsersList((q) => {
        // Veli hesapları "Veli Hesapları" ekranında yönetilir; kullanıcı listesini doldurmasın.
        let query = q.order('created_at', { ascending: false }).neq('role', 'parent');
        if (actor.role === 'admin') {
          query = query.eq('institution_id', actor.institution_id);
        } else if (actor.role === 'super_admin') {
          // Süper admin: seçili kurum filtresi (öğretmen/koç listesi karışmasın)
          const instFilter = String(req.query?.institution_id || '').trim();
          if (instFilter && isUuid(instFilter)) {
            query = query.eq('institution_id', instFilter);
          }
        }
        if (email) query = query.eq('email', email);
        return query;
      });
      if (error) throw error;
      return res.status(200).json({ data: data || [] });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      if (
        !(actor.role === 'super_admin' ||
          actor.role === 'admin' ||
          actor.role === 'teacher' ||
          actor.role === 'coach')
      ) {
        return res.status(403).json({ error: 'forbidden' });
      }

      const requestedRoles = normalizeRoles(body.roles, String(body.role || 'student'));
      for (const r of requestedRoles) {
        if (!actorMayAssignRoleWithTags(actor, r, actorRoleTags)) {
          return res.status(403).json({ error: 'role_forbidden' });
        }
      }
      const newRole = requestedRoles[0];

      let institutionId = normalizeInstitutionId(
        actor.role === 'teacher' || actor.role === 'coach'
          ? actor.institution_id
          : body.institution_id || actor.institution_id || null
      );

      if (
        actor.role !== 'teacher' &&
        actor.role !== 'coach' &&
        actor.role !== 'super_admin' &&
        !hasInstitutionAccess(actor, institutionId)
      ) {
        return res.status(403).json({ error: 'institution_forbidden' });
      }

      if (institutionId) {
        const { data: instRow, error: instErr } = await supabaseAdmin
          .from('institutions')
          .select('id')
          .eq('id', institutionId)
          .maybeSingle();
        if (instErr) throw instErr;
        if (!instRow?.id) {
          return res.status(400).json({
            error:
              'Seçilen kurum veritabanında yok. Kurumlar sayfasından geçerli bir kurum seçin veya süper admin olarak kurumu önce oluşturun; kurumsuz kullanıcı için kurum alanını boş bırakın.',
            code: 'invalid_institution_id'
          });
        }
      }
      if (actor.role === 'teacher' && !actor.institution_id) {
        return res.status(403).json({ error: 'institution_missing' });
      }
      if (actor.role === 'coach') {
        if (!actor.institution_id || !actor.coach_id) {
          return res.status(403).json({ error: 'coach_profile_missing' });
        }
        if (newRole !== 'student') return res.status(403).json({ error: 'role_forbidden' });
        const pwd = String(body.password_hash || body.password || '').trim();
        if (pwd.length < 6) {
          return res.status(400).json({ error: 'password_required_min_6' });
        }
        const pendingEmail = String(body.email || '')
          .toLowerCase()
          .trim();
        if (!pendingEmail) return res.status(400).json({ error: 'email required' });
        const { data: assignedRow } = await supabaseAdmin
          .from('students')
          .select('id')
          .eq('coach_id', actor.coach_id)
          .eq('email', pendingEmail)
          .maybeSingle();
        if (!assignedRow) {
          return res.status(400).json({ error: 'student_must_exist_for_coach' });
        }
      }

      const {
        bootstrap_max_students,
        bootstrap_max_coaches,
        bootstrap_package_label,
        ...rest
      } = body;

      const passwordPlain = String(rest.password_hash ?? rest.password ?? '').trim();
      if (passwordPlain.length < 6) {
        return res.status(400).json({ error: 'password_required_min_6' });
      }

      const createdByFk = await resolveCreatedByFk(actor);

      const payload = {
        id: normalizeUuidOrGenerate(rest.id),
        email: String(rest.email || '')
          .toLowerCase()
          .trim(),
        name: rest.name,
        phone: rest.phone ?? null,
        role: newRole,
        roles: requestedRoles,
        password_hash: passwordPlain,
        institution_id: institutionId,
        is_active: rest.is_active !== false,
        package: rest.package || 'trial',
        start_date: rest.start_date || new Date().toISOString(),
        end_date: rest.end_date || null,
        academic_year_label: normalizeAcademicYearLabel(rest.academic_year_label),
        created_by: createdByFk,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };

      const { data, error } = await insertUserRow(payload);
      if (error) throw error;

      await provisionSupabaseAuthUser({
        id: data.id,
        email: data.email,
        passwordPlain,
        name: data.name,
        role: data.role
      });

      if (data.role === 'admin' && actor.role === 'super_admin') {
        const ms = Number(bootstrap_max_students);
        const mc = Number(bootstrap_max_coaches);
        await supabaseAdmin.from('admin_limits').upsert(
          {
            admin_id: data.id,
            max_students: ms > 0 ? ms : 50,
            max_coaches: mc > 0 ? mc : 10,
            package_label: bootstrap_package_label || 'professional',
            updated_at: new Date().toISOString()
          },
          { onConflict: 'admin_id' }
        );
      }

      const createdRoles = normalizeRoles(data.roles, data.role);
      if (createdRoles.includes('teacher') || data.role === 'teacher') {
        try {
          await ensureTeacherProfileForUser(data, { actorId: actor.sub });
        } catch (profileErr) {
          console.error('[users] ensureTeacherProfileForUser', errorMessage(profileErr));
        }
      }

      return res.status(200).json({ data });
    }

    if (req.method === 'PATCH') {
      if (!(actor.role === 'super_admin' || actor.role === 'admin' || actor.role === 'teacher' || actor.role === 'coach')) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const id = String(req.query.id || '');
      if (!id) return res.status(400).json({ error: 'id required' });

      const { data: existing } = await supabaseAdmin.from('users').select('*').eq('id', id).maybeSingle();
      if (!existing || !(await actorCanSeeUserRow(actor, existing))) {
        return res.status(403).json({ error: 'forbidden' });
      }

      if (actor.user_manager_elevated && rowIsAdminAccount(existing) && existing.id !== actor.sub) {
        return res.status(403).json({ error: 'forbidden', hint: 'Yönetici hesapları yalnızca yönetici tarafından düzenlenebilir.' });
      }
      const raw = req.body || {};
      if (targetIsSuperAdmin(existing) && actor.role !== 'super_admin') {
        return res.status(403).json({ error: 'forbidden' });
      }

      const priorRoles = existingUserRoles(existing);
      if (
        raw.role !== undefined &&
        String(raw.role) !== String(existing.role) &&
        !actorMayAssignRoleChangeWithTags(actor, String(raw.role), priorRoles, actorRoleTags)
      ) {
        return res.status(403).json({ error: 'role_forbidden' });
      }
      if (raw.roles !== undefined) {
        const normalized = normalizeRoles(raw.roles, String(existing.role || 'student'));
        if (!normalized.every((r) => actorMayAssignRoleChangeWithTags(actor, r, priorRoles, actorRoleTags))) {
          return res.status(403).json({ error: 'role_forbidden' });
        }
      }

      const teacherAllowed = ['name', 'phone', 'email', 'password_hash', 'is_active', 'package', 'start_date', 'end_date', 'academic_year_label'];
      const coachStudentAllowed = ['name', 'phone', 'email', 'password_hash', 'is_active', 'package', 'start_date', 'end_date', 'academic_year_label'];
      const adminPlus = [...teacherAllowed, 'role', 'roles', 'institution_id'];
      const keys =
        actor.role === 'teacher'
          ? teacherAllowed
          : actor.role === 'coach'
            ? coachStudentAllowed
            : adminPlus;
      const body = {};
      for (const k of keys) {
        if (Object.prototype.hasOwnProperty.call(raw, k)) body[k] = raw[k];
      }
      if (Object.prototype.hasOwnProperty.call(body, 'academic_year_label')) {
        body.academic_year_label = normalizeAcademicYearLabel(body.academic_year_label);
      }
      if (Object.prototype.hasOwnProperty.call(raw, 'roles')) {
        body.roles = normalizeRoles(raw.roles, String(raw.role || existing.role || 'student'));
        body.role = body.roles[0];
        // Kullanıcı Yönetimi formunda CRM temsilcisi / satıcı kutucuğu yok: kaydetme bu yetkileri silmesin
        // (kendi ekranlarından — CRM Temsilciler, Kitap Pazaryeri — yönetilir)
        const priorRaw = Array.isArray(existing.roles)
          ? existing.roles.map((r) => String(r || '').trim().toLowerCase())
          : [];
        for (const kept of PRESERVED_EXTERNAL_ROLES) {
          if ((priorRoles.includes(kept) || priorRaw.includes(kept)) && !body.roles.includes(kept)) {
            body.roles.push(kept);
          }
        }
      }

      // Form yalnız `role` gönderdiğinde (ör. öğrenci düzenleme) `roles` eski kalıyordu:
      // role=student ama roles=["coach"] → kullanıcı koç görünmeye devam ediyordu.
      if (!Object.prototype.hasOwnProperty.call(raw, 'roles') && body.role !== undefined) {
        const nextRole = String(body.role || '').trim();
        if (nextRole === 'student') {
          body.roles = ['student'];
        } else if (nextRole && !priorRoles.includes(nextRole)) {
          body.roles = [...new Set([nextRole, ...priorRoles.filter((r) => r !== 'student')])];
        }
      }

      if (actor.role === 'admin' && body.institution_id !== undefined) {
        if (!hasInstitutionAccess(actor, body.institution_id)) {
          return res.status(403).json({ error: 'institution_forbidden' });
        }
      }

      const { data, error } = await updateUserRow(id, { ...body, updated_at: new Date().toISOString() });
      if (error) throw error;

      const nextRoles = normalizeRoles(data.roles, data.role);
      const prevHadTeacher = priorRoles.includes('teacher');
      const nowTeacher = nextRoles.includes('teacher') || data.role === 'teacher';
      if (nowTeacher && !prevHadTeacher) {
        try {
          await ensureTeacherProfileForUser(data, { actorId: actor.sub });
        } catch (profileErr) {
          console.error('[users] ensureTeacherProfileForUser patch', errorMessage(profileErr));
        }
      }

      return res.status(200).json({ data });
    }

    if (req.method === 'DELETE') {
      if (!(actor.role === 'super_admin' || actor.role === 'admin' || actor.role === 'teacher')) {
        return res.status(403).json({ error: 'forbidden' });
      }

      const id = String(req.query.id || '');
      if (!id) return res.status(400).json({ error: 'id required' });

      const { data: existing } = await supabaseAdmin.from('users').select('*').eq('id', id).maybeSingle();
      if (!existing || !(await actorCanSeeUserRow(actor, existing))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      if (actor.role === 'teacher' && String(existing.role || '') !== 'student') {
        return res.status(403).json({ error: 'forbidden' });
      }
      if (actor.user_manager_elevated && (rowIsAdminAccount(existing) || existing.id === actor.sub)) {
        return res.status(403).json({ error: 'forbidden', hint: 'Yönetici hesapları ve kendi hesabınız silinemez.' });
      }

      const { error } = await supabaseAdmin.from('users').delete().eq('id', id);
      if (error) throw error;
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    const msg = errorMessage(e);
    const pgCode =
      e && typeof e === 'object' && 'code' in e && typeof /** @type {{ code?: string }} */ (e).code === 'string'
        ? /** @type {{ code?: string }} */ (e).code
        : '';

    if (
      msg === 'Missing token' ||
      msg === 'Invalid token' ||
      msg === 'Invalid signature' ||
      msg === 'Token expired'
    ) {
      return res.status(401).json({ error: msg });
    }

    if (pgCode === '23505') {
      return res.status(400).json({
        error: 'Bu e-posta adresi zaten kayıtlı.',
        code: 'duplicate_email'
      });
    }
    if (pgCode === '23503') {
      return res.status(400).json({
        error:
          'Kayıt reddedildi: kurum veya ilişkili kullanıcı referansı geçersiz. Kurum seçiminizi kontrol edin veya destek ile iletişime geçin.',
        code: 'foreign_key_violation',
        details: msg
      });
    }
    if (pgCode === '23514') {
      return res.status(400).json({
        error:
          'Rol veya alan kısıtı: veritabanında `teacher` rolü veya başka bir CHECK henüz güncellenmemiş olabilir. Supabase SQL ile users.role izinlerini güncelleyin.',
        code: 'check_violation',
        details: msg
      });
    }

    console.error('[users]', msg, e);
    return res.status(500).json({ error: msg });
  }
}

