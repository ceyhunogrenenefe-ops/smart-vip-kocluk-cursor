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

/* ───────────── Deneme süresi doldu uyarısı ───────────── */

/** Deneme öğrencisi bu kadar FARKLI günde derse katılınca (katıldı / geç) süre dolmuş sayılır */
export const TRIAL_PERIOD_DAYS = 3;
export const TRIAL_PERIOD_KIND = 'trial_period_completed';

function ddmm(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}` : String(iso || '');
}

/** Saf: süresi dolan öğrenciler için tek mesaj */
export function formatTrialPeriodAlert(items, days = TRIAL_PERIOD_DAYS) {
  const lines = [
    '⏳ *Deneme dersi süresi doldu*',
    '',
    `Aşağıdaki deneme öğrencileri ${days} farklı günde derse katıldı. Kayıt kararı bekleniyor:`,
    ''
  ];
  for (const it of items) {
    const cls = it.class_text ? ` · ${it.class_text}` : '';
    const coach = it.coach_name ? ` · Koç: ${it.coach_name}` : '';
    lines.push(`• *${it.name}*${cls}${coach}`);
    lines.push(`  Katıldığı günler (${it.dates.length}): ${it.dates.map(ddmm).join(', ')}`);
  }
  lines.push(
    '',
    'Kullanıcı Yönetimi\'nden öğrencinin kayıt durumunu güncelleyin (Kesin kayıt / Kayıt sildirdi).'
  );
  return lines.join('\n');
}

/** Saf: katılım satırlarından öğrenci → farklı ders günleri (sıralı) */
export function attendedDaysByStudent(attRows, dateBySession) {
  const out = new Map();
  for (const a of attRows || []) {
    const st = String(a.status || '').toLowerCase();
    if (st !== 'present' && st !== 'late') continue;
    const d = dateBySession.get(String(a.session_id));
    if (!d) continue;
    const sid = String(a.student_id);
    const set = out.get(sid) || new Set();
    set.add(String(d).slice(0, 10));
    out.set(sid, set);
  }
  return new Map([...out].map(([k, v]) => [k, [...v].sort()]));
}

async function loadAttendedDays(studentIds) {
  const att = [];
  for (let i = 0; i < studentIds.length; i += 200) {
    const { data, error } = await supabaseAdmin
      .from('class_session_attendance')
      .select('student_id, session_id, status')
      .in('student_id', studentIds.slice(i, i + 200));
    if (error) throw error;
    att.push(...(data || []));
  }
  const sessionIds = [...new Set(att.map((a) => String(a.session_id)))];
  const dateBySession = new Map();
  for (let i = 0; i < sessionIds.length; i += 200) {
    const { data, error } = await supabaseAdmin
      .from('class_sessions')
      .select('id, lesson_date')
      .in('id', sessionIds.slice(i, i + 200));
    if (error) throw error;
    for (const s of data || []) dateBySession.set(String(s.id), s.lesson_date);
  }
  return attendedDaysByStudent(att, dateBySession);
}

async function alreadyAlertedIds(studentIds) {
  const out = new Set();
  for (let i = 0; i < studentIds.length; i += 200) {
    const { data } = await supabaseAdmin
      .from('message_logs')
      .select('student_id')
      .eq('kind', TRIAL_PERIOD_KIND)
      .eq('status', 'sent')
      .in('student_id', studentIds.slice(i, i + 200));
    for (const r of data || []) if (r.student_id) out.add(String(r.student_id));
  }
  return out;
}

/**
 * Deneme süresi dolan (TRIAL_PERIOD_DAYS farklı günde katılan) öğrenciler için
 * kurum yöneticileri + süper yöneticilere WhatsApp uyarısı. Öğrenci başına bir kez.
 * @param {{ studentIds?: string[]|null }} [opts] verilmezse tüm deneme öğrencileri taranır
 */
export async function runTrialPeriodAlerts({ studentIds = null } = {}) {
  let q = supabaseAdmin
    .from('students')
    .select('id, name, class_level, school, coach_id, institution_id, enrollment_status, deleted_at')
    .eq('enrollment_status', 'trial')
    .is('deleted_at', null);
  if (Array.isArray(studentIds)) {
    const ids = [...new Set(studentIds.map(String).filter(Boolean))];
    if (!ids.length) return { checked: 0, due: 0, alerted: 0 };
    q = q.in('id', ids);
  }
  const { data: trials, error } = await q.limit(5000);
  if (error) {
    if (/enrollment_status/i.test(error.message || '')) return { checked: 0, due: 0, alerted: 0 };
    throw error;
  }
  if (!trials?.length) return { checked: 0, due: 0, alerted: 0 };

  const ids = trials.map((t) => String(t.id));
  const [days, alerted] = await Promise.all([loadAttendedDays(ids), alreadyAlertedIds(ids)]);
  const due = trials.filter(
    (t) => !alerted.has(String(t.id)) && (days.get(String(t.id)) || []).length >= TRIAL_PERIOD_DAYS
  );
  if (!due.length) return { checked: trials.length, due: 0, alerted: 0 };

  const coaches = await loadCoaches(due.map((t) => (t.coach_id ? String(t.coach_id) : null)));
  const byInst = new Map();
  for (const t of due) {
    const key = String(t.institution_id || '');
    const arr = byInst.get(key) || [];
    const lv = String(t.class_level || '').trim();
    const br = String(t.school || '').trim().toLocaleUpperCase('tr-TR');
    arr.push({
      id: String(t.id),
      name: String(t.name || '').trim() || 'Öğrenci',
      class_text: [/^\d+$/.test(lv) ? `${lv}. sınıf` : lv, br].filter(Boolean).join(' / '),
      coach_name: t.coach_id ? coaches.get(String(t.coach_id))?.name || '' : '',
      dates: days.get(String(t.id)) || []
    });
    byInst.set(key, arr);
  }

  const { sendGatewayTextMessage } = await import('./whatsapp-gateway-send.js');
  const { insertWhatsAppAutomationLog } = await import('./message-log.js');
  let alertedCount = 0;
  const details = [];
  for (const [inst, items] of byInst) {
    const message = formatTrialPeriodAlert(items);
    const seen = new Set();
    const recipients = [];
    for (const r of await loadAdminRecipients(inst || null)) {
      const e164 = normalizePhoneToE164(r.phone);
      if (!e164 || seen.has(e164)) continue;
      seen.add(e164);
      recipients.push({ ...r, phone: e164 });
    }
    let anyOk = false;
    const sendResults = await Promise.all(
      recipients.map(async (r) => {
        let res;
        try {
          res = await Promise.race([
            sendGatewayTextMessage({ phone: r.phone, message, allowSharedFallback: true }),
            new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: 'zaman aşımı' }), 20000))
          ]);
        } catch (e) {
          res = { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
        if (res?.ok) anyOk = true;
        return { role: r.role, phone: r.phone, ok: Boolean(res?.ok), error: res?.ok ? null : res?.error || 'send_failed' };
      })
    );
    // Öğrenci başına log: en az bir yöneticiye ulaştıysa 'sent' → bir daha gönderilmez
    for (const it of items) {
      await insertWhatsAppAutomationLog({
        studentId: it.id,
        kind: TRIAL_PERIOD_KIND,
        message,
        status: anyOk ? 'sent' : 'failed',
        error: anyOk ? null : recipients.length ? 'Hiçbir yöneticiye gönderilemedi' : 'Yönetici telefonu yok',
        phone: sendResults.find((x) => x.ok)?.phone || null
      });
    }
    if (anyOk) alertedCount += items.length;
    details.push({ institution_id: inst || null, students: items.map((i) => i.name), recipients: sendResults });
  }
  return { checked: trials.length, due: due.length, alerted: alertedCount, details };
}

/* ---------- Kullanıcı Yönetimi: deneme dersi katılım özeti ---------- */

/**
 * Deneme öğrencisi başına yoklama özeti.
 * rows: class_session_attendance satırları; sessionsById: id → { lesson_date, start_time }
 * Dönüş: student_id → { attended, missed, excused, last_status, last_date }
 * "attended" = present/late, "missed" = absent. Yoklaması olmayan öğrenci listede yer almaz.
 */
export function summarizeTrialAttendance(rows, sessionsById) {
  const out = new Map();
  const when = (r) => {
    const s = sessionsById?.get(String(r.session_id));
    const d = String(s?.lesson_date || '').slice(0, 10);
    const t = String(s?.start_time || '').slice(0, 8);
    return d ? `${d}T${t || '00:00:00'}` : String(r.marked_at || '');
  };
  for (const r of rows || []) {
    const sid = String(r?.student_id || '').trim();
    const status = String(r?.status || '').trim().toLowerCase();
    if (!sid || !status) continue;
    const cur = out.get(sid) || { attended: 0, missed: 0, excused: 0, last_status: null, last_date: null, _k: '' };
    if (status === 'present' || status === 'late') cur.attended += 1;
    else if (status === 'absent') cur.missed += 1;
    else if (status === 'excused') cur.excused += 1;
    const k = when(r);
    if (!cur._k || k > cur._k) {
      cur._k = k;
      cur.last_status = status;
      cur.last_date = k ? k.slice(0, 10) : null;
    }
    out.set(sid, cur);
  }
  for (const v of out.values()) delete v._k;
  return out;
}

/** Kurumun deneme dersi öğrencileri ve yoklama özetleri (Kullanıcı Yönetimi süzgeci için). */
export async function loadTrialAttendanceSummary(institutionId) {
  const inst = String(institutionId || '').trim();
  if (!inst) return [];
  const { data: studs, error } = await supabaseAdmin
    .from('students')
    .select('id, enrollment_status, deleted_at')
    .eq('institution_id', inst)
    .eq('enrollment_status', 'trial');
  if (error) {
    if (/enrollment_status/i.test(error.message || '')) return [];
    throw error;
  }
  const ids = (studs || []).filter((s) => !s.deleted_at).map((s) => String(s.id));
  if (!ids.length) return [];
  const rows = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error: aErr } = await supabaseAdmin
      .from('class_session_attendance')
      .select('session_id, student_id, status, marked_at')
      .in('student_id', ids.slice(i, i + 200));
    if (aErr) throw aErr;
    rows.push(...(data || []));
  }
  const sessionIds = [...new Set(rows.map((r) => String(r.session_id || '')).filter(Boolean))];
  const sessionsById = new Map();
  for (let i = 0; i < sessionIds.length; i += 200) {
    const { data, error: sErr } = await supabaseAdmin
      .from('class_sessions')
      .select('id, lesson_date, start_time')
      .in('id', sessionIds.slice(i, i + 200));
    if (sErr) throw sErr;
    for (const s of data || []) sessionsById.set(String(s.id), s);
  }
  const summary = summarizeTrialAttendance(rows, sessionsById);
  return ids.map((id) => ({
    student_id: id,
    ...(summary.get(id) || { attended: 0, missed: 0, excused: 0, last_status: null, last_date: null })
  }));
}
