import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { signAuthToken } from '../api/_lib/auth.js';
import { resolveStudentRowForUser } from '../api/_lib/resolve-student-id.js';
import { withDbTimeout } from '../api/_lib/db-timeout.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import { looksLikePhoneLogin, parentPhoneKey } from '../api/_lib/parent-portal-core.js';
import {
  loadParentUserByPhoneKey,
  loadChildrenForPhoneKey,
  loadParentAccountRow
} from '../api/_lib/parent-portal-store.js';

/**
 * AuthContext.tsx içindeki DEMO_USERS ile aynı kimlik bilgileri — UI demo girişi sonrası JWT üretmek için.
 */
// Güvenlik: kodda sabit şifreli demo hesaplar kaldırıldı (depo herkese açık; süper admin dahil
// herkes bu şifrelerle girebiliyordu). Demo hesapları yalnız `ENABLE_DEMO_LOGIN=1` olan, Vercel
// dışı yerel ortamda çalışır. Gerçek hesaplar her zaman veritabanındaki şifreyle doğrulanır.
const DEMO_ACCOUNTS =
  process.env.ENABLE_DEMO_LOGIN === '1' && !process.env.VERCEL
    ? [
        { email: 'admin@smartkocluk.com', password: 'Admin123!', role: 'super_admin', name: 'Süper Admin' },
        { email: 'admin@smartvip.com', password: 'admin123', role: 'admin', name: 'Admin' },
        { email: 'ogretmen@smartvip.com', password: 'ogretmen123', role: 'coach', name: 'Öğretmen Koç' },
        { email: 'ogrenci@smartvip.com', password: 'ogrenci123', role: 'student', name: 'Öğrenci' }
      ]
    : [];

const USER_LOGIN_COLUMNS =
  'id, name, email, phone, role, roles, password_hash, institution_id, package, start_date, end_date, is_active, created_at, last_login_at';

function normalizeLoginRoles(primaryRole, rolesArr) {
  const set = new Set();
  if (primaryRole) set.add(String(primaryRole).trim().toLowerCase());
  if (Array.isArray(rolesArr)) {
    for (const r of rolesArr) {
      const n = String(r || '')
        .trim()
        .toLowerCase();
      if (n) set.add(n);
    }
  }
  return [...set];
}

/**
 * CRM Temsilciler ekranındaki aktif atama = temsilci yetkisi.
 * users.roles içinden crm_agent silinmiş olsa da temsilci CRM'e girebilsin.
 */
async function withActiveCrmAssignmentRole(user) {
  const roles = normalizeLoginRoles(user.role, user.roles);
  if (roles.includes('crm_agent')) return roles;
  try {
    const { data } = await withDbTimeout(
      supabaseAdmin
        .from('crm_user_assignments')
        .select('id')
        .eq('user_id', user.id)
        .eq('is_active', true)
        .limit(1),
      4000,
      'crm_assignment_lookup'
    );
    if (data?.length) roles.push('crm_agent');
  } catch {
    /* tablo yoksa girişi engelleme */
  }
  return roles;
}

async function lookupUserByEmail(normalizedEmail) {
  const { data, error } = await withDbTimeout(
    supabaseAdmin.from('users').select(USER_LOGIN_COLUMNS).eq('email', normalizedEmail).maybeSingle(),
    12000,
    'users_lookup'
  );
  if (error) throw error;
  return data;
}

async function resolveCoachIdByEmail(normalizedEmail, altEmail) {
  try {
    let { data: co } = await withDbTimeout(
      supabaseAdmin.from('coaches').select('id').eq('email', normalizedEmail).maybeSingle(),
      5000,
      'coach_lookup'
    );
    if (!co?.id && altEmail && altEmail !== normalizedEmail) {
      ({ data: co } = await withDbTimeout(
        supabaseAdmin.from('coaches').select('id').eq('email', altEmail).maybeSingle(),
        4000,
        'coach_lookup_alt'
      ));
    }
    return co?.id ?? null;
  } catch (e) {
    console.warn('[auth-login] coach lookup skipped:', e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * Koç kaydı e-postası kullanıcı e-postasından farklı olabilir (ör. koç kartına eski/kısa e-posta
 * yazılmış). E-postayla bulunamazsa kullanıcı kimliğiyle aynı id'li koç kaydına düşülür;
 * aksi halde token'da coach_id boş kalır ve koç kendi öğrencilerine 403 alır.
 */
async function resolveCoachIdForUser(userId, normalizedEmail, altEmail) {
  const byEmail = await resolveCoachIdByEmail(normalizedEmail, altEmail);
  if (byEmail) return byEmail;
  const uid = String(userId || '').trim();
  if (!uid) return null;
  try {
    const { data: co } = await withDbTimeout(
      supabaseAdmin.from('coaches').select('id').eq('id', uid).maybeSingle(),
      4000,
      'coach_lookup_by_id'
    );
    return co?.id ?? null;
  } catch (e) {
    console.warn('[auth-login] coach id lookup skipped:', e instanceof Error ? e.message : e);
    return null;
  }
}

async function resolveStudentIdForLogin(userId, email) {
  try {
    const resolved = await withDbTimeout(
      resolveStudentRowForUser({ userId, email, institutionId: null }),
      8000,
      'student_lookup'
    );
    return resolved?.id ?? null;
  } catch (e) {
    console.warn('[auth-login] student lookup skipped:', e instanceof Error ? e.message : e);
    return null;
  }
}

/** Demo JWT `sub` değeri FK ile users tablosunda olmalı. Yavaşsa girişi bloklamaz. */
function upsertDemoUserRowFireAndForget(demo, stableDemoId) {
  const now = new Date().toISOString();
  const row = {
    id: stableDemoId,
    email: String(demo.email).toLowerCase().trim(),
    name: demo.name,
    phone: '0500 000 00 00',
    role: demo.role,
    password_hash: String(demo.password),
    institution_id: null,
    is_active: true,
    package: 'enterprise',
    start_date: now,
    end_date: new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000).toISOString(),
    created_by: null,
    created_at: now,
    updated_at: now
  };
  void supabaseAdmin
    .from('users')
    .upsert(row, { onConflict: 'id' })
    .then(({ error }) => {
      if (error) console.warn('[auth-login] upsertDemoUserRow:', errorMessage(error));
    });
}

function buildTokenResponse(userView, jwtRole, jwtInstitutionId, coachId, studentId) {
  const roles = normalizeLoginRoles(jwtRole, userView?.roles);
  const token = signAuthToken({
    sub: userView.id,
    role: jwtRole,
    roles,
    institution_id: jwtInstitutionId,
    coach_id: coachId || null,
    student_id: studentId || null
  });
  return { token, user: { ...userView, roles } };
}

/**
 * Veli: telefon + şifre. Token rolü 'parent'; student_id = ilk çocuk (kitap mağazası siparişi için).
 * Veli token'ı diğer API uçlarında reddedilir (api/_lib/auth.js).
 */
async function handleParentPhoneLogin(res, identifier, passwordStr) {
  const phoneKey = parentPhoneKey(identifier);
  let parent;
  try {
    parent = await loadParentUserByPhoneKey(phoneKey);
  } catch (e) {
    console.error('[auth-login] parent lookup', e instanceof Error ? e.message : e);
    return res.status(503).json({ error: 'auth_unavailable' });
  }
  if (!parent || parent.password_hash !== passwordStr) return res.status(401).json({ error: 'invalid_credentials' });
  if (parent.is_active === false) return res.status(403).json({ error: 'inactive_user' });

  let children;
  let account;
  try {
    [children, account] = await Promise.all([loadChildrenForPhoneKey(phoneKey), loadParentAccountRow(parent.id)]);
  } catch (e) {
    console.error('[auth-login] parent children', e instanceof Error ? e.message : e);
    return res.status(503).json({ error: 'auth_unavailable' });
  }
  if (!children.length) return res.status(403).json({ error: 'parent_no_students' });

  try {
    await withDbTimeout(
      supabaseAdmin
        .from('users')
        .update({ last_login_at: new Date().toISOString() })
        .eq('id', parent.id),
      4000,
      'parent_last_login'
    );
  } catch {
    /* girişi engelleme */
  }

  const first = children[0];
  const institutionId = parent.institution_id || first.institution_id || null;
  const userView = {
    id: parent.id,
    name: parent.name,
    email: parent.email,
    phone: parent.phone || undefined,
    role: 'parent',
    roles: ['parent'],
    studentId: first.id,
    institutionId: institutionId || undefined,
    isActive: true,
    createdAt: parent.created_at,
    mustChangePassword: account ? account.must_change_password !== false : true
  };
  return res.status(200).json(buildTokenResponse(userView, 'parent', institutionId, null, first.id));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'email and password required' });

    const normalizedEmail = String(email).toLowerCase().trim();
    const passwordStr = String(password);

    const demo = DEMO_ACCOUNTS.find((d) => d.email === normalizedEmail && d.password === passwordStr);
    if (demo) {
      const stableDemoId = `demo-${demo.role}`;
      let coachId = null;
      let studentId = null;

      if (demo.role === 'coach') {
        coachId = await resolveCoachIdByEmail(normalizedEmail, null);
      } else if (demo.role === 'student') {
        studentId = await resolveStudentIdForLogin(null, normalizedEmail);
      }

      let existingByEmail = null;
      try {
        existingByEmail = await lookupUserByEmail(normalizedEmail);
      } catch (e) {
        console.warn('[auth-login] demo users lookup skipped:', e instanceof Error ? e.message : e);
      }

      let userView;
      let jwtRole = demo.role;
      let jwtInstitutionId = null;

      if (existingByEmail?.id) {
        userView = {
          id: existingByEmail.id,
          name: existingByEmail.name || demo.name,
          email: normalizedEmail,
          phone: existingByEmail.phone || undefined,
          role: existingByEmail.role || demo.role,
          roles: normalizeLoginRoles(existingByEmail.role || demo.role, existingByEmail.roles),
          studentId: studentId || undefined,
          coachId: coachId || undefined,
          institutionId: existingByEmail.institution_id ?? undefined,
          package: existingByEmail.package || undefined,
          startDate: existingByEmail.start_date || undefined,
          endDate: existingByEmail.end_date || undefined,
          isActive: existingByEmail.is_active !== false,
          createdAt: existingByEmail.created_at
        };
        jwtRole = existingByEmail.role || demo.role;
        jwtInstitutionId = existingByEmail.institution_id || null;
      } else {
        userView = {
          id: stableDemoId,
          name: demo.name,
          email: demo.email,
          role: demo.role,
          studentId: studentId || undefined,
          coachId: coachId || undefined,
          institutionId: undefined,
          isActive: true
        };
        upsertDemoUserRowFireAndForget(demo, stableDemoId);
      }

      return res.status(200).json(buildTokenResponse(userView, jwtRole, jwtInstitutionId, coachId, studentId));
    }

    // Veli girişi: kullanıcı adı = velinin cep telefonu (e-posta yok).
    if (looksLikePhoneLogin(normalizedEmail)) {
      return await handleParentPhoneLogin(res, normalizedEmail, passwordStr);
    }

    let user;
    try {
      user = await lookupUserByEmail(normalizedEmail);
    } catch (e) {
      console.error('[auth-login] users lookup', e instanceof Error ? e.message : e);
      return res.status(503).json({ error: 'auth_unavailable' });
    }

    if (!user) return res.status(401).json({ error: 'invalid_credentials' });
    if (user.password_hash !== passwordStr) return res.status(401).json({ error: 'invalid_credentials' });
    if (user.role === 'pending_approval') return res.status(403).json({ error: 'pending_approval' });
    if (user.is_active === false) return res.status(403).json({ error: 'inactive_user' });

    try {
      await withDbTimeout(
        supabaseAdmin
          .from('users')
          .update({ last_login_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq('id', user.id),
        4000,
        'last_login_touch'
      );
    } catch {
      /* last_login_at sütunu yoksa girişi engelleme */
    }

    let studentId;
    let coachId;
    let institutionId = user.institution_id || null;

    if (user.role === 'student') {
      studentId = (await resolveStudentIdForLogin(user.id, user.email)) || undefined;
    } else if (user.role === 'coach' || user.role === 'teacher') {
      coachId = (await resolveCoachIdForUser(user.id, normalizedEmail, user.email)) || undefined;
      if (coachId && !institutionId) {
        try {
          const { data: coInst } = await withDbTimeout(
            supabaseAdmin.from('coaches').select('institution_id').eq('id', coachId).maybeSingle(),
            4000,
            'coach_institution'
          );
          if (coInst?.institution_id) institutionId = coInst.institution_id;
        } catch {
          /* ignore */
        }
      }
    }

    const userView = {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone || undefined,
      role: user.role,
      roles: await withActiveCrmAssignmentRole(user),
      studentId,
      coachId,
      institutionId: institutionId || undefined,
      package: user.package || undefined,
      startDate: user.start_date || undefined,
      endDate: user.end_date || undefined,
      isActive: user.is_active,
      createdAt: user.created_at
    };

    return res
      .status(200)
      .json(buildTokenResponse(userView, user.role, institutionId, coachId || null, studentId || null));
  } catch (e) {
    return res.status(500).json({ error: e instanceof Error ? e.message : 'auth_failed' });
  }
}
