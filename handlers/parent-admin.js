/**
 * Veli hesapları ve veli talepleri — yönetim (süper admin: tüm kurumlar, admin: kendi kurumu).
 *
 * GET  ?op=accounts                      → veli telefonu olan öğrencilerden veli listesi + hesap durumu
 * POST { op:'send_credentials', phone_key, reset?, login_url? }
 *        Hesap yoksa oluşturur; WhatsApp ile kullanıcı adı + şifre gönderir.
 *        Veli şifresini değiştirmişse (ya da reset:true) yeni geçici şifre üretilir.
 * POST { op:'set_active', phone_key, active }
 * GET  ?op=requests[&status=]            → veli talepleri
 * POST { op:'request_update', id, status?, reply?, notify?, login_url? }
 */
import { requireAuthenticatedActor } from '../api/_lib/auth.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import { actorRoleSet } from '../api/_lib/actor-roles.js';
import {
  parentPhoneKey,
  groupStudentsByParentPhone,
  formatPhoneKeyTr,
  buildParentCredentialsMessage,
  buildParentRequestReplyMessage,
  resolveParentLoginUrl,
  humanizeParentSendError,
  PARENT_REQUEST_STATUSES
} from '../api/_lib/parent-portal-core.js';
import {
  loadStudentsWithParentPhone,
  loadActiveStudents,
  ensureParentAccount,
  recordCredentialsSend,
  loadInstitutionNames
} from '../api/_lib/parent-portal-store.js';
import { sendParentWhatsApp } from '../api/_lib/parent-portal-notify.js';

/**
 * Kapsam: süper admin → tüm kurumlar; admin → kendi kurumu; koç → yalnız kendi öğrencilerinin velileri.
 */
async function requireManager(req) {
  const actor = requireAuthenticatedActor(req);
  const roles = await actorRoleSet(actor);
  const isSuper = roles.has('super_admin');
  const isAdmin = roles.has('admin');
  const coachId = String(actor.coach_id || '').trim();
  const isCoach = !isSuper && !isAdmin && roles.has('coach') && Boolean(coachId);
  if (!isSuper && !isAdmin && !isCoach) {
    const e = new Error('forbidden');
    e.status = 403;
    throw e;
  }
  // Koç kurumdan bağımsız: yalnız students.coach_id = kendi koç kimliği
  const institutionId = isSuper || isCoach ? null : String(actor.institution_id || '').trim() || '__none__';
  return { actor, isSuper, isAdmin, isCoach, coachId: isCoach ? coachId : null, institutionId };
}

function requireAdminScope(scope) {
  if (scope.isCoach) {
    const e = new Error('forbidden');
    e.status = 403;
    throw e;
  }
}

function loginUrlFrom(req) {
  const fromBody = req.body?.login_url;
  const origin = req.headers?.origin || (req.headers?.host ? `https://${req.headers.host}` : '');
  return resolveParentLoginUrl(
    fromBody || origin,
    process.env.PUBLIC_APP_URL || process.env.APP_PUBLIC_URL || 'https://www.dersonlinevipkocluk.com'
  );
}

function studentInScope(scope, s) {
  if (scope.isCoach) return String(s.coach_id || '') === scope.coachId;
  return true;
}

/** Kapsamdaki öğrenciler, veli telefonuna göre gruplanmış (koç: yalnız kendi öğrencileri). */
async function loadScopedGroups(scope) {
  const students = (await loadStudentsWithParentPhone(scope.institutionId)).filter((s) => studentInScope(scope, s));
  return groupStudentsByParentPhone(students);
}

/** Öğrenci → koç adı, grup sınıfları */
async function loadStudentDecorations(students) {
  const ids = [...new Set(students.map((s) => String(s.id)))];
  const coachIds = [...new Set(students.map((s) => s.coach_id).filter(Boolean).map(String))];
  const coachNames = new Map();
  if (coachIds.length) {
    const { data } = await supabaseAdmin.from('coaches').select('id, name').in('id', coachIds);
    for (const c of data || []) coachNames.set(String(c.id), c.name || '');
  }
  const classesByStudent = new Map();
  for (let i = 0; i < ids.length; i += 300) {
    const { data: links } = await supabaseAdmin
      .from('class_students')
      .select('student_id, class_id')
      .in('student_id', ids.slice(i, i + 300));
    const classIds = [...new Set((links || []).map((l) => l.class_id).filter(Boolean))];
    const names = new Map();
    for (let j = 0; j < classIds.length; j += 300) {
      const { data: cls } = await supabaseAdmin.from('classes').select('id, name').in('id', classIds.slice(j, j + 300));
      for (const c of cls || []) names.set(String(c.id), c.name || '');
    }
    for (const l of links || []) {
      const nm = names.get(String(l.class_id));
      if (!nm) continue;
      const list = classesByStudent.get(String(l.student_id)) || [];
      if (!list.includes(nm)) list.push(nm);
      classesByStudent.set(String(l.student_id), list);
    }
  }
  return (s) => ({
    id: s.id,
    name: s.name,
    class_level: s.class_level || '',
    branch: s.branch || '',
    coach_name: coachNames.get(String(s.coach_id)) || '',
    classes: (classesByStudent.get(String(s.id)) || []).sort((a, b) => a.localeCompare(b, 'tr'))
  });
}

/** phone_key → { user, account } */
async function loadAccountsByKeys(keys) {
  const out = new Map();
  for (let i = 0; i < keys.length; i += 300) {
    const chunk = keys.slice(i, i + 300);
    const { data: acs, error: aErr } = await supabaseAdmin
      .from('parent_accounts')
      .select('user_id, phone_key, must_change_password, credentials_sent_at, credentials_send_status, credentials_send_error')
      .in('phone_key', chunk);
    if (aErr) throw aErr;
    const userIds = (acs || []).map((a) => a.user_id);
    const users = new Map();
    if (userIds.length) {
      const { data: us, error: uErr } = await supabaseAdmin
        .from('users')
        .select('id, is_active, last_login_at, created_at')
        .in('id', userIds);
      if (uErr) throw uErr;
      for (const u of us || []) users.set(u.id, u);
    }
    for (const a of acs || []) out.set(a.phone_key, { account: a, user: users.get(a.user_id) || null });
  }
  return out;
}

function sendError(res, e) {
  const msg = errorMessage(e);
  const status =
    e?.status ||
    (/Missing token|Invalid token|Invalid signature|Token expired/i.test(msg)
      ? 401
      : /parent_token_not_allowed|forbidden/.test(msg)
        ? 403
        : 500);
  return res.status(status).json({ error: msg });
}

export default async function handler(req, res) {
  let scope;
  try {
    scope = await requireManager(req);
  } catch (e) {
    return sendError(res, e);
  }

  try {
    const op = String((req.method === 'GET' ? req.query?.op : req.body?.op) || '').trim();

    if (req.method === 'GET' && op === 'accounts') {
      const active = (await loadActiveStudents(scope.institutionId)).filter((st) => studentInScope(scope, st));
      const groups = groupStudentsByParentPhone(active);
      const grouped = new Set([...groups.values()].flatMap((g) => g.students.map((st) => String(st.id))));
      const problemsRaw = active.filter((st) => !grouped.has(String(st.id)));
      const decorate = await loadStudentDecorations(active);
      const accounts = await loadAccountsByKeys([...groups.keys()]);
      const instNames = await loadInstitutionNames(active.map((st) => st.institution_id));
      const rows = [...groups.values()].map((g) => {
        const hit = accounts.get(g.phoneKey);
        const u = hit?.user || null;
        const a = hit?.account || null;
        return {
          phone_key: g.phoneKey,
          phone: formatPhoneKeyTr(g.phoneKey),
          parent_name: g.parentName || '',
          institution_name: instNames.get(String(g.institutionId)) || '',
          students: g.students.map(decorate),
          has_account: Boolean(u),
          is_active: u ? u.is_active !== false : null,
          last_login_at: u?.last_login_at || null,
          must_change_password: a ? a.must_change_password !== false : null,
          credentials_sent_at: a?.credentials_sent_at || null,
          credentials_send_status: a?.credentials_send_status || null,
          credentials_send_error: a?.credentials_send_error || null
        };
      });
      rows.sort((x, y) =>
        String(x.parent_name || x.students[0]?.name || '').localeCompare(String(y.parent_name || y.students[0]?.name || ''), 'tr')
      );
      const problems = problemsRaw
        .map((st) => {
          const raw = String(st.parent_phone || '').trim();
          return {
            ...decorate(st),
            institution_name: instNames.get(String(st.institution_id)) || '',
            parent_name: st.parent_name || '',
            parent_phone_raw: raw,
            reason: raw ? 'invalid' : 'missing'
          };
        })
        .sort((x, y) => String(x.name || '').localeCompare(String(y.name || ''), 'tr'));
      return res.status(200).json({
        data: rows,
        problems,
        viewer: { scope: scope.isCoach ? 'coach' : scope.isSuper ? 'super_admin' : 'admin' }
      });
    }

    if (req.method === 'POST' && op === 'send_credentials') {
      const key = parentPhoneKey(req.body?.phone_key);
      if (!key) return res.status(400).json({ error: 'Geçersiz telefon.' });
      const groups = await loadScopedGroups(scope);
      const group = groups.get(key);
      if (!group) {
        return res.status(404).json({
          error: scope.isCoach
            ? 'Bu veli sizin öğrencilerinizden birine bağlı değil.'
            : 'Bu telefona bağlı aktif öğrenci yok (ya da sizin kurumunuzda değil).'
        });
      }

      // Veli şifresini kendisi değiştirmişse onu WhatsApp'tan geri gönderemeyiz: yeni geçici şifre.
      const { data: acc } = await supabaseAdmin
        .from('parent_accounts')
        .select('must_change_password')
        .eq('phone_key', key)
        .maybeSingle();
      const reset = req.body?.reset === true || (acc && acc.must_change_password === false);

      const { user, password } = await ensureParentAccount({
        phoneKey: key,
        parentName: group.parentName,
        institutionId: group.institutionId,
        createdBy: scope.actor.sub,
        resetPassword: reset
      });
      if (user.is_active === false) {
        return res.status(400).json({ error: 'Veli hesabı pasif. Önce aktif yapın.' });
      }
      const instNames = await loadInstitutionNames([group.institutionId]);
      const text = buildParentCredentialsMessage({
        parentName: group.parentName,
        studentNames: group.students.map((s) => s.name),
        phoneKey: key,
        password,
        loginUrl: loginUrlFrom(req),
        institutionName: instNames.get(String(group.institutionId)) || ''
      });
      const sent = await sendParentWhatsApp({
        phoneKey: key,
        text,
        institutionId: group.institutionId,
        actorSub: scope.actor.sub,
        coachIds: group.students.map((st) => st.coach_id)
      });
      const sendErr = sent?.ok ? null : humanizeParentSendError(sent?.error);
      await recordCredentialsSend(user.id, { ok: Boolean(sent?.ok), error: sendErr });
      return res.status(200).json({
        ok: Boolean(sent?.ok),
        skipped: Boolean(sent?.skipped),
        error: sendErr,
        via_coach: sent?.via_coach || null,
        via_super_admin: Boolean(sent?.ok && sent?.via_super_admin),
        phone_key: key
      });
    }

    if (req.method === 'POST' && op === 'set_active') {
      requireAdminScope(scope);
      const key = parentPhoneKey(req.body?.phone_key);
      if (!key) return res.status(400).json({ error: 'Geçersiz telefon.' });
      const groups = await loadScopedGroups(scope);
      if (!groups.has(key)) return res.status(404).json({ error: 'Veli bulunamadı.' });
      const { data: acc } = await supabaseAdmin.from('parent_accounts').select('user_id').eq('phone_key', key).maybeSingle();
      if (!acc?.user_id) return res.status(404).json({ error: 'Veli hesabı henüz açılmamış.' });
      const { error } = await supabaseAdmin
        .from('users')
        .update({ is_active: req.body?.active === true, updated_at: new Date().toISOString() })
        .eq('id', acc.user_id)
        .eq('role', 'parent');
      if (error) throw error;
      return res.status(200).json({ ok: true });
    }

    if (req.method === 'GET' && op === 'requests') {
      requireAdminScope(scope);
      let q = supabaseAdmin
        .from('parent_requests')
        .select('id, parent_user_id, student_id, institution_id, category, message, status, admin_reply, replied_by, replied_at, created_at')
        .order('created_at', { ascending: false })
        .limit(500);
      if (scope.institutionId) q = q.eq('institution_id', scope.institutionId);
      const status = String(req.query?.status || '').trim();
      if (status && PARENT_REQUEST_STATUSES.includes(status)) q = q.eq('status', status);
      const { data, error } = await q;
      if (error) throw error;
      const list = data || [];
      const userIds = [...new Set(list.flatMap((r) => [r.parent_user_id, r.replied_by]).filter(Boolean))];
      const studentIds = [...new Set(list.map((r) => r.student_id).filter(Boolean))];
      const [{ data: us }, { data: st }] = await Promise.all([
        userIds.length ? supabaseAdmin.from('users').select('id, name, phone').in('id', userIds) : Promise.resolve({ data: [] }),
        studentIds.length
          ? supabaseAdmin.from('students').select('id, name, class_level').in('id', studentIds)
          : Promise.resolve({ data: [] })
      ]);
      const uMap = new Map((us || []).map((u) => [u.id, u]));
      const sMap = new Map((st || []).map((s) => [s.id, s]));
      return res.status(200).json({
        data: list.map((r) => ({
          ...r,
          parent_name: uMap.get(r.parent_user_id)?.name || '',
          parent_phone: formatPhoneKeyTr(parentPhoneKey(uMap.get(r.parent_user_id)?.phone) || ''),
          student_name: sMap.get(r.student_id)?.name || '',
          student_class: sMap.get(r.student_id)?.class_level || '',
          replied_by_name: r.replied_by ? uMap.get(r.replied_by)?.name || '' : ''
        }))
      });
    }

    if (req.method === 'POST' && op === 'request_update') {
      requireAdminScope(scope);
      const id = String(req.body?.id || '').trim();
      if (!id) return res.status(400).json({ error: 'id gerekli' });
      const { data: row, error: rErr } = await supabaseAdmin.from('parent_requests').select('*').eq('id', id).maybeSingle();
      if (rErr) throw rErr;
      if (!row) return res.status(404).json({ error: 'Talep bulunamadı.' });
      if (scope.institutionId && String(row.institution_id || '') !== scope.institutionId) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const now = new Date().toISOString();
      const patch = { updated_at: now };
      const reply = req.body?.reply !== undefined ? String(req.body.reply || '').trim() : undefined;
      if (reply !== undefined) {
        patch.admin_reply = reply || null;
        if (reply) {
          patch.replied_by = scope.actor.sub;
          patch.replied_at = now;
          patch.status = 'answered';
        }
      }
      const status = String(req.body?.status || '').trim();
      if (status) {
        if (!PARENT_REQUEST_STATUSES.includes(status)) return res.status(400).json({ error: 'Geçersiz durum.' });
        patch.status = status;
      }
      const { data, error } = await supabaseAdmin.from('parent_requests').update(patch).eq('id', id).select().single();
      if (error) throw error;

      let notify = null;
      if (reply && req.body?.notify === true) {
        const { data: parent } = await supabaseAdmin
          .from('users')
          .select('id, name, phone')
          .eq('id', row.parent_user_id)
          .maybeSingle();
        const key = parentPhoneKey(parent?.phone);
        if (key) {
          let coachIds = [];
          if (row.student_id) {
            const { data: st } = await supabaseAdmin.from('students').select('coach_id').eq('id', row.student_id).maybeSingle();
            if (st?.coach_id) coachIds = [st.coach_id];
          }
          const sent = await sendParentWhatsApp({
            phoneKey: key,
            text: buildParentRequestReplyMessage({ parentName: parent?.name, reply, loginUrl: loginUrlFrom(req) }),
            institutionId: row.institution_id,
            actorSub: scope.actor.sub,
            coachIds
          });
          notify = { ok: Boolean(sent?.ok), error: sent?.ok ? null : humanizeParentSendError(sent?.error) };
        } else {
          notify = { ok: false, error: 'Veli telefonu yok.' };
        }
      }
      return res.status(200).json({ data, notify });
    }

    return res.status(400).json({ error: 'unknown_op' });
  } catch (e) {
    console.error('[parent-admin]', errorMessage(e));
    return sendError(res, e);
  }
}
