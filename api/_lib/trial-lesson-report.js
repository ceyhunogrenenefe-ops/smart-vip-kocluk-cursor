/**
 * Deneme dersi (misafir öğrenci) takibi.
 *
 * Kullanıcı Yönetimi'nde kaydı "Deneme dersi" (students.enrollment_status = 'trial')
 * olan öğrenci bir sınıfa atanınca:
 *  - öğretmen dersi açarken ve yoklamada bu öğrenciler "Deneme dersi" olarak işaretlenir,
 *  - öğretmen yoklama alınca katılım durumu WhatsApp gateway ile
 *    öğrencinin koçuna + kurum yöneticilerine + süper yöneticilere rapor edilir.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { normalizePhoneToE164 } from './phone-whatsapp.js';

export const TRIAL_LESSON_REPORT_KIND = 'trial_lesson_report';
export const TRIAL_LABEL = 'Deneme dersi';

const ADMIN_ROLES = ['super_admin', 'admin'];

export function isTrialStatus(value) {
  return String(value || '').trim().toLowerCase() === 'trial';
}

function userRoles(u) {
  const set = new Set();
  if (u?.role) set.add(String(u.role).toLowerCase());
  if (Array.isArray(u?.roles)) for (const r of u.roles) if (r) set.add(String(r).toLowerCase());
  return [...set];
}

/** Öğrenci kimliklerinden deneme dersindekiler: id → { name, coach_id, institution_id } */
export async function loadTrialStudents(studentIds) {
  const ids = [...new Set((studentIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
  const out = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabaseAdmin
      .from('students')
      .select('id, name, coach_id, institution_id, enrollment_status, deleted_at')
      .in('id', ids.slice(i, i + 200));
    if (error) {
      // Eski şemada enrollment_status yoksa deneme takibi devre dışı kalır
      if (/enrollment_status/i.test(error.message || '')) return out;
      throw error;
    }
    for (const r of data || []) {
      if (r.deleted_at || !isTrialStatus(r.enrollment_status)) continue;
      out.set(String(r.id), {
        name: String(r.name || '').trim() || 'Öğrenci',
        coach_id: r.coach_id ? String(r.coach_id) : null,
        institution_id: r.institution_id ? String(r.institution_id) : null
      });
    }
  }
  return out;
}

const STATUS_TEXT = {
  present: 'Katıldı',
  late: 'Geç katıldı',
  absent: 'Katılmadı',
  excused: 'İzinli'
};

/** Saf: rapor metni */
export function formatTrialLessonReport({ className, lessonName, teacherName, lessonDateTime, items }) {
  const icon = { present: '✅', late: '⏰', absent: '❌', excused: '🟡' };
  const lines = [
    '🧪 *Deneme dersi yoklama raporu*',
    '',
    `Sınıf: ${className || '-'}`,
    `Ders: ${lessonName || '-'}`,
    `Öğretmen: ${teacherName || '-'}`,
    `Tarih: ${lessonDateTime || '-'}`,
    ''
  ];
  for (const it of items) {
    const st = STATUS_TEXT[it.status] || it.status;
    const coach = it.coach_name ? ` (Koç: ${it.coach_name})` : '';
    lines.push(`${icon[it.status] || '•'} ${it.name}: *${st}*${coach}`);
  }
  const came = items.filter((i) => i.status === 'present' || i.status === 'late').length;
  lines.push('', `Toplam ${items.length} deneme öğrencisi · ${came} katıldı · ${items.length - came} katılmadı`);
  return lines.join('\n');
}

/**
 * Saf: hangi deneme öğrencilerinin durumu değişti / ilk kez işaretlendi?
 * Rapor yalnız bunlardan biri varsa gönderilir (her "Kaydet"te tekrar gitmesin).
 */
export function trialRowsNeedingReport(priorByStudent, prepared, trialIds) {
  return (prepared || []).some((r) => {
    const sid = String(r.student_id);
    if (!trialIds.has(sid)) return false;
    const prev = priorByStudent?.get?.(sid);
    return !prev || String(prev.status || '') !== String(r.status || '');
  });
}

async function loadAdminRecipients(institutionId) {
  let q = supabaseAdmin.from('users').select('id, name, email, phone, role, roles, institution_id, is_active');
  q = institutionId ? q.or(`institution_id.eq.${institutionId},role.eq.super_admin`) : q.eq('role', 'super_admin');
  const { data, error } = await q.limit(500);
  if (error) throw error;
  const out = [];
  for (const u of data || []) {
    if (u.is_active === false) continue;
    const roles = userRoles(u);
    const isSuper = roles.includes('super_admin');
    if (!roles.some((r) => ADMIN_ROLES.includes(r))) continue;
    // Kurum yöneticisi yalnız kendi kurumunun raporunu alır; süper yönetici hepsini
    if (!isSuper && String(u.institution_id || '') !== String(institutionId || '')) continue;
    out.push({ role: isSuper ? 'super_admin' : 'admin', name: u.name || u.email || '', phone: u.phone });
  }
  return out;
}

async function loadCoaches(coachIds) {
  const ids = [...new Set(coachIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('coaches').select('id, name, phone').in('id', ids);
  if (error) throw error;
  return new Map((data || []).map((c) => [String(c.id), c]));
}

/**
 * Yoklama sonrası deneme öğrencisi raporu.
 * @returns {{ ok: boolean, sent: number, failed: number, skipped?: string, recipients?: object[] }}
 */
export async function sendTrialLessonReport({ session, className, teacherName, rows, trialStudents, institutionId }) {
  const trialRows = (rows || []).filter((r) => trialStudents.has(String(r.student_id)));
  if (!trialRows.length) return { ok: true, sent: 0, failed: 0, skipped: 'no_trial_students' };

  const coaches = await loadCoaches(trialRows.map((r) => trialStudents.get(String(r.student_id))?.coach_id));
  const items = trialRows.map((r) => {
    const info = trialStudents.get(String(r.student_id));
    const coach = info?.coach_id ? coaches.get(info.coach_id) : null;
    return { name: info?.name || r.student_name || 'Öğrenci', status: r.status, coach_name: coach?.name || '' };
  });
  const lessonDateTime = `${session.lesson_date || ''} ${String(session.start_time || '').slice(0, 5)}`.trim();
  const message = formatTrialLessonReport({
    className,
    lessonName: session.subject || 'Ders',
    teacherName,
    lessonDateTime,
    items
  });

  // Alıcılar: deneme öğrencilerinin koçları + kurum yöneticileri + süper yöneticiler (telefon bazında tekil)
  const recipients = [];
  for (const c of coaches.values()) recipients.push({ role: 'coach', name: c.name || 'Koç', phone: c.phone });
  recipients.push(...(await loadAdminRecipients(institutionId)));
  const seen = new Set();
  const unique = [];
  for (const r of recipients) {
    const e164 = normalizePhoneToE164(r.phone);
    if (!e164 || seen.has(e164)) continue;
    seen.add(e164);
    unique.push({ ...r, phone: e164 });
  }
  if (!unique.length) return { ok: false, sent: 0, failed: 0, skipped: 'no_recipient_phone' };

  const { sendGatewayTextMessage } = await import('./whatsapp-gateway-send.js');
  const { insertWhatsAppAutomationLog } = await import('./message-log.js');
  const logDate = String(session.lesson_date || '').slice(0, 10) || undefined;
  const results = await Promise.all(
    unique.map(async (r) => {
      let res;
      try {
        res = await Promise.race([
          sendGatewayTextMessage({ phone: r.phone, message, allowSharedFallback: true }),
          new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: 'zaman aşımı' }), 20000))
        ]);
      } catch (e) {
        res = { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      const ok = Boolean(res?.ok);
      await insertWhatsAppAutomationLog({
        studentId: null,
        relatedId: session.id,
        kind: TRIAL_LESSON_REPORT_KIND,
        message,
        status: ok ? 'sent' : 'failed',
        error: ok ? null : res?.error || 'send_failed',
        phone: r.phone,
        logDate
      });
      return { role: r.role, name: r.name, ok, error: ok ? null : res?.error || 'Gönderilemedi' };
    })
  );
  const sent = results.filter((x) => x.ok).length;
  return { ok: sent > 0, sent, failed: results.length - sent, recipients: results };
}
