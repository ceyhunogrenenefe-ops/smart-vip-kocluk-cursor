/**
 * Veli paneli — veritabanı işlemleri (sunucu / service role).
 */
import { supabaseAdmin } from './supabase-admin.js';
import { withDbTimeout } from './db-timeout.js';
import {
  parentPhoneKey,
  groupStudentsByParentPhone,
  parentUserIdForPhoneKey,
  parentInternalEmail,
  generateParentPassword
} from './parent-portal-core.js';

const STUDENT_COLUMNS = 'id, name, class_level, branch, school, parent_name, parent_phone, institution_id, coach_id, deleted_at';

/** Supabase 1000 satır sınırı için sayfalı okuma. */
async function fetchAll(build, label) {
  const out = [];
  const size = 1000;
  for (let from = 0; from < 50000; from += size) {
    const { data, error } = await withDbTimeout(build().range(from, from + size - 1), 12000, label);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < size) break;
  }
  return out;
}

/** Arşivde olmayan, veli telefonu dolu öğrenciler (isteğe bağlı kurum filtresi). */
export async function loadStudentsWithParentPhone(institutionId = null) {
  return fetchAll(() => {
    let q = supabaseAdmin
      .from('students')
      .select(STUDENT_COLUMNS)
      .is('deleted_at', null)
      .not('parent_phone', 'is', null)
      .order('id');
    if (institutionId) q = q.eq('institution_id', institutionId);
    return q;
  }, 'parent_students');
}

/** Arşivde olmayan tüm öğrenciler (veli telefonu eksik/hatalı olanları listelemek için). */
export async function loadActiveStudents(institutionId = null) {
  return fetchAll(() => {
    let q = supabaseAdmin.from('students').select(STUDENT_COLUMNS).is('deleted_at', null).order('id');
    if (institutionId) q = q.eq('institution_id', institutionId);
    return q;
  }, 'parent_active_students');
}

/** Bu telefona bağlı aktif çocuklar (kardeşler dahil). */
export async function loadChildrenForPhoneKey(phoneKey) {
  const all = await loadStudentsWithParentPhone(null);
  const group = groupStudentsByParentPhone(all).get(phoneKey);
  return group ? group.students : [];
}

/** Veli belirtecinden: etkin veli kaydı + telefonuna bağlı aktif çocuklar. */
export async function loadParentContext(actor) {
  const { data: parent, error } = await supabaseAdmin
    .from('users')
    .select('id, name, phone, role, is_active, institution_id')
    .eq('id', String(actor.sub || ''))
    .maybeSingle();
  if (error) throw error;
  if (!parent || parent.role !== 'parent' || parent.is_active === false) {
    const e = new Error('parent_inactive');
    e.status = 403;
    throw e;
  }
  const { data: acc } = await supabaseAdmin
    .from('parent_accounts')
    .select('phone_key')
    .eq('user_id', parent.id)
    .maybeSingle();
  const phoneKey = acc?.phone_key || parentPhoneKey(parent.phone);
  const children = phoneKey ? await loadChildrenForPhoneKey(phoneKey) : [];
  return { parent, phoneKey, children };
}

const PARENT_USER_COLUMNS =
  'id, name, email, phone, role, password_hash, institution_id, is_active, created_at, last_login_at';

/** Hesap, parent_accounts.phone_key ile bulunur (eski hesapların kimliği parent-5xxxxxxxxx). */
export async function loadParentUserByPhoneKey(phoneKey) {
  const { data: acc, error: accErr } = await withDbTimeout(
    supabaseAdmin.from('parent_accounts').select('user_id').eq('phone_key', phoneKey).maybeSingle(),
    8000,
    'parent_account_lookup'
  );
  if (accErr) throw accErr;
  const userId = acc?.user_id || parentUserIdForPhoneKey(phoneKey);
  const { data, error } = await withDbTimeout(
    supabaseAdmin.from('users').select(PARENT_USER_COLUMNS).eq('id', userId).eq('role', 'parent').maybeSingle(),
    8000,
    'parent_user_lookup'
  );
  if (error) throw error;
  return data || null;
}

export async function loadParentAccountRow(userId) {
  const { data, error } = await supabaseAdmin.from('parent_accounts').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data || null;
}

/**
 * Veli hesabı yoksa oluşturur. Var olan hesabın şifresine dokunmaz (resetPassword verilmedikçe).
 * @returns {Promise<{ user: object, account: object, password: string, created: boolean }>}
 */
export async function ensureParentAccount({ phoneKey, parentName, institutionId, createdBy, resetPassword = false }) {
  const key = parentPhoneKey(phoneKey);
  if (!key) throw new Error('invalid_phone');
  const now = new Date().toISOString();
  let user = await loadParentUserByPhoneKey(key);
  const userId = user?.id || parentUserIdForPhoneKey(key);
  let created = false;
  let password = user?.password_hash || '';

  if (!user) {
    password = generateParentPassword();
    const row = {
      id: userId,
      email: parentInternalEmail(key),
      name: String(parentName || '').trim() || 'Veli',
      phone: `+${key}`,
      role: 'parent',
      roles: ['parent'],
      password_hash: password,
      institution_id: institutionId || null,
      is_active: true,
      created_by: createdBy || null,
      created_at: now,
      updated_at: now
    };
    const { data, error } = await supabaseAdmin.from('users').insert(row).select().single();
    if (error) throw error;
    user = data;
    created = true;
  } else {
    const patch = { updated_at: now };
    if (resetPassword) {
      password = generateParentPassword();
      patch.password_hash = password;
    }
    const nm = String(parentName || '').trim();
    if (nm && (!user.name || user.name === 'Veli')) patch.name = nm;
    if (!user.institution_id && institutionId) patch.institution_id = institutionId;
    const { data, error } = await supabaseAdmin.from('users').update(patch).eq('id', user.id).select().single();
    if (error) throw error;
    user = data;
  }

  let account = await loadParentAccountRow(userId);
  if (!account) {
    const { data, error } = await supabaseAdmin
      .from('parent_accounts')
      .insert({ user_id: userId, phone_key: key, must_change_password: true, created_by: createdBy || null })
      .select()
      .single();
    if (error) throw error;
    account = data;
  } else if (resetPassword) {
    const { data, error } = await supabaseAdmin
      .from('parent_accounts')
      .update({ must_change_password: true, updated_at: now })
      .eq('user_id', userId)
      .select()
      .single();
    if (error) throw error;
    account = data;
  }

  return { user, account, password, created };
}

export async function recordCredentialsSend(userId, { ok, error }) {
  const now = new Date().toISOString();
  const patch = {
    credentials_send_status: ok ? 'sent' : 'failed',
    credentials_send_error: ok ? null : String(error || 'gönderilemedi').slice(0, 500),
    updated_at: now
  };
  if (ok) patch.credentials_sent_at = now;
  await supabaseAdmin.from('parent_accounts').update(patch).eq('user_id', userId);
}

export async function loadInstitutionNames(ids) {
  const uniq = [...new Set((ids || []).filter(Boolean).map(String))];
  if (!uniq.length) return new Map();
  const { data } = await supabaseAdmin.from('institutions').select('id, name').in('id', uniq);
  return new Map((data || []).map((r) => [String(r.id), String(r.name || '')]));
}
