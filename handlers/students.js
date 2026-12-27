import { requireAuth, hasInstitutionAccess } from '../api/_lib/auth.js';
import { elevateUserManagerActor } from '../api/_lib/user-manager-scope.js';
import { enrichStudentActor } from '../api/_lib/enrich-student-actor.js';
import { getSupabaseAdmin, hasSupabaseServiceRoleKey, supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { normalizeUuidOrGenerate } from '../api/_lib/uuid.js';
import { rebuildCoachStudentIdsFromFk } from '../api/_lib/sync-coach-students.js';
import { enforceStudentInsertQuotas, enforceCoachStudentQuota, QuotaError } from '../api/_lib/quota-enforce.js';
import { enforceCoachLicenseForStudentInsert, LicenseError } from '../api/_lib/coach-license.js';
import { getTeacherPanelStudentScope } from '../api/_lib/teacher-class-scope.js';
import { normalizedUserRolesFromDb } from '../api/_lib/user-roles-fetch.js';
import { STUDENT_LIST_COLUMNS, STUDENT_LIST_OPTIONAL_COLUMNS } from '../api/_lib/list-query-columns.js';
import { mergeKayitOntoStudents } from '../api/_lib/student-kayit-profile.js';
import { selectWithOptionalColumns, updateOneOptionalModerator, insertOneOptionalModerator } from '../api/_lib/supabase-optional-moderator.js';
import { resolveViewAsActorIfAllowed } from '../api/_lib/view-as-actor.js';
import { autoEnrollStudentRow } from '../api/_lib/edesis-auto-enroll.js';
import { inferStudentInstitutionId } from '../api/_lib/student-institution-heal.js';

const ENROLLMENT_STATUSES = new Set(['confirmed', 'trial', 'withdrawn']);

function normalizeEnrollmentStatus(raw, fallback = 'confirmed') {
  const v = String(raw || '')
    .trim()
    .toLowerCase();
  if (ENROLLMENT_STATUSES.has(v)) return v;
  return fallback;
}

function parseEnrollmentListOpts(req) {
  const includeDeleted =
    String(req.query?.include_deleted || '') === '1' ||
    String(req.query?.include_deleted || '').toLowerCase() === 'true';
  const enrollmentRaw = String(req.query?.enrollment_status || '')
    .trim()
    .toLowerCase();
  const enrollmentStatus =
    enrollmentRaw && enrollmentRaw !== 'all' && ENROLLMENT_STATUSES.has(enrollmentRaw)
      ? enrollmentRaw
      : null;
  return { includeDeleted, enrollmentStatus };
}

/** Soft-delete / kayıt durumu süzgeci (kolon yoksa satırlar olduğu gibi kalır). */
function filterEnrollmentRows(rows, opts = {}) {
  const includeDeleted = Boolean(opts.includeDeleted);
  const enrollmentStatus = opts.enrollmentStatus || null;
  let out = Array.isArray(rows) ? rows : [];
  if (!includeDeleted) {
    out = out.filter((r) => !r?.deleted_at);
  }
  if (enrollmentStatus) {
    out = out.filter((r) => normalizeEnrollmentStatus(r?.enrollment_status) === enrollmentStatus);
  }
  return out;
}

async function attachKayitProfiles(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return list;
  const ids = [...new Set(list.map((r) => String(r?.id || '').trim()).filter(Boolean))];
  const userIds = [
    ...new Set(
      list
        .flatMap((r) => [r?.platform_user_id, r?.user_id])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  ];
  const contracts = [];
  const pull = async (column, values) => {
    for (let i = 0; i < values.length; i += 150) {
      const chunk = values.slice(i, i + 150);
      const { data, error } = await supabaseAdmin
        .from('parent_sign_contracts')
        .select('student_id,ogrenci_user_id,program_adi,adres,kayit_formu_json,updated_at,created_at')
        .in(column, chunk);
      if (error) throw error;
      if (data?.length) contracts.push(...data);
    }
  };
  if (ids.length) await pull('student_id', ids);
  if (userIds.length) await pull('ogrenci_user_id', userIds);
  return mergeKayitOntoStudents(list, contracts);
}

async function queryStudentsList(applyQuery) {
  const result = await selectWithOptionalColumns(
    'students',
    STUDENT_LIST_COLUMNS,
    [...STUDENT_LIST_OPTIONAL_COLUMNS, 'tc_identity_no', 'address', 'enrolled_program'],
    applyQuery
  );
  if (result.error || !result.data) return result;
  try {
    result.data = await attachKayitProfiles(result.data);
  } catch (e) {
    console.warn('[students] kayit profili', e?.message || e);
  }
  return result;
}

const normActorRole = (r) => String(r || '').trim().toLowerCase();

async function actorRoleSet(actor) {
  if (actor?.user_manager_elevated) return new Set(['admin']);
  const rs = await normalizedUserRolesFromDb(actor.sub);
  const set = new Set(rs.map(normActorRole));
  if (!set.size) set.add(normActorRole(actor.role));
  return set;
}

/**
 * Öğrenci kartı silinmeden önce: haftalık çalışma (soru / deneme sayıları), kitap, sınav, konu ilerlemesi vb.
 * Bazı kurulumlarda `students` üzerinde ON DELETE CASCADE tanımlı olmayabilir; yetim satır bırakmamak için
 * açık silme (hata olursa log, akış devam — ardından students.delete ve DB CASCADE).
 */
async function deleteStudentDependentRows(studentId) {
  const sid = String(studentId || '').trim();
  if (!sid) return;
  const runners = [
    () => supabaseAdmin.from('weekly_planner_entries').delete().eq('student_id', sid),
    () => supabaseAdmin.from('weekly_entries').delete().eq('student_id', sid),
    () => supabaseAdmin.from('book_readings').delete().eq('student_id', sid),
    () => supabaseAdmin.from('written_exams').delete().eq('student_id', sid),
    () => supabaseAdmin.from('reading_logs').delete().eq('student_id', sid),
    () => supabaseAdmin.from('ai_coach_suggestions').delete().eq('student_id', sid),
    () => supabaseAdmin.from('exam_results').delete().eq('student_id', sid),
    () => supabaseAdmin.from('exam_results_v2').delete().eq('student_id', sid),
    () => supabaseAdmin.from('student_topic_progress').delete().eq('student_id', sid),
    () => supabaseAdmin.from('analysis_details').delete().eq('student_id', sid),
    () => supabaseAdmin.from('topic_progress').delete().eq('student_id', sid),
    () => supabaseAdmin.from('ai_exam_analysis').delete().eq('student_id', sid)
  ];
  for (const run of runners) {
    try {
      const { error } = await run();
      if (error) console.warn('[students DELETE] bağımlı tablo:', error.message || String(error));
    } catch (e) {
      console.warn('[students DELETE] bağımlı tablo:', e instanceof Error ? e.message : e);
    }
  }
}

/** users.created_by FK — yalnızca actor gerçekten users’ta varsa */
async function resolveCreatedByFkForStudent(actor) {
  const sub = actor?.sub;
  if (!sub || sub === 'anonymous') return null;
  const { data, error } = await supabaseAdmin.from('users').select('id').eq('id', sub).maybeSingle();
  if (error || !data?.id) return null;
  return data.id;
}

/**
 * Öğrenci paneli girişi public.users üzerinden; yalnızca students satırı users’ta yansımaz.
 * Şifre (auth_password / password) ≥6 ise users upsert + students.user_id / platform_user_id bağlar.
 */
async function linkStudentToPlatformUser(actor, { studentRow, payload, institutionId, loginPwd }) {
  const sid = studentRow?.id;
  if (!sid) return studentRow;
  const pwd = String(loginPwd || '').trim();
  if (pwd.length < 6) return studentRow;

  const em = String(payload.email || '')
    .toLowerCase()
    .trim();
  if (!em) return studentRow;

  try {
    const { data: uExist, error: qErr } = await supabaseAdmin
      .from('users')
      .select('id, role, roles')
      .eq('email', em)
      .maybeSingle();
    if (qErr) throw qErr;

    if (uExist?.id) {
      const roleLower = String(uExist.role || '').toLowerCase();
      if (roleLower && roleLower !== 'student') {
        console.warn(
          '[students POST] Aynı e-posta student dışı bir hesaba ait; public.users yeni satırı/ bağlantı atlandı.'
        );
        return studentRow;
      }
    }

    let platformId = uExist?.id || null;
    const createdByFk = await resolveCreatedByFkForStudent(actor);
    const now = new Date().toISOString();

    if (!platformId) {
      const uid = normalizeUuidOrGenerate(null);
      const ins = {
        id: uid,
        email: em,
        name: payload.name,
        phone: payload.phone ?? null,
        role: 'student',
        roles: ['student'],
        password_hash: pwd,
        institution_id: institutionId || null,
        is_active: true,
        package: 'trial',
        start_date: now,
        end_date: null,
        created_by: createdByFk,
        created_at: now,
        updated_at: now
      };
      const { data: uNew, error: insErr } = await supabaseAdmin.from('users').insert(ins).select().single();
      if (insErr) throw insErr;
      platformId = uNew?.id || null;
    } else {
      const patch = {
        name: payload.name,
        phone: payload.phone ?? null,
        password_hash: pwd,
        institution_id: institutionId ?? undefined,
        updated_at: now
      };
      if (String(uExist?.role || '').toLowerCase() === 'student') {
        patch.role = 'student';
        patch.roles = ['student'];
      }
      await supabaseAdmin.from('users').update(patch).eq('id', platformId);
    }

    if (platformId) {
      const { data: linked, error: linkErr } = await supabaseAdmin
        .from('students')
        .update({
          platform_user_id: platformId,
          user_id: platformId,
          updated_at: new Date().toISOString()
        })
        .eq('id', sid)
        .select()
        .single();
      if (!linkErr && linked) return linked;
    }
  } catch (e) {
    console.warn('[students POST] public.users eşlemesi:', e instanceof Error ? e.message : e);
  }
  return studentRow;
}

/** Öğretmen + koç aynı hesapta: birleşik görünürlük */
async function assertStudentVisibilityResolved(actor, student) {
  const rs = await actorRoleSet(actor);

  if (rs.has('super_admin')) return true;
  if (rs.has('admin') && hasInstitutionAccess(actor, student.institution_id)) return true;

  if (rs.has('student')) {
    if (actor.student_id && student.id === actor.student_id) return true;
    if (actor.sub && student.platform_user_id && String(student.platform_user_id) === String(actor.sub))
      return true;
    if (actor.sub && student.user_id && String(student.user_id) === String(actor.sub)) return true;
  }

  let ok = false;

  if (rs.has('teacher') && actor.sub) {
    const { ids } = await getTeacherPanelStudentScope(actor.sub, actor.institution_id || null);
    if (ids.includes(String(student.id || '').trim())) ok = true;
  }

  if (rs.has('coach') && actor.coach_id && String(student.coach_id || '') === String(actor.coach_id)) ok = true;

  return ok;
}

async function listStudentsByIds(ids) {
  const unique = [...new Set((ids || []).map((id) => String(id || '').trim()).filter(Boolean))];
  if (!unique.length) return [];
  const { data, error } = await queryStudentsList((q) =>
    q.in('id', unique).order('created_at', { ascending: false })
  );
  if (error) throw error;
  return data || [];
}

async function listStudentsByTeacherScope(actor) {
  const { ids } = await getTeacherPanelStudentScope(actor.sub, actor.institution_id || null);
  // Kurum filtresi yok — özel ders atanan öğrenciler institution_id null olabilir
  return listStudentsByIds(ids);
}

async function listStudentsByCoachId(coachId) {
  if (!coachId) return [];
  const { data, error } = await queryStudentsList((q) =>
    q.eq('coach_id', coachId).order('created_at', { ascending: false })
  );
  if (error) throw error;
  return data || [];
}

/**
 * Koç öğrencileri ∪ özel ders kapsamı (sınıf + kota + private assignment).
 * Canlı özel ders kaydında teacher_id = users.id olduğu için koç rolünde
 * (öğretmen etiketi olmasa bile) kota/atama öğrencileri de birleştirilir.
 */
async function listStudentsMergedCoachTeacher(actor, roleSet) {
  const wantCoach = roleSet.has('coach') && Boolean(actor.coach_id);
  // Özel ders teacher_id users.id — teacher rolü şart değil (koç/admin de atanabilir)
  const wantPrivateScope =
    Boolean(actor.sub) &&
    (roleSet.has('teacher') || roleSet.has('coach') || roleSet.has('admin'));

  if (wantCoach || wantPrivateScope) {
    const tasks = [];
    if (wantCoach) tasks.push(listStudentsByCoachId(actor.coach_id));
    else tasks.push(Promise.resolve([]));
    if (wantPrivateScope) tasks.push(listStudentsByTeacherScope(actor));
    else tasks.push(Promise.resolve([]));
    const [coachRows, scopeRows] = await Promise.all(tasks);
    const byId = new Map();
    for (const row of [...coachRows, ...scopeRows]) {
      if (row?.id) byId.set(String(row.id), row);
    }
    return [...byId.values()].sort((a, b) =>
      String(b.created_at || '').localeCompare(String(a.created_at || ''))
    );
  }

  return [];
}

export default async function handler(req, res) {
  try {
    let actor = requireAuth(req);
    actor = await enrichStudentActor(actor);
    actor = await elevateUserManagerActor(req, actor);

    if (req.method === 'GET') {
      const rs = await actorRoleSet(actor);
      const enrollmentOpts = parseEnrollmentListOpts(req);
      const platformUserId = req.query.platform_user_id
        ? String(req.query.platform_user_id).trim()
        : null;
      const emailQ = req.query.email ? String(req.query.email).toLowerCase().trim() : null;

      if (platformUserId || emailQ) {
        let row = null;
        if (platformUserId) {
          const { data, error } = await supabaseAdmin
            .from('students')
            .select('*')
            .or(`platform_user_id.eq.${platformUserId},user_id.eq.${platformUserId}`)
            .maybeSingle();
          if (error) throw error;
          row = data;
        }
        if (!row && emailQ) {
          const { data, error } = await supabaseAdmin
            .from('students')
            .select('*')
            .eq('email', emailQ)
            .maybeSingle();
          if (error) throw error;
          row = data;
        }
        if (!row) return res.status(200).json({ data: [] });
        if (!(await assertStudentVisibilityResolved(actor, row))) {
          return res.status(200).json({ data: [] });
        }
        return res.status(200).json({ data: [row] });
      }

      /** Taklit: JWT süper admin/admin kalır; öğrenci listesi hedef koç/öğretmen kapsamı */
      const viewAsUserId = req.query.view_as_user_id
        ? String(req.query.view_as_user_id).trim()
        : '';
      if (viewAsUserId) {
        let viewActor;
        try {
          viewActor = await resolveViewAsActorIfAllowed(actor, rs, viewAsUserId);
        } catch (e) {
          const status = Number(e?.status) || 500;
          return res.status(status).json({ error: e?.code || e?.message || 'view_as_failed' });
        }
        const viewRs = await actorRoleSet(viewActor);

        if (viewRs.has('teacher') || viewRs.has('coach')) {
          const merged = await listStudentsMergedCoachTeacher(viewActor, viewRs);
          return res.status(200).json({
            data: filterEnrollmentRows(merged, enrollmentOpts),
            view_as_user_id: viewAsUserId
          });
        }

        if (viewRs.has('student')) {
          const { data: linkOnly } = await supabaseAdmin
            .from('students')
            .select('*')
            .or(`platform_user_id.eq.${viewActor.sub},user_id.eq.${viewActor.sub}`)
            .maybeSingle();
          if (linkOnly) {
            return res.status(200).json({ data: [linkOnly], view_as_user_id: viewAsUserId });
          }
          return res.status(200).json({ data: [], view_as_user_id: viewAsUserId });
        }

        if (viewRs.has('admin') && viewActor.institution_id) {
          const { data, error } = await queryStudentsList((q) =>
            q.eq('institution_id', viewActor.institution_id).order('created_at', { ascending: false })
          );
          if (error) throw error;
          return res.status(200).json({
            data: filterEnrollmentRows(data || [], enrollmentOpts),
            view_as_user_id: viewAsUserId
          });
        }

        return res.status(200).json({ data: [], view_as_user_id: viewAsUserId });
      }

      if (rs.has('super_admin')) {
        const { data, error } = await queryStudentsList((q) =>
          q.order('created_at', { ascending: false })
        );
        if (error) throw error;
        return res.status(200).json({ data: filterEnrollmentRows(data || [], enrollmentOpts) });
      }

      if (rs.has('student')) {
        if (!actor.student_id) {
          const { data: linkOnly } = await supabaseAdmin
            .from('students')
            .select('*')
            .or(`platform_user_id.eq.${actor.sub},user_id.eq.${actor.sub}`)
            .maybeSingle();
          if (linkOnly) return res.status(200).json({ data: [linkOnly] });
          return res.status(200).json({ data: [] });
        }
        const { data, error } = await supabaseAdmin.from('students').select('*').eq('id', actor.student_id);
        if (error) throw error;
        return res.status(200).json({ data: data || [] });
      }

      if (rs.has('admin')) {
        if (!actor.institution_id) return res.status(403).json({ error: 'institution_missing' });
        const { data, error } = await queryStudentsList((q) =>
          q.eq('institution_id', actor.institution_id).order('created_at', { ascending: false })
        );
        if (error) throw error;
        return res.status(200).json({ data: filterEnrollmentRows(data || [], enrollmentOpts) });
      }

      /** Öğretmen/koç: kurumdaki tüm liste değil — sınıf veya koç ataması */
      if (rs.has('teacher') || rs.has('coach')) {
        const merged = await listStudentsMergedCoachTeacher(actor, rs);
        return res.status(200).json({ data: filterEnrollmentRows(merged, enrollmentOpts) });
      }

      return res.status(200).json({ data: [] });
    }

    if (req.method === 'POST') {
      if (
        actor.role !== 'super_admin' &&
        actor.role !== 'admin' &&
        actor.role !== 'coach' &&
        actor.role !== 'teacher'
      ) {
        return res.status(403).json({ error: 'forbidden' });
      }

      const body = req.body || {};

      let institutionId = body.institution_id || actor.institution_id || null;
      if (actor.role === 'teacher') {
        if (!actor.institution_id) return res.status(403).json({ error: 'institution_missing' });
        if (!body.coach_id) return res.status(400).json({ error: 'coach_id_required_for_teacher' });
        institutionId = actor.institution_id;
      }

      if (actor.role === 'admin' && !hasInstitutionAccess(actor, institutionId)) {
        return res.status(403).json({ error: 'institution_forbidden' });
      }

      if (actor.role === 'coach' && !actor.coach_id) {
        return res.status(403).json({ error: 'coach_profile_missing' });
      }

      if (actor.role === 'teacher' && body.coach_id) {
        const { data: ch } = await supabaseAdmin
          .from('coaches')
          .select('institution_id')
          .eq('id', body.coach_id)
          .maybeSingle();
        if (!ch || ch.institution_id !== actor.institution_id) {
          return res.status(403).json({ error: 'coach_forbidden' });
        }
      }

      let resolvedCoachId =
        actor.role === 'coach' ? actor.coach_id : body.coach_id != null ? body.coach_id : null;

      if (resolvedCoachId) {
        const { data: coachRow, error: coachErr } = await supabaseAdmin
          .from('coaches')
          .select('id')
          .eq('id', String(resolvedCoachId))
          .maybeSingle();
        if (coachErr) throw coachErr;
        if (!coachRow?.id) {
          return res.status(400).json({
            error: 'coach_id_invalid',
            hint: 'Seçilen koç bulunamadı. Koç atamasını boş bırakın veya geçerli bir koç seçin.'
          });
        }
      }

      const emailNorm = String(body.email || '')
        .toLowerCase()
        .trim();
      const resolvedId = normalizeUuidOrGenerate(body.id);
      const classLevel =
        body.class_level != null && String(body.class_level).trim() !== ''
          ? String(body.class_level)
          : '9';

      const loginPwdForPlatform = String(
        body.password ?? body.password_hash ?? body.auth_password ?? ''
      ).trim();

      async function finalizeStudentRow(studentRow, payloadForLink) {
        let data = studentRow;
        const authPw = body.auth_password != null ? String(body.auth_password).trim() : '';
        const syncAuth =
          body.sync_supabase_auth === true && authPw.length >= 6 && hasSupabaseServiceRoleKey();

        if (syncAuth && data?.id) {
          try {
            const sb = getSupabaseAdmin();
            const em = String(payloadForLink.email || '')
              .toLowerCase()
              .trim();
            const linkUserId = String(resolvedId || data.id);
            const { data: authExisting } = await sb.auth.admin.getUserById(linkUserId);
            if (authExisting?.user?.id) {
              const { data: patched, error: pe } = await supabaseAdmin
                .from('students')
                .update({
                  auth_user_id: authExisting.user.id,
                  updated_at: new Date().toISOString()
                })
                .eq('id', data.id)
                .select()
                .single();
              if (!pe && patched) data = patched;
            } else {
              const { data: auData, error: auErr } = await sb.auth.admin.createUser({
                id: linkUserId,
                email: em,
                password: authPw,
                email_confirm: true
              });
              if (!auErr && auData?.user?.id) {
                const { data: patched, error: pe } = await supabaseAdmin
                  .from('students')
                  .update({
                    auth_user_id: auData.user.id,
                    updated_at: new Date().toISOString()
                  })
                  .eq('id', data.id)
                  .select()
                  .single();
                if (!pe && patched) data = patched;
              } else if (auErr) {
                console.warn('[students POST] Supabase Auth provision:', auErr.message || String(auErr));
              }
            }
          } catch (e) {
            console.warn('[students POST] Supabase Auth provision:', e);
          }
        }

        if (data?.id) {
          data = await linkStudentToPlatformUser(actor, {
            studentRow: data,
            payload: payloadForLink,
            institutionId,
            loginPwd: loginPwdForPlatform
          });
        }

        const cidNew = payloadForLink.coach_id || null;
        if (cidNew) await rebuildCoachStudentIdsFromFk(cidNew);
        return data;
      }

      async function mergeExistingStudent(existing) {
        const canMerge =
          (await assertStudentVisibilityResolved(actor, existing)) ||
          (actor.role === 'admin' &&
            actor.institution_id &&
            (existing.institution_id == null ||
              String(existing.institution_id) === String(actor.institution_id)) &&
            (!institutionId || String(institutionId) === String(actor.institution_id))) ||
          actor.role === 'super_admin';
        if (!canMerge) {
          return res.status(409).json({
            error: 'student_email_exists',
            hint: 'Bu e-posta ile kayıtlı öğrenci zaten var.'
          });
        }

        const patch = {
          name: String(body.name || existing.name || '').trim() || existing.name,
          email: emailNorm || existing.email,
          phone: body.phone !== undefined ? body.phone : existing.phone,
          birth_date: body.birth_date !== undefined ? body.birth_date : existing.birth_date,
          class_level: classLevel || existing.class_level,
          school: body.school !== undefined ? body.school : existing.school,
          parent_name: body.parent_name !== undefined ? body.parent_name : existing.parent_name,
          parent_phone: body.parent_phone !== undefined ? body.parent_phone : existing.parent_phone,
          coach_id: resolvedCoachId !== undefined ? resolvedCoachId : existing.coach_id,
          program_id: body.program_id !== undefined ? body.program_id : existing.program_id,
          tc_identity_no: body.tc_identity_no !== undefined ? body.tc_identity_no : existing.tc_identity_no,
          address: body.address !== undefined ? body.address : existing.address,
          enrolled_program:
            body.enrolled_program !== undefined ? body.enrolled_program : existing.enrolled_program,
          institution_id: institutionId || existing.institution_id,
          updated_at: new Date().toISOString()
        };

        const mergedUpd = await updateOneOptionalModerator('students', patch, 'id', existing.id);
        if (mergedUpd.error) throw mergedUpd.error;
        const { data: merged, error: mergeErr } = await supabaseAdmin
          .from('students')
          .select('*')
          .eq('id', existing.id)
          .single();
        if (mergeErr) throw mergeErr;

        const payloadForLink = {
          ...patch,
          id: merged.id,
          email: patch.email,
          name: patch.name,
          coach_id: patch.coach_id
        };
        const data = await finalizeStudentRow(merged, payloadForLink);
        try {
          const edesis = await autoEnrollStudentRow(data);
          return res.status(200).json({ data: { ...data, edesis }, merged_existing: true });
        } catch {
          return res.status(200).json({ data, merged_existing: true });
        }
      }

      const { data: existingById } = await supabaseAdmin
        .from('students')
        .select('*')
        .eq('id', resolvedId)
        .maybeSingle();
      if (existingById) {
        return await mergeExistingStudent(existingById);
      }

      if (emailNorm) {
        const { data: existingByEmail } = await supabaseAdmin
          .from('students')
          .select('*')
          .eq('email', emailNorm)
          .maybeSingle();
        if (existingByEmail) {
          return await mergeExistingStudent(existingByEmail);
        }
      }

      if (resolvedCoachId) {
        await enforceCoachLicenseForStudentInsert(resolvedCoachId, {
          institutionId,
          actorRole: actor.role
        });
      }

      await enforceStudentInsertQuotas({
        institutionId,
        coachId: resolvedCoachId || null,
        actorRole: actor.role
      });

      const payload = {
        id: resolvedId,
        name: body.name,
        email: body.email,
        phone: body.phone ?? null,
        birth_date: body.birth_date ?? null,
        class_level: classLevel,
        school: body.school ?? null,
        parent_name: body.parent_name ?? null,
        parent_phone: body.parent_phone ?? null,
        coach_id: resolvedCoachId,
        program_id: body.program_id ?? null,
        tc_identity_no: body.tc_identity_no ?? null,
        address: body.address ?? null,
        enrolled_program: body.enrolled_program ?? null,
        institution_id: institutionId,
        enrollment_status: normalizeEnrollmentStatus(body.enrollment_status, 'confirmed'),
        deleted_at: null,
        created_at: body.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      let { data, error } = await insertOneOptionalModerator('students', payload);
      if (error) throw error;
      // insertOneOptionalModerator maybeSingle — select sonrası tek satır
      if (!data) {
        const again = await supabaseAdmin.from('students').select('*').eq('id', resolvedId).maybeSingle();
        data = again.data;
        if (again.error) throw again.error;
      }

      data = await finalizeStudentRow(data, payload);
      try {
        const edesis = await autoEnrollStudentRow(data);
        return res.status(200).json({ data: { ...data, edesis } });
      } catch {
        return res.status(200).json({ data });
      }
    }

    if (req.method === 'PATCH') {
      const id = String(req.query.id || '');
      const { data: existing } = await supabaseAdmin.from('students').select('*').eq('id', id).single();
      if (!existing || !(await assertStudentVisibilityResolved(actor, existing)))
        return res.status(403).json({ error: 'forbidden' });

      const body = req.body || {};
      const allowedKeys = new Set([
        'name',
        'email',
        'phone',
        'birth_date',
        'class_level',
        'school',
        'parent_name',
        'parent_phone',
        'coach_id',
        'program_id',
        'tc_identity_no',
        'address',
        'enrolled_program',
        'whatsapp_automation_enabled',
        'institution_id',
        'enrollment_status',
        'deleted_at',
      ]);
      const patchBody = {};
      for (const [key, value] of Object.entries(body)) {
        if (allowedKeys.has(key)) patchBody[key] = value;
      }
      if (patchBody.enrollment_status !== undefined) {
        patchBody.enrollment_status = normalizeEnrollmentStatus(patchBody.enrollment_status);
        // Kesin kayıt / deneme dersine geri alınırsa soft-delete temizlenir
        if (patchBody.enrollment_status === 'confirmed' || patchBody.enrollment_status === 'trial') {
          if (patchBody.deleted_at === undefined) patchBody.deleted_at = null;
        }
        if (patchBody.enrollment_status === 'withdrawn' && patchBody.deleted_at === undefined) {
          patchBody.deleted_at = new Date().toISOString();
        }
        /** Pasif/aktif degisti: otomatik mesaj susturma listesi hemen yenilensin */
        const { resetMutedPhoneCache } = await import('../api/_lib/student-messaging-mute.js');
        resetMutedPhoneCache();
      }
      if (patchBody.whatsapp_automation_enabled !== undefined) {
        // WhatsApp otomasyonu açıldı/kapandı: susturma listesi hemen yenilensin
        const { resetMutedPhoneCache } = await import('../api/_lib/student-messaging-mute.js');
        resetMutedPhoneCache();
      }
      if (actor.role === 'coach') {
        delete patchBody.coach_id;
        delete patchBody.institution_id;
      }
      if (actor.role === 'admin' || actor.role === 'teacher') {
        delete patchBody.institution_id;
      }
      const prevCoachId = existing.coach_id || null;
      const nextCoachId = patchBody.coach_id !== undefined ? patchBody.coach_id : existing.coach_id;

      if (String(prevCoachId || '') !== String(nextCoachId || '') && nextCoachId) {
        await enforceCoachLicenseForStudentInsert(nextCoachId, {
          institutionId: existing.institution_id,
          actorRole: actor.role
        });
        await enforceCoachStudentQuota(nextCoachId, {
          institutionId: existing.institution_id,
          actorRole: actor.role
        });
      }

      if (actor.role === 'teacher') {
        if (!hasInstitutionAccess(actor, existing.institution_id)) {
          return res.status(403).json({ error: 'forbidden' });
        }
        if (body.coach_id !== undefined && body.coach_id) {
          const { data: ch } = await supabaseAdmin
            .from('coaches')
            .select('institution_id')
            .eq('id', body.coach_id)
            .maybeSingle();
          if (!ch || ch.institution_id !== actor.institution_id) {
            return res.status(403).json({ error: 'coach_forbidden' });
          }
        }
      }

      // Kurumsuz öğrenci sınıf/ders listelerinde görünmez: kurum boşsa ve bu istekte verilmediyse
      // yöneticinin kurumu → bağlı kullanıcının kurumu → koçun kurumu ile tamamla.
      if (!String(existing.institution_id || '').trim() && !String(patchBody.institution_id || '').trim()) {
        const healed =
          String(actor.institution_id || '').trim() ||
          (await inferStudentInstitutionId({
            userId: existing.user_id || existing.platform_user_id,
            coachId: nextCoachId
          }));
        if (healed) patchBody.institution_id = healed;
      }

      const patch = { ...patchBody, updated_at: new Date().toISOString() };
      // enrollment_status / deleted_at eski prod şemasında yok olabilir — kolon yoksa düşürülür
      const upd = await updateOneOptionalModerator('students', patch, 'id', id);
      if (upd.error) throw upd.error;

      const { data, error } = await supabaseAdmin.from('students').select('*').eq('id', id).single();
      if (error) throw error;
      const coachChanged = String(prevCoachId || '') !== String((data?.coach_id ?? '') || '');
      if (coachChanged) {
        await rebuildCoachStudentIdsFromFk(prevCoachId);
        await rebuildCoachStudentIdsFromFk(data?.coach_id ?? null);
      }

      // Kayıt durumu değişince bağlı kullanıcıyı aktif/pasif tut
      if (patchBody.enrollment_status !== undefined) {
        const nowIso = new Date().toISOString();
        const restore =
          patchBody.enrollment_status === 'confirmed' || patchBody.enrollment_status === 'trial';
        const linkedIds = [existing.user_id, existing.platform_user_id, data?.user_id, data?.platform_user_id]
          .filter(Boolean)
          .map(String);
        for (const uid of [...new Set(linkedIds)]) {
          try {
            await supabaseAdmin
              .from('users')
              .update({ is_active: restore, updated_at: nowIso })
              .eq('id', uid);
          } catch (e) {
            console.warn(
              '[students enrollment] user active sync:',
              e instanceof Error ? e.message : e
            );
          }
        }
      }

      // Kayıt sildirdi (arşiv) durumuna geçti → Edesis kaydı da silinsin
      let edesis;
      const wasArchived =
        Boolean(existing?.deleted_at) || String(existing?.enrollment_status || '').toLowerCase() === 'withdrawn';
      if (patchBody.enrollment_status === 'withdrawn' && !wasArchived) {
        const { removeStudentFromEdesis } = await import('../api/_lib/edesis-student-remove.js');
        edesis = await removeStudentFromEdesis(existing);
      }
      // Arşivden geri alındı → Edesis kaydı yoksa yeniden açılsın (deneme tanımlanabilsin)
      const restoredNow =
        wasArchived &&
        (patchBody.enrollment_status === 'confirmed' || patchBody.enrollment_status === 'trial');
      if (restoredNow) {
        const { restoreStudentInEdesis } = await import('../api/_lib/edesis-student-restore.js');
        edesis = await restoreStudentInEdesis(data);
        // Panel yalnız `data` alanını okur; sonuç ve yeni numara orada da bulunsun
        if (edesis.restored) data.edesis_ogrenci_id = edesis.edesisStudentId;
        data.edesis = edesis;
      }

      return res.status(200).json({ data, ...(edesis ? { edesis } : {}) });
    }

    if (req.method === 'DELETE') {
      if (actor.role === 'teacher') return res.status(403).json({ error: 'forbidden' });

      const id = String(req.query.id || '');
      const hard =
        String(req.query.hard || '') === '1' || String(req.query.hard || '').toLowerCase() === 'true';
      const { data: existing } = await supabaseAdmin.from('students').select('*').eq('id', id).single();
      if (!existing || !(await assertStudentVisibilityResolved(actor, existing)))
        return res.status(403).json({ error: 'forbidden' });
      const prevCoachDel = existing.coach_id || null;

      // Soft-delete (varsayılan): kayıt sildirdi — veri saklanır
      if (!hard) {
        const now = new Date().toISOString();
        const softPatch = {
          enrollment_status: 'withdrawn',
          deleted_at: now,
          updated_at: now
        };
        const softResult = await updateOneOptionalModerator('students', softPatch, 'id', id);
        if (softResult.error) throw softResult.error;
        const { resetMutedPhoneCache } = await import('../api/_lib/student-messaging-mute.js');
        resetMutedPhoneCache();

        const { data: refreshed } = await supabaseAdmin.from('students').select('*').eq('id', id).maybeSingle();
        const softApplied =
          Boolean(refreshed?.deleted_at) ||
          String(refreshed?.enrollment_status || '').toLowerCase() === 'withdrawn';
        if (!softApplied) {
          return res.status(409).json({
            error: 'soft_delete_schema_missing',
            hint:
              "Öğrenci soft-delete kolonları (deleted_at / enrollment_status) veritabanında yok. " +
              'student-coaching-system/sql/2026-09-05-students-enrollment-soft-delete.sql dosyasını Supabase SQL Editor’da çalıştırın; ' +
              'veya kalıcı silme için hard=1 kullanın.',
          });
        }

        // Bağlı giriş hesabını pasife çek (hesabı silme)
        const linkedIds = [existing.user_id, existing.platform_user_id].filter(Boolean).map(String);
        for (const uid of [...new Set(linkedIds)]) {
          try {
            await supabaseAdmin
              .from('users')
              .update({ is_active: false, updated_at: now })
              .eq('id', uid);
          } catch (e) {
            console.warn('[students soft-delete] user deactivate:', e instanceof Error ? e.message : e);
          }
        }

        // Arşive kaldırılan öğrenci Edesis'ten de silinir (Edesis'te geri alınabilir)
        const { removeStudentFromEdesis } = await import('../api/_lib/edesis-student-remove.js');
        const edesis = await removeStudentFromEdesis(existing);

        return res.status(200).json({
          ok: true,
          soft_deleted: true,
          archived: true,
          edesis,
          data: refreshed || { ...existing, ...softPatch }
        });
      }

      // hard=1: kalıcı silme — Edesis + öğrenci verileri + öğrencinin giriş hesabı
      if (!['super_admin', 'admin'].includes(String(actor.role || ''))) {
        return res.status(403).json({ error: 'forbidden', hint: 'Kalıcı silme yalnız admin / süper admin.' });
      }
      const { removeStudentFromEdesis } = await import('../api/_lib/edesis-student-remove.js');
      const edesis = await removeStudentFromEdesis(existing);
      await deleteStudentDependentRows(id);
      const { error } = await supabaseAdmin.from('students').delete().eq('id', id);
      if (error) throw error;
      if (prevCoachDel) await rebuildCoachStudentIdsFromFk(prevCoachDel);

      // Bağlı giriş hesabı: yalnız öğrenci rolündeyse ve başka öğrenci kaydına bağlı değilse sil
      const deletedUsers = [];
      const linkedUserIds = [...new Set([existing.user_id, existing.platform_user_id].filter(Boolean).map(String))];
      for (const uid of linkedUserIds) {
        try {
          const { data: u } = await supabaseAdmin.from('users').select('id, role').eq('id', uid).maybeSingle();
          if (!u || String(u.role || '') !== 'student') continue;
          const { data: stillLinked } = await supabaseAdmin
            .from('students')
            .select('id')
            .or(`user_id.eq.${uid},platform_user_id.eq.${uid}`)
            .limit(1);
          if (stillLinked?.length) continue;
          const { error: uErr } = await supabaseAdmin.from('users').delete().eq('id', uid);
          if (uErr) console.warn('[students hard-delete] user delete:', uErr.message);
          else deletedUsers.push(uid);
        } catch (e) {
          console.warn('[students hard-delete] user delete:', e instanceof Error ? e.message : e);
        }
      }
      const { resetMutedPhoneCache } = await import('../api/_lib/student-messaging-mute.js');
      resetMutedPhoneCache();
      return res.status(200).json({ ok: true, hard_deleted: true, edesis, deletedUsers });
    }

    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    if (e instanceof QuotaError) {
      return res.status(403).json({
        error: e.userMessage || 'Kullanıcı limitiniz doldu',
        hint: e.userMessage || undefined,
        quota: e.detail || undefined
      });
    }
    if (e instanceof LicenseError) {
      return res.status(403).json({
        error: e.code || 'license_expired',
        hint: e.userMessage || 'Lisans süreniz sona ermiştir.'
      });
    }
    if (e && typeof e === 'object') {
      const maybe = e;
      if (maybe.code === '23505' && String(maybe.message || '').includes('students_email_key')) {
        return res.status(409).json({ error: 'Bu e-posta ile kayıtlı öğrenci zaten var.' });
      }
      if (maybe.code === '23503' && String(maybe.message || '').includes('students_user_id_fkey')) {
        return res.status(400).json({
          error: 'student_user_link_failed',
          hint: 'Öğrenci giriş hesabı bağlanamadı. Şifre en az 6 karakter olmalı ve e-posta geçerli olmalıdır.'
        });
      }
    }
    const message =
      e instanceof Error
        ? e.message
        : typeof e === 'object' && e
          ? e.message || e.error_description || e.details || e.hint || JSON.stringify(e)
          : 'students_api_failed';
    if (message === 'Missing token' || message === 'Invalid token' || message === 'Invalid signature' || message === 'Token expired') {
      return res.status(401).json({ error: message });
    }
    return res.status(500).json({ error: message });
  }
}

