import { requireAuthenticatedActor } from '../api/_lib/auth.js';
import { enrichMeetingRowsJoinLink, resolveBbbMeetingDurationMinutes, resolveBbbRecordingPlaybackForSessionRow, listBbbRecordingsBetween, ensureBbbRecordingPublishedAndReady, isBbbRecordingMediaReady, extractBbbRecordIdFromPlaybackUrl, buildBbbPresentationPlaybackUrl } from '../api/_lib/bbb.js';
import { resolveBbbOrManualMeetingLink } from '../api/_lib/resolve-bbb-meeting-link.js';
import { detectPlatform } from '../api/_lib/detect-meeting-platform.js';
import { enrichStudentActor } from '../api/_lib/enrich-student-actor.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { normalizePhoneToE164 } from '../api/_lib/phone-whatsapp.js';
import { metaWhatsAppConfigured } from '../api/_lib/meta-whatsapp.js';
import { sendAutomatedWhatsApp } from '../api/_lib/whatsapp-outbound.js';
import { syncClassSessionsScheduledToCompleted } from '../api/_lib/class-sessions-sync.js';
import { refreshTeacherCompletedLessonCount } from '../api/_lib/teacher-reviews.js';
import { handleLivePresenceRequest } from '../api/_lib/live-presence-api.js';
import { resolveStudentRowForUser } from '../api/_lib/resolve-student-id.js';
import {
  buildAttendanceReport,
  getVisibleStudentIdSet,
  getInstitutionStudentIds,
  loadInstitutionClassIdSet,
  resolveInstitutionClassIds
} from '../api/_lib/attendance-report-query.js';
import { sendMetaTextMessage } from '../api/_lib/meta-whatsapp.js';
import {
  normalizeAttendanceStatus,
  normalizeCameraStatus,
  buildAttendanceNotifyText
} from '../api/_lib/attendance-notice-templates.js';
import {
  sendAbsentNoticeForStudent,
  sendLateArrivalUpdateForStudent,
  sendCameraOffNoticeForStudent,
  sendCoachLessonAttendanceSummary,
  sendCoachLateArrivalDelta,
  resolveTeacherName
} from '../api/_lib/class-attendance-notify.js';
import {
  buildAttendanceSummary,
  coachSummaryShouldRefresh,
  computeAttendanceNotifyPlan
} from '../api/_lib/attendance-summary.js';
import { isUuid } from '../api/_lib/uuid.js';
import { fillMissingStudentInstitution } from '../api/_lib/student-institution-heal.js';
import { randomUUID } from 'crypto';
import {
  clearClassWeeklySchedule,
  clearTargetGroupClassSchedules
} from '../api/_lib/clear-class-weekly-schedule.js';
import { CLEAR_SCHEDULE_CLASS_KEYS } from '../api/_lib/clear-group-class-targets.js';

function resolveScopedInstitutionId(queryInstitutionId, actorInstitutionId) {
  const scoped = String(queryInstitutionId || '').trim();
  if (scoped && isUuid(scoped)) return scoped;
  const actorInst = String(actorInstitutionId || '').trim();
  if (actorInst && isUuid(actorInst)) return actorInst;
  return null;
}
import {
  loadClassLessonReminderTemplate,
  validateClassLessonReminderTemplate,
  sendClassLessonReminderForSession,
  markClassSessionReminderSent
} from '../api/_lib/class-lesson-reminder-send.js';
import { shouldSkipClassLessonReminder } from '../api/_lib/class-lesson-reminder-logic.js';
import { normalizedUserRolesFromDb } from '../api/_lib/user-roles-fetch.js';
import { checkMembershipTarget } from '../api/_lib/edu-programs.js';
import {
  buildClassStudentSubjectMap,
  filterStudentIdsForClassSubject,
  loadClassStudentSubjectRows,
  studentHasClassSubject,
  syncInstitutionStudentSubjectsFromPlans,
  patchBulkClassStudentSubjects
} from '../api/_lib/class-student-subjects.js';
import { buildClassSessionAttendanceRoster } from '../api/_lib/class-session-attendance-roster.js';
import { loadCoachSummaryFullRows } from '../api/_lib/coach-summary-full-rows.js';
import {
  loadTrialStudents,
  sendTrialLessonReport,
  runTrialPeriodAlerts,
  trialRowsNeedingReport,
  loadTrialAttendanceSummary,
  TRIAL_LABEL
} from '../api/_lib/trial-lesson-report.js';
import {
  insertOneOptionalModerator,
  insertManyOptionalModerator
} from '../api/_lib/supabase-optional-moderator.js';
import {
  ensureClassSessionsForClassInRange,
  backfillClassSessionMeetingLinksInRange,
  backfillClassWeeklySlotMeetingLinks,
  backfillClassSessionInstitutionId
} from '../api/_lib/class-sessions-from-slots.js';
import { handleBbbJoinGet, handleBbbRecordingGet, patchRowMeetingLinks, patchRowRecordingLink } from '../api/_lib/bbb-join-handler.js';
import { createGuestJoinShareLink } from '../api/_lib/bbb-guest-join-core.js';
import {
  resolveConsecutiveClassBbbReuse,
  syncConsecutivePeerMeetingLinks,
  backfillScheduledConsecutiveBbbAlignment
} from '../api/_lib/consecutive-class-bbb-reuse.js';
import { nextConsecutiveLesson, shouldShowRecordNotice } from '../api/_lib/lesson-record-notice.js';
import {
  resolveClassSessionBbbReuse,
  backfillCombinedClassBbbAlignment
} from '../api/_lib/combined-class-bbb-reuse.js';
import { buildBbbAttendeeJoinUrl, buildStaffBbbJoinUrl, parseBbbJoinCredentials, parseBbbMeetingIdFromJoinUrl, parseBbbPasswordFromJoinUrl, resolveLiveBbbAttendeeCredentials } from '../api/_lib/bbb.js';
import { pollBbbPresenceForSession, applyAutoAttendanceForClassSession, mergeSeenNames } from '../api/_lib/bbb-attendance.js';
import { fetchLiveAttendees } from '../api/_lib/live-attendance-source.js';
import { buildLiveAttendanceDraft } from '../api/_lib/live-attendance-draft.js';
import { listGuestsForSession } from '../api/_lib/class-session-guest-store.js';
import { isBbbAutoAttendanceEnabled } from '../api/_lib/bbb-auto-attendance-enabled.js';
import { applyEarlyBbbAbsentCheck } from '../api/_lib/bbb-early-absent.js';
import {
  completedSessionMinutes,
  sessionLessonUnits40,
  roundUnits,
  GROUP_LESSON_UNIT_MINUTES
} from '../api/_lib/class-lesson-payment-units.js';
import { isSolutionLessonSubject } from '../api/_lib/solution-appointments-core.js';
import {
  findBlockingTeacherRow,
  slotFreedByCancelledSession,
  slotReplacedBySessionOnDate,
  teacherRowBlocksNewLesson
} from '../api/_lib/teacher-time-conflict.js';
import { listScheduledSessionBatchPeers } from '../api/_lib/class-session-batch-peers.js';
import { ensureClassTeacherLink, getTeacherPanelClassIds } from '../api/_lib/teacher-class-scope.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import {
  primary4567ZoomIfApplicable,
  isManualExternalMeetingLink
} from '../api/_lib/primary-4567-zoom.js';
import {
  applyLgs8DinSharedJoinContext,
  lgs8DinSharedMeetingFields,
  lgs8DinSharedMeetingKeyPrefix
} from '../api/_lib/lgs8-din-shared-bbb.js';

function parseBody(req) {
  const b = req.body;
  if (b && typeof b === 'object') return b;
  if (typeof b === 'string') {
    try {
      return JSON.parse(b || '{}');
    } catch {
      return {};
    }
  }
  return {};
}

function normalizeRole(role) {
  return String(role || '')
    .toLowerCase()
    .trim();
}

async function teacherDisplayName(teacherId) {
  if (!teacherId) return 'Öğretmen';
  const { data } = await supabaseAdmin.from('users').select('name,email').eq('id', teacherId).maybeSingle();
  return data?.name || data?.email || 'Öğretmen';
}

/** Manuel link yoksa BBB (Online Görüşmeler ile aynı API ayarları). */
async function resolveClassMeetingLinkFromRequest({
  manualLink,
  subject,
  className,
  classLevel,
  teacherId,
  durationMinutes,
  meetingKeyPrefix,
  lessonDate,
  dayOfWeek,
  startTime
}) {
  const zoom = isManualExternalMeetingLink(manualLink)
    ? null
    : primary4567ZoomIfApplicable({ subject, className, classLevel });
  if (zoom) {
    return {
      ok: true,
      meetingLink: zoom,
      meetingLinkModerator: null,
      platform: 'zoom',
      autoBbb: null
    };
  }
  const din = lgs8DinSharedMeetingFields({
    subject,
    className,
    classLevel,
    lessonDate,
    dayOfWeek,
    startTime
  });
  const resolved = await resolveBbbOrManualMeetingLink({
    manualLink,
    meetingName: `${subject} — ${className || 'Grup dersi'}`,
    attendeeName: 'Öğrenci',
    moderatorName: await teacherDisplayName(teacherId),
    durationMinutes,
    meetingKeyPrefix: din?.meetingKeyPrefix || meetingKeyPrefix
  });
  if (resolved?.ok && din && !String(manualLink || '').trim()) {
    resolved.bbbMeetingId = din.bbbMeetingId;
  }
  return resolved;
}

/** Öğrenci gibi /api/users erişemeyen roller için slot/oturum satırlarına öğretmen adı ekler */
async function attachTeacherNameField(rows, idKey = 'teacher_id') {
  const list = Array.isArray(rows) ? rows : [];
  const ids = [...new Set(list.map((r) => String(r[idKey] || '').trim()).filter(Boolean))];
  if (!ids.length) return list;
  const { data: users, error } = await supabaseAdmin.from('users').select('id,name,email').in('id', ids);
  if (error) return list;
  const map = {};
  for (const u of users || []) {
    map[String(u.id)] = String(u.name || u.email || u.id || '').trim();
  }
  return list.map((r) => {
    const tid = String(r[idKey] || '').trim();
    return { ...r, teacher_name: map[tid] || tid || '' };
  });
}

function isAdminRole(role) {
  const r = normalizeRole(role);
  return r === 'admin' || r === 'super_admin' || r === 'coach';
}

/**
 * Grup sınıfını / haftalık ders bloğunu silme yetkisi: YALNIZ admin ve süper admin.
 *
 * isAdminRole koçu da yönetici sayıyor; bir koç sınıfı silince altındaki tüm
 * dersler, yoklamalar ve ödevler cascade ile gidiyordu (11 B vakası). Silme
 * artık ayrı ve dar bir kapıdan geçer; okuma/düzenleme yetkileri değişmedi.
 */
export function canDeleteClass(role, roleTags = []) {
  const r = normalizeRole(role);
  const tags = Array.isArray(roleTags) ? roleTags : [];
  return (
    r === 'admin' ||
    r === 'super_admin' ||
    tags.includes('admin') ||
    tags.includes('super_admin')
  );
}

/** Koç/admin (JWT role veya roles[]): ders eklerken öğretmen seçebilir */
function canAssignAnyClassTeacher(role, roleTags = []) {
  if (isAdminRole(role)) return true;
  const tags = Array.isArray(roleTags) ? roleTags : [];
  return tags.includes('coach') || tags.includes('admin') || tags.includes('super_admin');
}

/**
 * Sınıf listesinde kurum geneli: yönetici her zaman kendi kurumunun tüm sınıflarını görür.
 * Küçük kurumlarda yönetici aynı zamanda koçluk / öğretmenlik yapıyor; ek rol aldığında
 * sınıfların kaybolmaması için yönetici etiketi koç / öğretmen etiketine üstün gelir.
 */
function seesAllInstitutionClasses(role, roleTags = []) {
  const r = normalizeRole(role);
  const tags = Array.isArray(roleTags) ? roleTags : [];
  return (
    r === 'admin' || r === 'super_admin' || tags.includes('admin') || tags.includes('super_admin')
  );
}

function isTeacherRole(role) {
  return normalizeRole(role) === 'teacher';
}

function hhmmss(v, fallback = '09:00:00') {
  const s = String(v || '').trim();
  if (/^\d{2}:\d{2}:\d{2}$/.test(s)) return s;
  if (/^\d{2}:\d{2}$/.test(s)) return `${s}:00`;
  return fallback;
}

function addMinutesToTime(start, minutes) {
  const [h, m] = String(start || '09:00:00')
    .slice(0, 8)
    .split(':')
    .map((x) => Number(x || 0));
  const total = h * 60 + m + Number(minutes || 0);
  const hh = Math.floor(((total % (24 * 60)) + 24 * 60) % (24 * 60) / 60);
  const mm = ((total % 60) + 60) % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
}

function timeOverlap(aStart, aEnd, bStart, bEnd) {
  const A1 = String(aStart || '').slice(0, 8);
  const A2 = String(aEnd || '').slice(0, 8);
  const B1 = String(bStart || '').slice(0, 8);
  const B2 = String(bEnd || '').slice(0, 8);
  return A1 < B2 && A2 > B1;
}

/** Etüt / Deneme / Din / Ödev / Kitap okuma: birden fazla sınıf aynı saatte (ortak Zoom/oda); öğretmen zorunlu değil. */
function isSharedMultiClassSubject(subject) {
  const s = String(subject || '')
    .trim()
    .toLocaleUpperCase('tr-TR');
  if (!s) return false;
  if (s === 'ETÜT' || s.includes('ETUT') || s.includes('ETÜT')) return true;
  if (s.includes('DENEME')) return true;
  if (s.includes('DİN')) return true;
  if (s.includes('ÖDEV') || s.includes('ODEV')) return true;
  if (s.includes('KİTAP') || s.includes('KITAP')) return true;
  return false;
}

/** Etüt dersleri (ETÜT, ETÜT & KİTAP OKUMA ...) öğretmensiz eklenebilir. */
function isEtutSubject(subject) {
  const s = String(subject || '').trim().toLocaleUpperCase('tr-TR');
  return s.includes('ETÜT') || s.includes('ETUT');
}

const GUN_ADI = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

/**
 * Çakışan satırı okunur yaz: "Ceyhun Öğrenenefe bu saatte 11A · Matematik dersinde (10:00–10:40)".
 * Hata olursa genel mesaja düşer.
 */
async function teacherConflictMessage({ teacherId, row, lessonDate = '', weekly = false, dayOfWeek = null }) {
  try {
    const [ad, cls] = await Promise.all([
      teacherDisplayName(teacherId),
      row?.class_id
        ? supabaseAdmin.from('classes').select('name').eq('id', row.class_id).maybeSingle()
        : Promise.resolve({ data: null })
    ]);
    const sinif = cls?.data?.name || 'başka bir sınıf';
    const saat = `${String(row?.start_time || '').slice(0, 5)}–${String(row?.end_time || '').slice(0, 5)}`;
    let zaman = '';
    if (lessonDate) {
      const [y, m, d] = String(lessonDate).split('-');
      const dow = dowFromIsoDate(lessonDate);
      zaman = `${d}.${m}.${y}${dow ? ` ${GUN_ADI[dow]}` : ''}, `;
    } else if (dayOfWeek) {
      zaman = `${GUN_ADI[dayOfWeek] || ''}, `;
    }
    const kaynak = weekly ? ' (haftalık programda)' : '';
    return `Çakışma: ${ad} bu saatte ${sinif} · ${row?.subject || 'ders'} dersinde${kaynak} (${zaman}${saat}).`;
  } catch {
    return 'Aynı öğretmen aynı saatte farklı bir dersi var.';
  }
}

/** yyyy-mm-dd ile gün ekler (UTC gün kökü – saat kayması yok) */
function addDaysIsoDate(dateStr, days) {
  const s = String(dateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map((x) => Number(x));
  const t = Date.UTC(y, m - 1, d) + Number(days) * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Pazartesi=1 … Pazar=7 (ISO uyumlu, UTC tarih) */
function dowFromIsoDate(dateStr) {
  const s = String(dateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map((x) => Number(x));
  const jd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return jd === 0 ? 7 : jd;
}

async function cancelClassSessionsByIds(ids) {
  const list = [...new Set((ids || []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!list.length) return { updated: 0 };
  const { data, error } = await supabaseAdmin
    .from('class_sessions')
    .update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .in('id', list)
    .neq('status', 'cancelled')
    .select('id');
  if (error) throw error;
  return { updated: (data || []).length };
}

async function teacherTimeConflictOnDate({
  teacherId,
  lessonDate,
  start,
  end,
  excludeSessionIds = [],
  subject = '',
  sameClassId = null
}) {
  if (!String(teacherId || '').trim()) return { ok: true };
  if (isSolutionLessonSubject(subject)) return { ok: true };
  if (isSharedMultiClassSubject(subject)) return { ok: true };
  const ex = new Set(excludeSessionIds.map(String));
  const ownClassId = sameClassId ? String(sameClassId).trim() : '';
  const { data: sess, error: sErr } = await supabaseAdmin
    .from('class_sessions')
    .select('id,class_id,subject,start_time,end_time,status')
    .eq('teacher_id', teacherId)
    .eq('lesson_date', lessonDate)
    .neq('status', 'cancelled');
  if (sErr) throw sErr;
  const sessionHit = findBlockingTeacherRow({
    start,
    end,
    subject,
    ownClassId,
    rows: sess || [],
    excludeIds: [...ex]
  });
  if (sessionHit) {
    return {
      ok: false,
      reason: await teacherConflictMessage({ teacherId, row: sessionHit, lessonDate }),
      conflict: sessionHit,
      source: 'session'
    };
  }
  const dow = dowFromIsoDate(lessonDate);
  if (dow == null) return { ok: true };
  const { data: slots, error: slErr } = await supabaseAdmin
    .from('class_weekly_slots')
    .select('id,class_id,subject,start_time,end_time')
    .eq('teacher_id', teacherId)
    .eq('day_of_week', dow);
  if (slErr) throw slErr;
  const slotHits = (slots || []).filter((row) =>
    teacherRowBlocksNewLesson({ start, end, subject, ownClassId }, row)
  );
  if (slotHits.length) {
    /**
     * Şablon o gün ders olduğunu söylüyor ama bu TARİHTEKİ oturum iptal edilmiş ya da
     * başka saate taşınmışsa gerçekte o saatte ders yok; yerine yenisi eklenebilmeli.
     */
    const { data: dayRows, error: dErr } = await supabaseAdmin
      .from('class_sessions')
      .select('id,class_id,teacher_id,start_time,end_time,status,origin_slot_id')
      .eq('lesson_date', lessonDate)
      .in('class_id', [...new Set(slotHits.map((r) => r.class_id).filter(Boolean))]);
    if (dErr) throw dErr;
    const sessionsOnDate = dayRows || [];
    const cancelledRows = sessionsOnDate.filter(
      (r) => String(r.status || '') === 'cancelled' && String(r.teacher_id || '') === String(teacherId)
    );
    const slotHit = slotHits.find(
      (slot) =>
        !slotFreedByCancelledSession({ slot, cancelledRows }) &&
        !slotReplacedBySessionOnDate({ slot, sessionsOnDate })
    );
    if (slotHit) {
      return {
        ok: false,
        reason: await teacherConflictMessage({ teacherId, row: slotHit, lessonDate, weekly: true }),
        conflict: slotHit,
        source: 'weekly'
      };
    }
  }
  return { ok: true };
}

function isPaymentSummaryAdmin(role) {
  const r = normalizeRole(role);
  return r === 'admin' || r === 'super_admin';
}

function buildCompletedSessionsQuery({ from, to, teacherId, classId, role, institutionId, scopedInstitutionId }) {
  let q = supabaseAdmin
    .from('class_sessions')
    .select('id,teacher_id,class_id,start_time,end_time,status,lesson_date,subject')
    .eq('status', 'completed');
  if (from) q = q.gte('lesson_date', from);
  if (to) q = q.lte('lesson_date', to);
  if (teacherId) q = q.eq('teacher_id', teacherId);
  if (classId) q = q.eq('class_id', classId);
  if (role === 'admin' && institutionId) q = q.eq('institution_id', institutionId);
  if (role === 'super_admin' && institutionId && scopedInstitutionId) {
    q = q.eq('institution_id', scopedInstitutionId);
  }
  return q;
}

async function loadTeacherGroupLessonRates(teacherIds) {
  const uniq = [...new Set((teacherIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!uniq.length) return new Map();
  const { data, error } = await supabaseAdmin
    .from('teacher_group_lesson_rates')
    .select('teacher_id,unit_price_tl')
    .in('teacher_id', uniq);
  if (error) {
    if (String(error.message || '').toLowerCase().includes('teacher_group_lesson_rates')) return new Map();
    throw error;
  }
  const map = new Map();
  for (const row of data || []) {
    const price = Number(row.unit_price_tl);
    if (Number.isFinite(price) && price > 0) map.set(String(row.teacher_id), price);
  }
  return map;
}

async function loadTeacherGroupLessonPayouts({ from, to, institutionId }) {
  if (!from || !to) return new Map();
  let q = supabaseAdmin
    .from('teacher_group_lesson_payouts')
    .select('teacher_id,period_from,period_to,amount_tl,paid_at,paid_by')
    .eq('period_from', from)
    .eq('period_to', to);
  if (institutionId) q = q.eq('institution_id', institutionId);
  const { data, error } = await q;
  if (error) {
    if (String(error.message || '').toLowerCase().includes('teacher_group_lesson_payouts')) return new Map();
    throw error;
  }
  const map = new Map();
  for (const row of data || []) {
    map.set(String(row.teacher_id), row);
  }
  return map;
}

const TEACHER_EXTRA_KINDS = new Set(['ders', 'rehberlik', 'ozel_ders', 'soru_cozumu', 'diger']);

async function loadTeacherPaymentExtraItems({ from, to, institutionId, teacherId }) {
  if (!from || !to) return [];
  let q = supabaseAdmin
    .from('teacher_payment_extra_items')
    .select(
      'id,teacher_id,institution_id,period_from,period_to,item_date,kind,label,quantity,unit_price_tl,amount_tl,note,created_by,created_at'
    )
    .eq('period_from', from)
    .eq('period_to', to)
    .order('item_date', { ascending: true })
    .order('created_at', { ascending: true });
  if (institutionId) q = q.eq('institution_id', institutionId);
  if (teacherId) q = q.eq('teacher_id', teacherId);
  const { data, error } = await q;
  if (error) {
    if (String(error.message || '').toLowerCase().includes('teacher_payment_extra_items')) {
      return { items: [], table_missing: true };
    }
    throw error;
  }
  return { items: data || [], table_missing: false };
}

function sumExtrasByTeacher(items) {
  const map = new Map();
  for (const row of items || []) {
    const tid = String(row.teacher_id || '').trim();
    if (!tid) continue;
    const amt = Number(row.amount_tl);
    if (!Number.isFinite(amt)) continue;
    map.set(tid, (map.get(tid) || 0) + amt);
  }
  for (const [k, v] of map.entries()) {
    map.set(k, Math.round(v * 100) / 100);
  }
  return map;
}

/** Eski `classes` şemasında eksik kolon (ör. class_level) nedeniyle oluşan PostgREST hataları */
function isMissingClassesOptionalColumnError(error) {
  const m = String(error?.message || '').toLowerCase();
  return (
    m.includes('schema cache') ||
    m.includes('class_level') ||
    (m.includes('column') && m.includes('does not exist')) ||
    (m.includes('could not find') && m.includes('column'))
  );
}

function mapClassesInsertError(error) {
  const code = error?.code ? String(error.code) : '';
  const msg = String(error?.message || '');
  if (
    code === '23505' ||
    /duplicate key|unique constraint|uq_classes_institution_name|uq_classes_inst_program_level_name/i.test(msg)
  ) {
    return {
      status: 409,
      body: {
        error: 'Bu programda aynı seviyede aynı adlı bir şube/grup zaten var. Farklı bir ad kullanın.',
        code: 'duplicate_class_name'
      }
    };
  }
  return { status: 500, body: { error: msg || 'Sınıf oluşturulamadı.', code: code || undefined } };
}

/** Sınıf/grup → program bağlantısını doğrula (aynı kurum; yeni grupta program aktif olmalı). */
async function validateClassProgram(programId, institutionId, { requireActive }) {
  const { data, error } = await supabaseAdmin
    .from('edu_programs')
    .select('id, institution_id, is_active')
    .eq('id', programId)
    .maybeSingle();
  if (error) {
    if (error.code === '42P01' || /edu_programs/i.test(String(error.message || ''))) {
      return { status: 400, error: 'Programlar tablosu kurulmamış (sql/2026-11-09-edu-programs.sql).' };
    }
    return { status: 500, error: error.message };
  }
  if (!data) return { status: 400, error: 'Program bulunamadı.' };
  if (institutionId && String(data.institution_id) !== String(institutionId)) {
    return { status: 400, error: 'Program bu kuruma ait değil.' };
  }
  if (requireActive && data.is_active === false) {
    return { status: 400, error: 'Pasif programa yeni şube/grup açılamaz.' };
  }
  return null;
}

function hasClassInstitutionAccess(actor, role, roleTags, classInstitutionId) {
  if (normalizeRole(role) === 'super_admin' || (Array.isArray(roleTags) && roleTags.includes('super_admin'))) {
    return true;
  }
  return String(actor.institution_id || '') === String(classInstitutionId || '');
}

async function getManagedClassIds(actor) {
  const role = normalizeRole(actor.role);
  const roleTags = await normalizedUserRolesFromDb(actor.sub);

  const hasAdmin =
    role === 'admin' ||
    role === 'super_admin' ||
    roleTags.includes('admin') ||
    roleTags.includes('super_admin');

  /**
   * Yönetici: sınırsız (kendi kurumunun tümü). Ek olarak koç / öğretmen rolü taşısa da
   * kısıtlanmaz — yönetici kendi kurumunun sınıflarını her zaman görür.
   */
  if (hasAdmin) {
    return null;
  }

  const classIds = new Set();

  /** Öğretmen: yalnızca class_teachers ataması (slot geçmişi tüm kurumu açmasın) */
  if (roleTags.includes('teacher') || isTeacherRole(actor.role)) {
    for (const cid of await getTeacherPanelClassIds(actor.sub)) {
      classIds.add(cid);
    }
  }

  /** Koç: yalnızca kendi öğrencilerinin kayıtlı olduğu sınıflar */
  if (roleTags.includes('coach') || role === 'coach') {
    const cid = actor.coach_id ? String(actor.coach_id).trim() : '';
    if (cid) {
      const { data: studs, error: se } = await supabaseAdmin
        .from('students')
        .select('id')
        .eq('coach_id', cid);
      if (se) throw se;
      const studentIds = [...new Set((studs || []).map((s) => String(s.id).trim()).filter(Boolean))];
      if (studentIds.length) {
        const { data: cs, error: ce } = await supabaseAdmin
          .from('class_students')
          .select('class_id')
          .in('student_id', studentIds);
        if (ce) throw ce;
        for (const row of cs || []) {
          if (row.class_id) classIds.add(row.class_id);
        }
      }
    }
  }

  if (
    roleTags.includes('teacher') ||
    roleTags.includes('coach') ||
    isTeacherRole(actor.role) ||
    role === 'coach'
  ) {
    return [...classIds];
  }

  if (role === 'student' || roleTags.includes('student')) {
    let sid = actor.student_id ? String(actor.student_id).trim() : '';
    if (!sid && actor.sub) {
      const { data: userRow } = await supabaseAdmin
        .from('users')
        .select('email, institution_id')
        .eq('id', actor.sub)
        .maybeSingle();
      const resolved = await resolveStudentRowForUser({
        userId: actor.sub,
        email: userRow?.email,
        institutionId: userRow?.institution_id ?? actor.institution_id ?? null
      });
      if (resolved?.id) sid = String(resolved.id).trim();
    }
    if (!sid) return [];
    const { data, error } = await supabaseAdmin
      .from('class_students')
      .select('class_id')
      .eq('student_id', sid);
    if (error) throw error;
    return (data || []).map((r) => r.class_id).filter(Boolean);
  }
  return [];
}

async function getClassDetails(classId) {
  const [{ data: cls }, { data: teachers }, { data: students }] = await Promise.all([
    supabaseAdmin.from('classes').select('*').eq('id', classId).maybeSingle(),
    supabaseAdmin.from('class_teachers').select('teacher_id').eq('class_id', classId),
    supabaseAdmin.from('class_students').select('student_id').eq('class_id', classId)
  ]);
  return {
    class: cls || null,
    teacher_ids: (teachers || []).map((t) => t.teacher_id),
    student_ids: (students || []).map((s) => s.student_id)
  };
}

async function overlayPrimary4567ZoomOnMeetingRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return rows || [];
  const classIds = [
    ...new Set(rows.map((r) => String(r?.class_id || '').trim()).filter(Boolean))
  ];
  const classMap = new Map();
  if (classIds.length) {
    const { data } = await supabaseAdmin
      .from('classes')
      .select('id,name,class_level')
      .in('id', classIds);
    for (const c of data || []) classMap.set(String(c.id), c);
  }
  return rows.map((row) => {
    // Panelden elle girilmiş Zoom/Meet linki varsa sabit linkle ezme.
    if (isManualExternalMeetingLink(row?.meeting_link)) return row;
    const cls = classMap.get(String(row.class_id || ''));
    const zoom = primary4567ZoomIfApplicable({
      subject: row.subject || row.title,
      className: cls?.name,
      classLevel: cls?.class_level
    });
    if (!zoom) return row;
    return { ...row, meeting_link: zoom, join_link: zoom };
  });
}

async function resolveActorStudentId(actor) {
  let sid = actor.student_id ? String(actor.student_id).trim() : '';
  if (!sid && actor.sub) {
    const { data: userRow } = await supabaseAdmin
      .from('users')
      .select('email, institution_id')
      .eq('id', actor.sub)
      .maybeSingle();
    const resolved = await resolveStudentRowForUser({
      userId: actor.sub,
      email: userRow?.email,
      institutionId: userRow?.institution_id ?? actor.institution_id ?? null
    });
    if (resolved?.id) sid = String(resolved.id).trim();
  }
  return sid;
}

async function filterRowsForStudentEnrollment(actor, role, rows) {
  if (normalizeRole(role) !== 'student') return rows || [];
  const sid = await resolveActorStudentId(actor);
  if (!sid) return [];
  const classIds = [...new Set((rows || []).map((r) => String(r.class_id || '').trim()).filter(Boolean))];
  if (!classIds.length) return [];
  const enrollmentRows = await loadClassStudentSubjectRows(classIds);
  const map = buildClassStudentSubjectMap(enrollmentRows);
  return (rows || []).filter((r) => {
    const classMap = map.get(String(r.class_id || ''));
    const enrolled = classMap?.get(sid);
    return studentHasClassSubject(enrolled, r.subject);
  });
}

async function actorEnrolledInClass(actor, details) {
  const sid = await resolveActorStudentId(actor);
  return Boolean(sid && details.student_ids.includes(sid));
}

async function canManageOrViewClassSessions(actor, role, details) {
  if (isAdminRole(role)) return true;
  const classId = String(details.class?.id || '').trim();
  if (details.teacher_ids.includes(String(actor.sub || ''))) return true;
  if (isTeacherRole(role) && classId) {
    const allowed = await getManagedClassIds(actor);
    if (Array.isArray(allowed) && allowed.includes(classId)) return true;
  }
  if (normalizeRole(role) === 'student') return await actorEnrolledInClass(actor, details);
  return false;
}

async function actorMayAccessClassId(actor, role, classId, roleTags = []) {
  const cid = String(classId || '').trim();
  if (!cid) return false;
  if (seesAllInstitutionClasses(role, roleTags)) return true;
  const allowed = await getManagedClassIds(actor);
  return Array.isArray(allowed) && allowed.includes(cid);
}

async function upsertAttendanceRows(prepared) {
  const { error } = await supabaseAdmin
    .from('class_session_attendance')
    .upsert(prepared, { onConflict: 'session_id,student_id' });
  if (!error) return { error: null };
  const msg = String(error.message || '').toLowerCase();
  if (msg.includes('camera_status')) {
    const stripped = prepared.map(({ camera_status: _c, ...rest }) => rest);
    return supabaseAdmin.from('class_session_attendance').upsert(stripped, { onConflict: 'session_id,student_id' });
  }
  return { error };
}

async function canAccessClassLiveRow(actor, role, row) {
  const details = await getClassDetails(String(row.class_id || ''));
  if (role === 'student') {
    let sid = actor.student_id ? String(actor.student_id).trim() : '';
    if (!sid && actor.sub) {
      const { data: userRow } = await supabaseAdmin
        .from('users')
        .select('email, institution_id')
        .eq('id', actor.sub)
        .maybeSingle();
      const resolved = await resolveStudentRowForUser({
        userId: actor.sub,
        email: userRow?.email,
        institutionId: userRow?.institution_id ?? actor.institution_id ?? null
      });
      if (resolved?.id) sid = String(resolved.id).trim();
    }
    return sid && details.student_ids.includes(sid);
  }
  if (isAdminRole(role)) return true;
  return (
    String(row.teacher_id || '') === String(actor.sub || '') ||
    details.teacher_ids.includes(String(actor.sub || ''))
  );
}

function bbbFieldsFromResolved(resolved) {
  if (!resolved?.bbbMeetingId && !resolved?.bbbAttendeePw) return {};
  return {
    ...(resolved.bbbMeetingId ? { bbb_meeting_id: resolved.bbbMeetingId } : {}),
    ...(resolved.bbbAttendeePw ? { bbb_attendee_pw: resolved.bbbAttendeePw } : {})
  };
}

async function resolveStudentBbbJoinUrl(actor, row, ensured) {
  let sid = actor.student_id ? String(actor.student_id).trim() : '';
  if (!sid && actor.sub) {
    const { data: userRow } = await supabaseAdmin
      .from('users')
      .select('email, institution_id')
      .eq('id', actor.sub)
      .maybeSingle();
    const resolved = await resolveStudentRowForUser({
      userId: actor.sub,
      email: userRow?.email,
      institutionId: userRow?.institution_id ?? actor.institution_id ?? null
    });
    if (resolved?.id) sid = String(resolved.id).trim();
  }
  if (!sid) return null;
  const { data: student } = await supabaseAdmin.from('students').select('name').eq('id', sid).maybeSingle();
  const fullName = String(student?.name || '').trim();
  if (!fullName) return null;

  const { meetingId, attendeePw } = await resolveLiveBbbAttendeeCredentials({ ensured, row });
  if (!meetingId || !attendeePw) return null;

  const stalePw = String(row.bbb_attendee_pw || '').trim();
  const staleMid = String(row.bbb_meeting_id || '').trim();
  if (row.id && attendeePw && (stalePw !== attendeePw || (meetingId && staleMid && staleMid !== meetingId))) {
    try {
      await patchRowMeetingLinks('class_sessions', String(row.id), {
        meeting_link: String(ensured.attendeeLink || row.meeting_link || 'bbb:auto'),
        ...(ensured.moderatorLink ? { meeting_link_moderator: ensured.moderatorLink } : {}),
        bbb_meeting_id: meetingId,
        bbb_attendee_pw: attendeePw
      });
      row.bbb_attendee_pw = attendeePw;
      row.bbb_meeting_id = meetingId;
    } catch {
      /* join akışını kesme */
    }
  }

  return buildBbbAttendeeJoinUrl({ meetingId, attendeePassword: attendeePw, fullName });
}

async function resolveStaffBbbJoinUrl(actor, row, ensured) {
  const actorName = String(actor.name || actor.email || 'Öğretmen').trim().slice(0, 64);
  const meetingId =
    String(row.bbb_meeting_id || ensured.meetingId || '').trim() ||
    parseBbbMeetingIdFromJoinUrl(String(ensured.moderatorLink || row.meeting_link_moderator || '')) ||
    parseBbbMeetingIdFromJoinUrl(String(ensured.attendeeLink || row.meeting_link || '')) ||
    '';
  const modPw =
    String(ensured.moderatorPW || '').trim() ||
    parseBbbPasswordFromJoinUrl(String(ensured.moderatorLink || row.meeting_link_moderator || '')) ||
    '';
  const attendeePw =
    String(ensured.attendeePW || row.bbb_attendee_pw || '').trim() ||
    parseBbbJoinCredentials(String(ensured.attendeeLink || row.meeting_link || ''))?.attendeePassword ||
    '';
  return buildStaffBbbJoinUrl({
    actorName,
    meetingId,
    moderatorPassword: modPw,
    attendeePassword: attendeePw,
    preferModerator: true
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function istanbulTodayYmdForJoin() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
}

/** Haftalık şablon satırı için bugünün (İstanbul) tarihli oturumu varsa onu döndür */
async function findTodaySessionForSlot(slot) {
  if (!slot?.class_id || !slot?.start_time) return null;
  const { data } = await supabaseAdmin
    .from('class_sessions')
    .select('*')
    .eq('class_id', slot.class_id)
    .eq('lesson_date', istanbulTodayYmdForJoin())
    .eq('start_time', slot.start_time)
    .neq('status', 'cancelled')
    .order('updated_at', { ascending: false })
    .limit(1);
  return data?.[0] || null;
}

/**
 * Öğretmen ilk derse girerken: hemen ardından aynı sınıfla dersi varsa onu döndürür
 * («oturumu kapatmayın» uyarısı). Hata olursa null; derse katılımı asla engellemez.
 */
async function resolveNextLessonNotice(actor, row, isSlot) {
  try {
    const todayYmd = istanbulTodayYmdForJoin();
    const session = isSlot ? await findTodaySessionForSlot(row) : row;
    if (!session || !shouldShowRecordNotice({ actorId: actor?.sub, session, todayYmd })) return null;
    const { data, error } = await supabaseAdmin
      .from('class_sessions')
      .select('id,class_id,teacher_id,subject,lesson_date,start_time,end_time,status')
      .eq('class_id', session.class_id)
      .eq('teacher_id', session.teacher_id)
      .eq('lesson_date', todayYmd);
    if (error) return null;
    return nextConsecutiveLesson(data, session);
  } catch {
    return null;
  }
}

async function handleClassLiveBbbJoin(req, res, actor, role) {
  // Mobil öğrenci takvimi şablon satırlarını "slot-<uuid>" kimliğiyle gönderebiliyor
  const rawId = String(req.query?.id || '').trim();
  let slotMode = String(req.query?.kind || 'session').trim() === 'slot';
  if (rawId.startsWith('slot-')) {
    slotMode = true;
    req.query = { ...(req.query || {}), id: rawId.slice(5), kind: 'slot' };
  }
  const reqId = String(req.query?.id || '').trim();
  if (reqId && !UUID_RE.test(reqId)) return res.status(404).json({ error: 'Kayıt bulunamadı' });

  // Şablon → bugünün gerçek oturumu (öğrenci linki, yoklama ve BBB oturumu ona bağlı)
  if (slotMode && reqId) {
    const { data: slotRow } = await supabaseAdmin.from('class_weekly_slots').select('*').eq('id', reqId).maybeSingle();
    const todaySession = slotRow ? await findTodaySessionForSlot(slotRow) : null;
    if (todaySession) {
      slotMode = false;
      req.query = { ...(req.query || {}), id: todaySession.id, kind: 'session' };
    }
  }
  const table = slotMode ? 'class_weekly_slots' : 'class_sessions';

  return handleBbbJoinGet(req, res, {
    loadRow: async (id) => {
      const { data, error } = await supabaseAdmin.from(table).select('*').eq('id', id).maybeSingle();
      if (error) throw new Error(error.message || 'Kayıt okunamadı');
      if (!data) return data;
      const [overlaid] = await overlayPrimary4567ZoomOnMeetingRows([data]);
      return overlaid || data;
    },
    canAccess: (act, row) => canAccessClassLiveRow(act, role, row),
    getLinks: (row) => ({
      attendeeLink: String(row.meeting_link || ''),
      moderatorLink: row.meeting_link_moderator ? String(row.meeting_link_moderator) : null
    }),
    buildContext: async (row) => {
      const details = await getClassDetails(String(row.class_id || ''));
      const subject = String(row.subject || 'Ders');
      const className = details.class?.name || '';
      let durationMinutes = resolveBbbMeetingDurationMinutes(0);
      if (row.start_time && row.end_time) {
        const [sh, sm] = String(row.start_time).split(':').map(Number);
        const [eh, em] = String(row.end_time).split(':').map(Number);
        const mins = (eh * 60 + em) - (sh * 60 + sm);
        if (mins > 0) durationMinutes = resolveBbbMeetingDurationMinutes(mins);
      }
      const base = {
        meetingName: `${subject} — ${className || 'Grup dersi'}`,
        attendeeName: 'Öğrenci',
        moderatorName: await teacherDisplayName(String(row.teacher_id || '')),
        durationMinutes,
        meetingKeyPrefix: `cljoin${String(row.id || '').replace(/-/g, '')}`
      };
      if (!slotMode) {
        try {
          const consecutive = await resolveConsecutiveClassBbbReuse(row);
          const reuse = await resolveClassSessionBbbReuse(row, consecutive);
          if (reuse) {
            row.__bbbSyncPeers = reuse.peers;
            if (reuse.chainDurationMinutes != null) {
              base.durationMinutes = reuse.chainDurationMinutes;
            }
            if (reuse.meetingKeyPrefix) base.meetingKeyPrefix = reuse.meetingKeyPrefix;
            if (reuse.storedMeetingId) base.storedMeetingId = reuse.storedMeetingId;
            if (reuse.seededFromPeer) {
              if (reuse.seedAttendeeLink) base.attendeeLinkOverride = reuse.seedAttendeeLink;
              if (reuse.seedModeratorLink != null) base.moderatorLinkOverride = reuse.seedModeratorLink;
              if (reuse.seedAttendeePw && !String(row.bbb_attendee_pw || '').trim()) {
                row.bbb_attendee_pw = reuse.seedAttendeePw;
              }
            } else if (reuse.seedAttendeePw && !String(row.bbb_attendee_pw || '').trim()) {
              row.bbb_attendee_pw = reuse.seedAttendeePw;
            }
          }
        } catch {
          /* fallback: mevcut tek-oturum davranışı */
        }
      }
      applyLgs8DinSharedJoinContext(base, {
        subject: row.subject,
        className,
        classLevel: details.class?.class_level,
        lessonDate: row.lesson_date,
        dayOfWeek: row.day_of_week,
        startTime: row.start_time,
        row
      });
      return base;
    },
    patchLinks: (id, links) =>
      patchRowMeetingLinks(table, id, {
        meeting_link: links.meeting_link,
        meeting_link_moderator: links.meeting_link_moderator,
        bbb_meeting_id: links.bbb_meeting_id,
        bbb_attendee_pw: links.bbb_attendee_pw
      }),
    afterEnsure: slotMode
      ? undefined
      : async (row, ensured, linksPatch) => {
          const peers = row.__bbbSyncPeers;
          if (!peers?.length || !ensured?.attendeeLink) return;
          const multiClass =
            new Set((peers || []).map((p) => String(p.class_id || '').trim()).filter(Boolean)).size >= 2;
          await syncConsecutivePeerMeetingLinks(
            peers,
            String(row.id || ''),
            {
              meeting_link: linksPatch.meeting_link || ensured.attendeeLink,
              meeting_link_moderator: linksPatch.meeting_link_moderator || ensured.moderatorLink || undefined,
              bbb_meeting_id: linksPatch.bbb_meeting_id || ensured.meetingId || undefined,
              bbb_attendee_pw: linksPatch.bbb_attendee_pw || ensured.attendeePW || undefined
            },
            { force: multiClass }
          );
        },
    resolveStudentJoinUrl: slotMode ? undefined : (act, row, ensured) => resolveStudentBbbJoinUrl(act, row, ensured),
    resolveStaffJoinUrl: async (act, row, ensured) => resolveStaffBbbJoinUrl(act, row, ensured)
  });
}

async function handleClassGuestJoinLink(req, res, actor, role) {
  if (role === 'student') return res.status(403).json({ error: 'Yetkiniz yok' });
  const id = String(req.query?.id || '').trim();
  if (!id) return res.status(400).json({ error: 'id gerekli' });
  const { data: row, error } = await supabaseAdmin.from('class_sessions').select('*').eq('id', id).maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  if (!row) return res.status(404).json({ error: 'Kayıt bulunamadı' });
  if (!(await canAccessClassLiveRow(actor, role, row))) return res.status(403).json({ error: 'Yetkiniz yok' });
  try {
    const link = await createGuestJoinShareLink({ kind: 'class', id });
    return res.status(200).json({ ok: true, ...link });
  } catch (e) {
    return res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
}

async function handleClassLiveBbbRecording(req, res, actor, role) {
  const slotMode = String(req.query?.kind || 'session').trim() === 'slot';
  const table = slotMode ? 'class_weekly_slots' : 'class_sessions';

  return handleBbbRecordingGet(req, res, {
    loadRow: async (id) => {
      const { data, error } = await supabaseAdmin.from(table).select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      return data;
    },
    canAccess: (act, row) => canAccessClassLiveRow(act, role, row),
    patchRecordingLink: slotMode ? undefined : (id, playbackUrl) => patchRowRecordingLink(table, id, playbackUrl),
    getMeetingKeyPrefix: async (row) => {
      const details = await getClassDetails(String(row.class_id || ''));
      const dinPrefix = lgs8DinSharedMeetingKeyPrefix({
        subject: row.subject,
        className: details.class?.name,
        classLevel: details.class?.class_level,
        lessonDate: row.lesson_date,
        dayOfWeek: row.day_of_week,
        startTime: row.start_time
      });
      if (dinPrefix) return dinPrefix;
      if (slotMode) return `clslot${String(row.id || '').replace(/-/g, '')}`;
      try {
        const consecutive = await resolveConsecutiveClassBbbReuse(row);
        const reuse = await resolveClassSessionBbbReuse(row, consecutive);
        if (reuse?.meetingKeyPrefix) return reuse.meetingKeyPrefix;
      } catch {
        /* ignore */
      }
      return `cljoin${String(row.id || '').replace(/-/g, '')}`;
    }
  });
}

export default async function handler(req, res) {
  let actor;
  try {
    actor = requireAuthenticatedActor(req);
  } catch {
    return res.status(401).json({ error: 'Missing token' });
  }

  const earlyScope = req.method === 'GET' ? String(req.query.scope || 'classes') : '';
  if (req.method === 'GET' && earlyScope === 'live-presence') {
    const role = normalizeRole(actor.role);
    const result = await handleLivePresenceRequest({
      actor,
      role,
      query: req.query,
      getManagedClassIds,
      normalizeRole
    });
    return res.status(result.status).json(result.body);
  }

  try {
    actor = await enrichStudentActor(actor);
  } catch {
    /* JWT geçerli; student_id zenginleştirmesi başarısız olsa bile devam */
  }
  const role = normalizeRole(actor.role);
  const institutionId = actor.institution_id || null;
  const getScope = req.method === 'GET' ? String(req.query.scope || 'classes') : '';
  const getOpEarly = req.method === 'GET' ? String(req.query?.op || '').trim() : '';
  const skipSessionSync =
    getScope === 'live-presence' ||
    getScope === 'attendance-prefs' ||
    getScope === 'class-subjects' ||
    getScope === 'teacher-rates' ||
    getScope === 'teacher-payouts' ||
    getScope === 'teacher-extras';
  const roleTags =
    getScope === 'live-presence'
      ? []
      : await normalizedUserRolesFromDb(actor.sub);

  if (req.method === 'GET') {
    const getOp = getOpEarly;
    if (getOp === 'bbb-join') {
      return handleClassLiveBbbJoin(req, res, actor, role);
    }
    if (getOp === 'bbb-recording') {
      return handleClassLiveBbbRecording(req, res, actor, role);
    }
    if (getOp === 'guest-join-link') {
      return handleClassGuestJoinLink(req, res, actor, role);
    }
    /**
     * Sinif uyesi secici: kurumdaki aktif ogrenciler (yalniz ad / seviye / sube).
     * Koc, kendi kocluk ogrencileriyle sinirli /api/students listesini gorur; sinifa
     * baska koclarin ogrencilerini ekleyemiyor ve duzenleme kaydinda listede olmayan
     * mevcut uyeler siliniyordu. Sinif yonetebilen herkes (admin/koc) kurum listesini alir.
     */
    if (getOp === 'class-student-candidates') {
      if (!isAdminRole(role)) return res.status(403).json({ error: 'forbidden' });
      let instId = institutionId;
      if (role === 'super_admin') {
        instId = String(req.query.institution_id || '').trim() || institutionId;
      }
      if (!instId) return res.status(200).json({ data: [] });
      const { data, error } = await supabaseAdmin
        .from('students')
        .select('id, name, class_level, school, institution_id, enrollment_status, deleted_at')
        .eq('institution_id', instId)
        .order('name', { ascending: true })
        .limit(5000);
      if (error) return res.status(500).json({ error: error.message });
      const inactive = new Set(['withdrawn', 'cancelled', 'canceled', 'inactive', 'passive', 'archived']);
      const rows = (data || [])
        .filter((s) => !s.deleted_at && !inactive.has(String(s.enrollment_status || '').trim().toLowerCase()))
        .map((s) => ({
          id: s.id,
          name: s.name || '',
          class_level: s.class_level ?? null,
          school: s.school ?? null,
          institution_id: s.institution_id ?? null
        }));
      return res.status(200).json({ data: rows });
    }
    /** Silinen (arsivlenen) grup siniflari — geri alinabilir olanlar */
    if (getOp === 'deleted-classes') {
      if (!canDeleteClass(role, roleTags)) return res.status(403).json({ error: 'forbidden' });
      let q = supabaseAdmin
        .from('deleted_classes_archive')
        .select('id, class_id, class_name, institution_id, deleted_by, deleted_at, restored_at, row_counts')
        .is('restored_at', null)
        .order('deleted_at', { ascending: false })
        .limit(100);
      // Süper admin tüm kurumları, yönetici kendi kurumunu görür
      if (normalizeRole(role) !== 'super_admin' && !roleTags.includes('super_admin') && institutionId) {
        q = q.eq('institution_id', institutionId);
      }
      const { data, error } = await q;
      if (error) return res.status(500).json({ error: error.message });
      const byUser = new Map();
      const ids = [...new Set((data || []).map((r) => r.deleted_by).filter(Boolean))];
      if (ids.length) {
        const { data: users } = await supabaseAdmin.from('users').select('id, name').in('id', ids);
        for (const u of users || []) byUser.set(String(u.id), u.name);
      }
      return res.status(200).json({
        data: (data || []).map((r) => ({ ...r, deleted_by_name: byUser.get(String(r.deleted_by)) || null }))
      });
    }
    if (!skipSessionSync) {
      await syncClassSessionsScheduledToCompleted();
    }
    const scope = getScope || 'classes';
    if (scope === 'classes') {
      const allowedClassIds = await getManagedClassIds(actor);
      const scopedClassInst = resolveScopedInstitutionId(req.query.institution_id, institutionId);
      let q = supabaseAdmin.from('classes').select('*').order('created_at', { ascending: false });
      if (!seesAllInstitutionClasses(role, roleTags)) {
        if (!allowedClassIds || !allowedClassIds.length) return res.status(200).json({ data: [] });
        q = q.in('id', allowedClassIds);
        // Koç/öğretmen: JWT kurumuna sıkı filtre — diğer kurum sınıfları karışmasın
        if (scopedClassInst) {
          q = q.eq('institution_id', scopedClassInst);
        } else if (institutionId && isUuid(String(institutionId))) {
          q = q.eq('institution_id', institutionId);
        }
      } else {
        // Admin / süper admin: kurum zorunlu — filtresiz tüm kurumlar dönmesin
        if (!scopedClassInst) {
          return res.status(200).json({ data: [], error: 'institution_required' });
        }
        const studentIds = await getInstitutionStudentIds(supabaseAdmin, scopedClassInst);
        const classIdSet = await loadInstitutionClassIdSet(supabaseAdmin, scopedClassInst, studentIds);
        const classIds = [...classIdSet];
        if (classIds.length) q = q.in('id', classIds);
        else q = q.eq('institution_id', scopedClassInst);
      }
      const { data, error } = await q;
      if (error) return res.status(500).json({ error: error.message });

      const classIds = (data || []).map((c) => c.id);
      const [teachersRes, studentsRes] = await Promise.all([
        classIds.length
          ? supabaseAdmin.from('class_teachers').select('class_id, teacher_id').in('class_id', classIds)
          : Promise.resolve({ data: [] }),
        classIds.length ? loadClassStudentSubjectRows(classIds).then((rows) => ({ data: rows })) : Promise.resolve({ data: [] })
      ]);
      const teacherMap = new Map();
      const studentMap = new Map();
      const studentSubjectsMap = new Map();
      for (const r of teachersRes.data || []) {
        const arr = teacherMap.get(r.class_id) || [];
        arr.push(r.teacher_id);
        teacherMap.set(r.class_id, arr);
      }
      for (const r of studentsRes.data || []) {
        const arr = studentMap.get(r.class_id) || [];
        arr.push(r.student_id);
        studentMap.set(r.class_id, arr);
        const subMap = studentSubjectsMap.get(r.class_id) || {};
        subMap[r.student_id] = Array.isArray(r.subjects) ? r.subjects : [];
        studentSubjectsMap.set(r.class_id, subMap);
      }

      return res.status(200).json({
        data: (data || []).map((c) => ({
          ...c,
          teacher_ids: teacherMap.get(c.id) || [],
          student_ids: studentMap.get(c.id) || [],
          student_subjects: studentSubjectsMap.get(c.id) || {}
        }))
      });
    }

    if (scope === 'sessions') {
      const classId = String(req.query.class_id || '').trim();
      const from = String(req.query.from || '').trim();
      const to = String(req.query.to || '').trim();
      const allowedClassIds = await getManagedClassIds(actor);

      if (classId && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
        const details = await getClassDetails(classId);
        if (details.class && (await canManageOrViewClassSessions(actor, role, details))) {
          try {
            const instId = String(details.class.institution_id || institutionId || '').trim() || null;
            if (instId) await backfillClassSessionInstitutionId(classId, instId);
            await backfillClassWeeklySlotMeetingLinks(classId);
            // İptal edilen ders, liste her yenilendiğinde şablondan yeniden üretilmemeli.
            // ignoreCancelled:false → o gün/saatte iptal kaydı varsa slot 'kapalı' sayılır.
            await ensureClassSessionsForClassInRange(classId, from, to, { ignoreCancelled: false });
            if (String(req.query.materialize || '') === '1') {
              await backfillClassSessionMeetingLinksInRange(classId, from, to);
              await backfillScheduledConsecutiveBbbAlignment(classId, from, to, { skipLiveCheck: true });
              const teacherIds = details.teacher_ids || [];
              await backfillCombinedClassBbbAlignment(classId, from, to, teacherIds, {
                skipLiveCheck: true
              });
            }
          } catch (e) {
            console.warn('[class-live-lessons] ensure sessions on read', e instanceof Error ? e.message : e);
          }
        }
      }

      let q = supabaseAdmin
        .from('class_sessions')
        .select('*')
        .order('lesson_date', { ascending: true })
        .order('start_time', { ascending: true });
      if (String(req.query.include_cancelled || '') !== '1') {
        q = q.neq('status', 'cancelled');
      }
      if (classId) {
        if (!(await actorMayAccessClassId(actor, role, classId, roleTags))) {
          return res.status(200).json({ data: [] });
        }
        q = q.eq('class_id', classId);
      }
      if (from) q = q.gte('lesson_date', from);
      if (to) q = q.lte('lesson_date', to);

      if (!seesAllInstitutionClasses(role, roleTags)) {
        if (!allowedClassIds || !allowedClassIds.length) return res.status(200).json({ data: [] });
        q = q.in('class_id', allowedClassIds);
        const scopedSessInst = resolveScopedInstitutionId(req.query.institution_id, institutionId);
        if (scopedSessInst) {
          q = q.eq('institution_id', scopedSessInst);
        } else if (institutionId && isUuid(String(institutionId)) && !classId) {
          q = q.eq('institution_id', institutionId);
        }
      } else if (!classId) {
        const scopedSessInst = resolveScopedInstitutionId(req.query.institution_id, institutionId);
        if (!scopedSessInst) {
          return res.status(200).json({ data: [], error: 'institution_required' });
        }
        const studentIds = await getInstitutionStudentIds(supabaseAdmin, scopedSessInst);
        const classIds = await resolveInstitutionClassIds(supabaseAdmin, scopedSessInst, studentIds);
        if (classIds.length) q = q.in('class_id', classIds);
        else q = q.eq('institution_id', scopedSessInst);
      }
      const { data, error } = await q;
      if (error) return res.status(500).json({ error: error.message });
      const filtered = await filterRowsForStudentEnrollment(actor, role, data || []);
      const enriched = enrichMeetingRowsJoinLink(await attachTeacherNameField(filtered), role);
      return res.status(200).json({ data: await overlayPrimary4567ZoomOnMeetingRows(enriched) });
    }

    if (scope === 'teacher-rates') {
      if (!isPaymentSummaryAdmin(role)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const { data, error } = await supabaseAdmin
        .from('teacher_group_lesson_rates')
        .select('teacher_id,unit_price_tl,updated_at')
        .order('updated_at', { ascending: false });
      if (error) {
        if (String(error.message || '').toLowerCase().includes('teacher_group_lesson_rates')) {
          return res.status(200).json({ data: [], table_missing: true });
        }
        return res.status(500).json({ error: error.message });
      }
      return res.status(200).json({ data: data || [] });
    }

    if (scope === 'teacher-payouts') {
      if (!isPaymentSummaryAdmin(role)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const from = String(req.query.from || '').trim().slice(0, 10);
      const to = String(req.query.to || '').trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        return res.status(400).json({ error: 'from_to_invalid', hint: 'YYYY-MM-DD' });
      }
      try {
        const payoutMap = await loadTeacherGroupLessonPayouts({ from, to, institutionId });
        const data = [...payoutMap.values()].map((row) => ({
          teacher_id: row.teacher_id,
          period_from: row.period_from,
          period_to: row.period_to,
          amount_tl: row.amount_tl != null ? Number(row.amount_tl) : null,
          paid_at: row.paid_at,
          paid_by: row.paid_by || null,
          paid: true
        }));
        return res.status(200).json({ data });
      } catch (e) {
        return res.status(500).json({ error: e instanceof Error ? e.message : 'payout_load_failed' });
      }
    }

    if (scope === 'teacher-extras') {
      if (!isPaymentSummaryAdmin(role)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const from = String(req.query.from || '').trim().slice(0, 10);
      const to = String(req.query.to || '').trim().slice(0, 10);
      const teacherId = String(req.query.teacher_id || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        return res.status(400).json({ error: 'from_to_invalid', hint: 'YYYY-MM-DD' });
      }
      try {
        const loaded = await loadTeacherPaymentExtraItems({
          from,
          to,
          institutionId,
          teacherId: teacherId || undefined
        });
        return res.status(200).json({
          data: loaded.items,
          table_missing: loaded.table_missing || false,
          kinds: [...TEACHER_EXTRA_KINDS]
        });
      } catch (e) {
        return res.status(500).json({ error: e instanceof Error ? e.message : 'extras_load_failed' });
      }
    }

    if (scope === 'summary') {
      if (!isPaymentSummaryAdmin(role)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const from = String(req.query.from || '').trim();
      const to = String(req.query.to || '').trim();
      const teacherId = String(req.query.teacher_id || '').trim();
      const classId = String(req.query.class_id || '').trim();
      const includeSessions = String(req.query.include_sessions || '').trim() === '1';
      const scopedInstitutionId = String(req.query.institution_id || '').trim();
      if (role === 'super_admin' && institutionId && scopedInstitutionId && !isUuid(scopedInstitutionId)) {
        return res.status(400).json({
          error: 'invalid_institution_uuid',
          hint: 'Kurum kimliği UUID olmalı (class_sessions). Üst çubuktan geçerli bir kurum seçin veya yeni kurum oluşturun.'
        });
      }

      const { data, error } = await buildCompletedSessionsQuery({
        from,
        to,
        teacherId,
        classId,
        role,
        institutionId,
        scopedInstitutionId
      });
      if (error) return res.status(500).json({ error: error.message });

      const agg = new Map();
      for (const row of data || []) {
        const key = `${row.teacher_id}|${row.class_id}`;
        const minutes = completedSessionMinutes(row);
        const units = sessionLessonUnits40(row);
        const cur = agg.get(key) || {
          teacher_id: row.teacher_id,
          class_id: row.class_id,
          completed_lesson_count: 0,
          total_minutes: 0,
          lesson_units_40: 0
        };
        cur.completed_lesson_count += 1;
        cur.total_minutes += minutes;
        cur.lesson_units_40 = roundUnits(cur.lesson_units_40 + units);
        agg.set(key, cur);
      }

      const vals = [...agg.values()];
      const teacherIds = [...new Set(vals.map((x) => x.teacher_id).filter(Boolean))];
      const classIds = [...new Set(vals.map((x) => x.class_id).filter(Boolean))];

      const teacherNames = {};
      if (teacherIds.length) {
        const { data: users } = await supabaseAdmin.from('users').select('id,name,email').in('id', teacherIds);
        for (const u of users || []) {
          teacherNames[u.id] = u.name || u.email || u.id;
        }
      }
      const classNames = {};
      if (classIds.length) {
        const { data: classes } = await supabaseAdmin.from('classes').select('id,name').in('id', classIds);
        for (const c of classes || []) {
          classNames[c.id] = c.name || c.id;
        }
      }

      const rateMap = await loadTeacherGroupLessonRates(teacherIds);
      const defaultUnitPrice = 500;

      const rows = vals
        .map((r) => {
          const unitPrice = rateMap.get(String(r.teacher_id)) ?? defaultUnitPrice;
          const lessonUnits = roundUnits(r.lesson_units_40);
          return {
            teacher_id: r.teacher_id,
            class_id: r.class_id,
            teacher_name: String(teacherNames[r.teacher_id] || r.teacher_id || 'Öğretmen atanmamış'),
            class_name: String(classNames[r.class_id] || r.class_id || 'Sınıf yok'),
            completed_lesson_count: r.completed_lesson_count,
            total_minutes: r.total_minutes,
            total_hours: roundUnits(r.total_minutes / 60),
            lesson_units_40: lessonUnits,
            unit_price_tl: unitPrice,
            total_amount_tl: roundUnits(lessonUnits * unitPrice)
          };
        })
        .sort((a, b) => {
          const x = String(a.teacher_name || '').localeCompare(String(b.teacher_name || ''), 'tr');
          if (x !== 0) return x;
          return String(a.class_name || '').localeCompare(String(b.class_name || ''), 'tr');
        });

      const teacherTotalsMap = new Map();
      for (const row of rows) {
        const tid = String(row.teacher_id || '');
        const cur = teacherTotalsMap.get(tid) || {
          teacher_id: tid,
          teacher_name: row.teacher_name,
          completed_lesson_count: 0,
          total_minutes: 0,
          lesson_units_40: 0,
          unit_price_tl: row.unit_price_tl,
          total_amount_tl: 0
        };
        cur.completed_lesson_count += row.completed_lesson_count;
        cur.total_minutes += row.total_minutes;
        cur.lesson_units_40 = roundUnits(cur.lesson_units_40 + row.lesson_units_40);
        cur.total_amount_tl = roundUnits(cur.total_amount_tl + row.total_amount_tl);
        if (rateMap.has(tid)) cur.unit_price_tl = rateMap.get(tid);
        teacherTotalsMap.set(tid, cur);
      }

      let extraItems = [];
      let extrasTableMissing = false;
      if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
        try {
          const loaded = await loadTeacherPaymentExtraItems({
            from,
            to,
            institutionId,
            teacherId: teacherId || undefined
          });
          extraItems = loaded.items || [];
          extrasTableMissing = Boolean(loaded.table_missing);
        } catch {
          extraItems = [];
        }
      }
      const extraSumByTeacher = sumExtrasByTeacher(extraItems);
      if (extraSumByTeacher.size) {
        const missingIds = [...extraSumByTeacher.keys()].filter((tid) => !teacherTotalsMap.has(tid));
        if (missingIds.length) {
          const { data: users } = await supabaseAdmin
            .from('users')
            .select('id,name,email')
            .in('id', missingIds);
          for (const u of users || []) {
            teacherNames[u.id] = u.name || u.email || u.id;
          }
        }
        for (const [tid, extraAmt] of extraSumByTeacher.entries()) {
          const cur = teacherTotalsMap.get(tid);
          if (cur) {
            cur.lesson_amount_tl = roundUnits(cur.total_amount_tl);
            cur.extra_amount_tl = extraAmt;
            cur.total_amount_tl = roundUnits(cur.total_amount_tl + extraAmt);
          } else {
            teacherTotalsMap.set(tid, {
              teacher_id: tid,
              teacher_name: String(teacherNames[tid] || tid || 'Öğretmen atanmamış'),
              completed_lesson_count: 0,
              total_minutes: 0,
              lesson_units_40: 0,
              unit_price_tl: rateMap.get(tid) ?? defaultUnitPrice,
              lesson_amount_tl: 0,
              extra_amount_tl: extraAmt,
              total_amount_tl: extraAmt
            });
          }
        }
      }
      for (const cur of teacherTotalsMap.values()) {
        if (cur.lesson_amount_tl == null) cur.lesson_amount_tl = roundUnits(cur.total_amount_tl);
        if (cur.extra_amount_tl == null) cur.extra_amount_tl = 0;
      }

      const teacher_totals = [...teacherTotalsMap.values()].sort((a, b) =>
        String(a.teacher_name || '').localeCompare(String(b.teacher_name || ''), 'tr')
      );

      let sessions = undefined;
      if (includeSessions) {
        sessions = (data || [])
          .map((row) => {
            const minutes = completedSessionMinutes(row);
            const units = sessionLessonUnits40(row);
            const unitPrice = rateMap.get(String(row.teacher_id)) ?? defaultUnitPrice;
            return {
              id: row.id,
              lesson_date: row.lesson_date,
              start_time: row.start_time,
              end_time: row.end_time,
              subject: row.subject,
              teacher_id: row.teacher_id,
              class_id: row.class_id,
              teacher_name: String(teacherNames[row.teacher_id] || row.teacher_id || 'Öğretmen atanmamış'),
              class_name: String(classNames[row.class_id] || row.class_id || 'Sınıf yok'),
              total_minutes: minutes,
              lesson_units_40: units,
              unit_price_tl: unitPrice,
              line_amount_tl: roundUnits(units * unitPrice)
            };
          })
          .sort((a, b) => {
            const d = String(a.lesson_date || '').localeCompare(String(b.lesson_date || ''));
            if (d !== 0) return d;
            return String(a.start_time || '').localeCompare(String(b.start_time || ''));
          });
      }

      return res.status(200).json({
        data: rows,
        teacher_totals,
        extra_items: extraItems,
        extras_table_missing: extrasTableMissing,
        unit_period_minutes: GROUP_LESSON_UNIT_MINUTES,
        default_unit_price_tl: defaultUnitPrice,
        sessions
      });
    }

    if (scope === 'class-subjects') {
      const classId = String(req.query.class_id || '').trim();
      if (!classId) return res.status(400).json({ error: 'class_id_required' });
      const allowedClassIds = await getManagedClassIds(actor);
      if (!seesAllInstitutionClasses(role, roleTags)) {
        if (!allowedClassIds?.includes(classId)) return res.status(403).json({ error: 'forbidden' });
      }
      const details = await getClassDetails(classId);
      if (!details.class) return res.status(404).json({ error: 'class_not_found' });
      const [{ data: slotRows }, { data: sessRows }] = await Promise.all([
        supabaseAdmin.from('class_weekly_slots').select('subject').eq('class_id', classId),
        supabaseAdmin
          .from('class_sessions')
          .select('subject')
          .eq('class_id', classId)
          .order('lesson_date', { ascending: false })
          .limit(400)
      ]);
      const set = new Set();
      for (const r of [...(slotRows || []), ...(sessRows || [])]) {
        const s = String(r?.subject || '').trim();
        if (s) set.add(s);
      }
      return res.status(200).json({
        data: [...set].sort((a, b) => a.localeCompare(b, 'tr'))
      });
    }

    if (scope === 'slots') {
      const classId = String(req.query.class_id || '').trim();
      const scopedClassInst = resolveScopedInstitutionId(req.query.institution_id, institutionId);
      const allowedClassIds = await getManagedClassIds(actor);
      let q = supabaseAdmin
        .from('class_weekly_slots')
        .select('*')
        .order('day_of_week', { ascending: true })
        .order('start_time', { ascending: true });
      if (classId) {
        if (!(await actorMayAccessClassId(actor, role, classId, roleTags))) {
          return res.status(200).json({ data: [] });
        }
        q = q.eq('class_id', classId);
      } else if (!seesAllInstitutionClasses(role, roleTags)) {
        if (!allowedClassIds || !allowedClassIds.length) return res.status(200).json({ data: [] });
        q = q.in('class_id', allowedClassIds);
        if (scopedClassInst) {
          q = q.eq('institution_id', scopedClassInst);
        } else if (institutionId && isUuid(String(institutionId))) {
          q = q.eq('institution_id', institutionId);
        }
      } else if (scopedClassInst && (role === 'super_admin' || role === 'admin')) {
        const studentIds = await getInstitutionStudentIds(supabaseAdmin, scopedClassInst);
        const classIds = await resolveInstitutionClassIds(supabaseAdmin, scopedClassInst, studentIds);
        if (classIds.length) q = q.in('class_id', classIds);
        else return res.status(200).json({ data: [] });
      } else if (institutionId) {
        const studentIds = await getInstitutionStudentIds(supabaseAdmin, institutionId);
        const classIds = await resolveInstitutionClassIds(supabaseAdmin, institutionId, studentIds);
        if (classIds.length) q = q.in('class_id', classIds);
        else q = q.eq('institution_id', institutionId);
      } else if (role === 'super_admin' || role === 'admin') {
        return res.status(200).json({ data: [], error: 'institution_required' });
      }
      const { data, error } = await q;
      if (error) return res.status(500).json({ error: error.message });
      const filtered = await filterRowsForStudentEnrollment(actor, role, data || []);
      const enriched = enrichMeetingRowsJoinLink(await attachTeacherNameField(filtered), role);
      return res.status(200).json({ data: await overlayPrimary4567ZoomOnMeetingRows(enriched) });
    }

    /**
     * Öğretmen dersi açarken: bu derse katılacak deneme dersi öğrencileri.
     * Yoklama ekranındaki canlı oda sorgusunu yapmaz; hafif ve hızlı.
     */
    if (scope === 'trial-students') {
      // session_id (oturum) ya da id + kind=slot (haftalık şablon; "slot-<uuid>" de olur)
      let sessionId = String(req.query.session_id || req.query.id || '').trim();
      let slotLookup = String(req.query.kind || '').trim() === 'slot';
      if (sessionId.startsWith('slot-')) {
        sessionId = sessionId.slice(5);
        slotLookup = true;
      }
      let classId = String(req.query.class_id || '').trim();
      let subject = String(req.query.subject || '').trim();
      let lessonRow = null;
      if (sessionId && UUID_RE.test(sessionId)) {
        const { data: srow } = await supabaseAdmin
          .from(slotLookup ? 'class_weekly_slots' : 'class_sessions')
          .select(slotLookup ? 'id,class_id,subject,start_time' : 'id,class_id,subject,teacher_id,lesson_date')
          .eq('id', sessionId)
          .maybeSingle();
        if (srow) {
          lessonRow = srow;
          classId = String(srow.class_id || classId);
          subject = String(srow.subject || subject);
        }
      }
      if (!classId) return res.status(400).json({ error: 'class_id_required' });
      if (!seesAllInstitutionClasses(role, roleTags)) {
        const allowed = await getManagedClassIds(actor);
        if (!allowed || !allowed.includes(classId)) return res.status(403).json({ error: 'forbidden' });
      }
      const [roster, nextLesson] = await Promise.all([
        buildClassSessionAttendanceRoster({ classId, subject }),
        lessonRow ? resolveNextLessonNotice(actor, lessonRow, slotLookup) : Promise.resolve(null)
      ]);
      return res.status(200).json({
        data: roster
          .filter((r) => r.is_trial)
          .map((r) => ({ student_id: r.student_id, student_name: r.student_name })),
        next_lesson: nextLesson
      });
    }

    if (scope === 'attendance') {
      const sessionId = String(req.query.session_id || '').trim();
      if (!sessionId) return res.status(400).json({ error: 'session_id_required' });
      const { data: sessionRow } = await supabaseAdmin
        .from('class_sessions')
        .select(
          'id,class_id,subject,teacher_id,institution_id,lesson_date,start_time,end_time,meeting_link,meeting_link_moderator,bbb_meeting_id,bbb_seen_names,status'
        )
        .eq('id', sessionId)
        .maybeSingle();
      if (!sessionRow) return res.status(404).json({ error: 'session_not_found' });
      let session = sessionRow;
      const allowedClassIds = await getManagedClassIds(actor);
      if (!seesAllInstitutionClasses(role, roleTags)) {
        if (!allowedClassIds || !allowedClassIds.includes(session.class_id)) {
          return res.status(403).json({ error: 'forbidden' });
        }
      }
      const [{ data, error }, roster, classRes] = await Promise.all([
        supabaseAdmin.from('class_session_attendance').select('*').eq('session_id', sessionId),
        buildClassSessionAttendanceRoster({
          classId: session.class_id,
          subject: session.subject
        }),
        supabaseAdmin.from('classes').select('id,name,class_level').eq('id', session.class_id).maybeSingle()
      ]);
      if (error) return res.status(500).json({ error: error.message });
      /**
       * Canlı oda (etüt Zoom, ders BBB) taslak üretir. Satır yazılmaz,
       * WhatsApp gitmez. İzinli ve öğretmen kaydı taslakta kilitli kalır.
       */
      let live = { provider: '', running: false, attendees: [], note: 'no_live_room', suggestions: [] };
      try {
        const fetched = await fetchLiveAttendees(session, classRes.data || null);
        const names = (fetched.attendees || []).map((a) => a.fullName).filter(Boolean);
        if (names.length) {
          const merged = mergeSeenNames(session.bbb_seen_names, names);
          session = { ...session, bbb_seen_names: merged };
          await supabaseAdmin
            .from('class_sessions')
            .update({ bbb_seen_names: merged, updated_at: new Date().toISOString() })
            .eq('id', session.id);
        }
        const draft = buildLiveAttendanceDraft(roster, fetched.attendees, data || [], fetched.running);
        live = {
          provider: fetched.provider,
          running: fetched.running,
          note: fetched.note,
          suggestions: draft.suggestions
        };
      } catch (liveErr) {
        console.warn('[class-live-lessons] canlı yoklama:', liveErr?.message || liveErr);
        live = { provider: '', running: false, attendees: [], note: 'live_error', suggestions: [] };
      }
      /** Misafir kayıtları — yalnız öğretmenin manuel işaretledikleri. */
      let guests = [];
      try {
        guests = await listGuestsForSession(sessionId, session);
      } catch (guestErr) {
        console.warn('[class-live-lessons] misafir listesi:', guestErr?.message || guestErr);
      }
      return res.status(200).json({ data: data || [], roster, guests, live });
    }

    if (scope === 'attendance-prefs') {
      if (role !== 'admin' && role !== 'super_admin') {
        return res.status(403).json({ error: 'forbidden' });
      }
      let iid = institutionId ? String(institutionId).trim() : '';
      if (role === 'super_admin') {
        const scoped = String(req.query.institution_id || '').trim();
        if (scoped) iid = scoped;
      }
      if (!iid) {
        return res.status(200).json({ data: { auto_whatsapp_absent: true, institution_id: null } });
      }
      if (!isUuid(iid)) {
        return res.status(400).json({
          error: 'invalid_institution_uuid',
          hint: 'Kurum kimliği UUID olmalı. Tarayıcıda eski kurum seçimini temizleyin veya Ayarlar’dan geçerli kurumu seçin.'
        });
      }
      const { data, error } = await supabaseAdmin
        .from('attendance_institution_prefs')
        .select('auto_whatsapp_absent')
        .eq('institution_id', iid)
        .maybeSingle();
      if (error && !String(error.message || '').toLowerCase().includes('relation') && !String(error.message || '').includes('does not exist')) {
        return res.status(500).json({ error: error.message });
      }
      return res.status(200).json({
        data: {
          institution_id: iid,
          auto_whatsapp_absent: data ? data.auto_whatsapp_absent !== false : true
        }
      });
    }

    /**
     * Kullanıcı Yönetimi → program süzgecinde "Deneme dersi": kurumun deneme dersi
     * öğrencileri ve yoklama özetleri (katıldı / katılmadı / son ders).
     * Yönetici ile CRM temsilcisi / Kullanıcı Yönetimi yetkilileri görür; yalnız kendi kurumu.
     */
    if (scope === 'trial-attendance') {
      const tagSet = new Set(roleTags);
      const allowed =
        seesAllInstitutionClasses(role, roleTags) || tagSet.has('crm_agent') || tagSet.has('user_manager');
      if (!allowed) return res.status(403).json({ error: 'forbidden' });
      const isSuper = normalizeRole(role) === 'super_admin' || tagSet.has('super_admin');
      const inst = isSuper
        ? resolveScopedInstitutionId(req.query.institution_id, institutionId)
        : isUuid(String(institutionId || '')) ? String(institutionId) : null;
      if (!inst) return res.status(200).json({ data: [] });
      return res.status(200).json({ data: await loadTrialAttendanceSummary(inst) });
    }

    if (scope === 'attendance-report') {
      const rep = await buildAttendanceReport({
        supabaseAdmin,
        getManagedClassIds,
        seesAllInstitutionClasses: (r) => seesAllInstitutionClasses(r, roleTags),
        normalizeRole,
        institutionId,
        actor,
        role,
        query: req.query
      });
      if (rep.error) return res.status(rep.error.status).json(rep.error.body);
      return res.status(200).json(rep);
    }
  }

  if (req.method === 'POST') {
    const op = String(req.query.op || '').trim();
    const body = parseBody(req);

    /** Arsivlenen sinifi cocuklariyla geri yukle */
    if (op === 'restore-class') {
      if (!canDeleteClass(role, roleTags)) {
        return res.status(403).json({
          error: 'forbidden',
          hint: 'Silinen sınıfı yalnızca yönetici veya süper yönetici geri alabilir.'
        });
      }
      const archiveId = String(body.archive_id || body.archiveId || req.query.archive_id || '').trim();
      if (!archiveId) return res.status(400).json({ error: 'archive_id_required' });

      const { data: arch } = await supabaseAdmin
        .from('deleted_classes_archive')
        .select('id, institution_id, class_name, restored_at')
        .eq('id', archiveId)
        .maybeSingle();
      if (!arch) return res.status(404).json({ error: 'archive_not_found' });
      if (arch.restored_at) return res.status(409).json({ error: 'already_restored' });
      const isSuper = normalizeRole(role) === 'super_admin' || roleTags.includes('super_admin');
      if (!isSuper && institutionId && String(arch.institution_id || '') !== String(institutionId)) {
        return res.status(403).json({ error: 'forbidden' });
      }

      const { data: classId, error } = await supabaseAdmin.rpc('restore_archived_class', {
        p_archive_id: archiveId,
        p_actor: actor.sub || null
      });
      if (error) {
        if (/class_already_exists/i.test(error.message || '')) {
          return res.status(409).json({ error: 'class_already_exists' });
        }
        if (/archive_not_found/i.test(error.message || '')) {
          return res.status(404).json({ error: 'archive_not_found' });
        }
        return res.status(500).json({ error: error.message });
      }
      return res.status(200).json({ ok: true, class_id: classId, class_name: arch.class_name });
    }

    if (op === 'bulk-patch-student-subjects') {
      if (!isAdminRole(role)) return res.status(403).json({ error: 'forbidden' });
      const patches = Array.isArray(body.patches) ? body.patches : [];
      if (!patches.length) return res.status(400).json({ error: 'patches_required' });
      const allowedClassIds = await getManagedClassIds(actor);
      const sanitized = [];
      for (const patch of patches) {
        const classId = String(patch?.class_id || '').trim();
        if (!classId) continue;
        if (!seesAllInstitutionClasses(role, roleTags)) {
          if (!allowedClassIds?.includes(classId)) continue;
        }
        const details = await getClassDetails(classId);
        if (!details.class) continue;
        sanitized.push({
          class_id: classId,
          student_subjects:
            patch.student_subjects && typeof patch.student_subjects === 'object' ? patch.student_subjects : {},
          subject_options: Array.isArray(patch.subject_options) ? patch.subject_options : []
        });
      }
      if (!sanitized.length) return res.status(400).json({ error: 'no_valid_patches' });
      const result = await patchBulkClassStudentSubjects(sanitized);
      return res.status(200).json({
        ok: true,
        message: `${result.updated} öğrenci kaydı güncellendi (${result.classes_touched} sınıf).`,
        ...result
      });
    }

    if (op === 'sync-all-student-subjects') {
      if (!isAdminRole(role)) return res.status(403).json({ error: 'forbidden' });
      let writeInstitutionId = institutionId;
      if (role === 'super_admin') {
        const bodyInst = String(body.institution_id || req.query.institution_id || '').trim();
        if (bodyInst) writeInstitutionId = bodyInst;
      }
      if (!writeInstitutionId) {
        return res.status(400).json({
          error: 'institution_id_required',
          message: 'Kurum seçin.'
        });
      }
      const plannerJsonExtra =
        body.planner_json && typeof body.planner_json === 'object' ? body.planner_json : null;
      const result = await syncInstitutionStudentSubjectsFromPlans(writeInstitutionId, plannerJsonExtra);
      return res.status(200).json({
        ok: true,
        message: `${result.updated} öğrenci kaydı güncellendi (${result.classes_touched} sınıf).`,
        ...result
      });
    }

    if (op === 'clear-weekly-schedule') {
      if (!isAdminRole(role)) return res.status(403).json({ error: 'forbidden' });
      const classId = String(body.class_id || '').trim();
      const fromDate = String(body.from || body.date_from || body.cancel_from || '').trim().slice(0, 10);
      const dryRun = body.dry_run === true || body.dryRun === true;
      const keysRaw = body.class_keys ?? body.keys ?? body.target_keys;
      const keys = Array.isArray(keysRaw)
        ? keysRaw.map((k) => String(k || '').trim()).filter(Boolean)
        : typeof keysRaw === 'string' && keysRaw.trim()
          ? keysRaw.split(/[,;\s]+/).map((k) => k.trim()).filter(Boolean)
          : [];

      // Tek sınıf
      if (classId && !keys.length) {
        const details = await getClassDetails(classId);
        if (!details.class) return res.status(404).json({ error: 'class_not_found' });
        if (dryRun) {
          const { count: slots } = await supabaseAdmin
            .from('class_weekly_slots')
            .select('id', { count: 'exact', head: true })
            .eq('class_id', classId);
          return res.status(200).json({
            ok: true,
            dry_run: true,
            class_id: classId,
            name: details.class.name,
            slots: slots ?? 0,
            members_untouched: true
          });
        }
        const out = await clearClassWeeklySchedule({
          classId,
          fromDate: /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : undefined,
          cancelFutureSessions: body.cancel_future_sessions !== false
        });
        if (!out.ok) return res.status(500).json(out);
        return res.status(200).json({
          ...out,
          name: details.class.name,
          teacher_count: (details.teacher_ids || []).length,
          student_count: (details.student_ids || []).length
        });
      }

      // Hedef grup listesi (varsayılan: 5A 6A 6B 7A 8A 8B 8E 8F)
      const inst =
        resolveScopedInstitutionId(
          body.institution_id || institutionId || req.query.institution_id,
          actor.institution_id
        ) || null;
      let classQ = supabaseAdmin.from('classes').select('id,name,institution_id').order('name');
      if (inst) classQ = classQ.eq('institution_id', inst);
      const { data: classRows, error: cErr } = await classQ;
      if (cErr) return res.status(500).json({ error: cErr.message });

      const withTeachers = [];
      for (const row of classRows || []) {
        const { data: trows } = await supabaseAdmin
          .from('class_teachers')
          .select('teacher_id')
          .eq('class_id', row.id);
        withTeachers.push({
          ...row,
          teacher_ids: (trows || []).map((t) => t.teacher_id)
        });
      }

      const out = await clearTargetGroupClassSchedules({
        classes: withTeachers,
        keys: keys.length ? keys : CLEAR_SCHEDULE_CLASS_KEYS,
        fromDate: /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : undefined,
        dryRun
      });
      return res.status(200).json(out);
    }

    if (op === 'ensure-sessions-range') {
      const classId = String(body.class_id || '').trim();
      const from = String(body.date_from || body.from || '').trim().slice(0, 10);
      const to = String(body.date_to || body.to || '').trim().slice(0, 10);
      if (!classId) return res.status(400).json({ error: 'class_id_required' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        return res.status(400).json({ error: 'date_range_invalid' });
      }
      const details = await getClassDetails(classId);
      if (!details.class) return res.status(404).json({ error: 'class_not_found' });
      if (!(await canManageOrViewClassSessions(actor, role, details))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const instId =
        String(details.class.institution_id || institutionId || body.institution_id || '').trim() || null;
      if (instId) await backfillClassSessionInstitutionId(classId, instId);
      await backfillClassWeeklySlotMeetingLinks(classId);
      const sessionResult = await ensureClassSessionsForClassInRange(classId, from, to, {
        ignoreCancelled: body.ignore_cancelled !== false && body.ignoreCancelled !== false,
        purgeCancelled: Boolean(body.purge_cancelled ?? body.purgeCancelled)
      });
      const linkBackfill = await backfillClassSessionMeetingLinksInRange(classId, from, to);
      const consecutiveAlign = await backfillScheduledConsecutiveBbbAlignment(classId, from, to);
      const combinedAlign = await backfillCombinedClassBbbAlignment(
        classId,
        from,
        to,
        details.teacher_ids || []
      );
      return res.status(200).json({
        ok: true,
        ...sessionResult,
        sessions_link_backfilled: linkBackfill.updated || 0,
        consecutive_bbb_chains: consecutiveAlign.chains || 0,
        consecutive_bbb_aligned: consecutiveAlign.reset || 0,
        consecutive_bbb_skipped_live: consecutiveAlign.skipped_live || 0,
        combined_bbb_groups: combinedAlign.groups || 0,
        combined_bbb_aligned: combinedAlign.aligned || 0,
        combined_bbb_skipped_live: combinedAlign.skipped_live || 0
      });
    }

    if (op === 'sync-recordings-range') {
      if (!isAdminRole(role)) return res.status(403).json({ error: 'forbidden' });
      const classId = String(body.class_id || '').trim();
      const from = String(body.date_from || body.from || '').trim().slice(0, 10);
      const to = String(body.date_to || body.to || '').trim().slice(0, 10);
      const repair = body.repair === true || body.force === true || String(body.repair || '') === '1';
      if (!classId) return res.status(400).json({ error: 'class_id_required' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        return res.status(400).json({ error: 'date_range_invalid' });
      }
      const details = await getClassDetails(classId);
      if (!details.class) return res.status(404).json({ error: 'class_not_found' });
      if (!(await canManageOrViewClassSessions(actor, role, details))) {
        return res.status(403).json({ error: 'forbidden' });
      }

      const { data: sessions, error: sErr } = await supabaseAdmin
        .from('class_sessions')
        .select('*')
        .eq('class_id', classId)
        .gte('lesson_date', from)
        .lte('lesson_date', to)
        .eq('status', 'completed');
      if (sErr) return res.status(500).json({ error: sErr.message });

      let linked = 0;
      let skipped = 0;
      let missing = 0;
      let repaired = 0;
      let cleared = 0;
      const detailsOut = [];
      for (const row of sessions || []) {
        const existing = String(row.recording_link || '').trim();
        if (existing && !repair) {
          skipped += 1;
          continue;
        }
        if (existing && repair) {
          const rid = extractBbbRecordIdFromPlaybackUrl(existing);
          if (rid) {
            const ready = await isBbbRecordingMediaReady(rid);
            if (ready.ok) {
              skipped += 1;
              continue;
            }
            await ensureBbbRecordingPublishedAndReady(rid, { attempts: 4, waitMs: 2500 });
            const again = await isBbbRecordingMediaReady(rid);
            if (again.ok) {
              skipped += 1;
              repaired += 1;
              detailsOut.push({
                id: row.id,
                subject: row.subject,
                lesson_date: row.lesson_date,
                status: 'repaired_publish',
                recordId: rid
              });
              continue;
            }
          }
          await patchRowRecordingLink('class_sessions', row.id, null);
          cleared += 1;
          row.recording_link = null;
        }
        const join = String(row.meeting_link || '').trim();
        const platform = detectPlatform(join);
        if (platform === 'zoom' || platform === 'meet' || platform === 'teams') {
          skipped += 1;
          detailsOut.push({
            id: row.id,
            subject: row.subject,
            lesson_date: row.lesson_date,
            status: 'skipped_external',
            platform
          });
          continue;
        }
        try {
          const resolved = await resolveBbbRecordingPlaybackForSessionRow(row);
          if (!resolved?.playbackUrl) {
            missing += 1;
            detailsOut.push({
              id: row.id,
              subject: row.subject,
              lesson_date: row.lesson_date,
              start_time: row.start_time,
              status: 'recording_not_found',
              bbb_meeting_id: row.bbb_meeting_id || null
            });
            continue;
          }
          const rid = extractBbbRecordIdFromPlaybackUrl(resolved.playbackUrl);
          if (rid) {
            const ready = await isBbbRecordingMediaReady(rid);
            if (!ready.ok) {
              await ensureBbbRecordingPublishedAndReady(rid, { attempts: 3, waitMs: 2000 });
              const again = await isBbbRecordingMediaReady(rid);
              if (!again.ok) {
                missing += 1;
                detailsOut.push({
                  id: row.id,
                  subject: row.subject,
                  lesson_date: row.lesson_date,
                  start_time: row.start_time,
                  status: 'recording_media_not_ready',
                  recordId: rid,
                  bbb_meeting_id: row.bbb_meeting_id || null
                });
                continue;
              }
            }
          }
          await patchRowRecordingLink('class_sessions', row.id, resolved.playbackUrl);
          linked += 1;
          detailsOut.push({
            id: row.id,
            subject: row.subject,
            lesson_date: row.lesson_date,
            start_time: row.start_time,
            status: 'linked',
            matched_by: resolved.matchedBy,
            playbackUrl: resolved.playbackUrl
          });
        } catch (e) {
          missing += 1;
          detailsOut.push({
            id: row.id,
            subject: row.subject,
            lesson_date: row.lesson_date,
            status: 'error',
            error: e instanceof Error ? e.message : String(e)
          });
        }
      }

      return res.status(200).json({
        ok: true,
        class_id: classId,
        from,
        to,
        scanned: (sessions || []).length,
        linked,
        skipped,
        missing,
        repaired,
        cleared,
        details: detailsOut
      });
    }

    if (op === 'list-bbb-recordings-day') {
      if (!isAdminRole(role)) return res.status(403).json({ error: 'forbidden' });
      const day = String(body.date || body.day || '').trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return res.status(400).json({ error: 'date_invalid', hint: 'YYYY-MM-DD' });
      }
      const dayStart = Date.parse(`${day}T00:00:00+03:00`);
      const dayEnd = Date.parse(`${day}T23:59:59+03:00`);
      const rows = await listBbbRecordingsBetween(dayStart - 3600_000, dayEnd + 3600_000);
      const enriched = [];
      for (const r of rows) {
        let mediaReady = null;
        if (r.recordId) {
          mediaReady = (await isBbbRecordingMediaReady(r.recordId)).ok;
        }
        enriched.push({
          meetingId: r.meetingId,
          recordId: r.recordId,
          name: r.name,
          published: r.published,
          hasFormatUrl: Boolean(r.hasFormatUrl),
          mediaReady,
          startTimeMs: r.startTimeMs,
          endTimeMs: r.endTimeMs,
          start_tr: r.startTimeMs
            ? new Date(r.startTimeMs).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })
            : null,
          playbackUrl: r.playbackUrl
        });
      }
      return res.status(200).json({
        ok: true,
        date: day,
        count: enriched.length,
        recordings: enriched
      });
    }

    if (op === 'publish-bbb-recordings-day') {
      if (!isAdminRole(role)) return res.status(403).json({ error: 'forbidden' });
      const day = String(body.date || body.day || '').trim().slice(0, 10);
      const explicitIds = Array.isArray(body.record_ids)
        ? body.record_ids.map((x) => String(x || '').trim()).filter(Boolean)
        : [];
      let targets = [];
      if (explicitIds.length) {
        targets = explicitIds.slice(0, 30).map((recordId) => ({ recordId, name: null }));
      } else {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
          return res.status(400).json({ error: 'date_invalid', hint: 'YYYY-MM-DD veya record_ids' });
        }
        const dayStart = Date.parse(`${day}T00:00:00+03:00`);
        const dayEnd = Date.parse(`${day}T23:59:59+03:00`);
        const rows = await listBbbRecordingsBetween(dayStart - 3600_000, dayEnd + 3600_000);
        // Yalnızca format URL'si olmayanlar (CDN'de genelde eksik olanlar)
        targets = rows
          .filter((r) => r.recordId && !r.hasFormatUrl)
          .slice(0, Number(body.limit || 25))
          .map((r) => ({ recordId: r.recordId, name: r.name }));
      }
      const out = [];
      let ready = 0;
      let published = 0;
      let stillMissing = 0;
      for (const t of targets) {
        const before = await isBbbRecordingMediaReady(t.recordId, { timeoutMs: 4000 });
        if (before.ok) {
          ready += 1;
          out.push({ recordId: t.recordId, name: t.name, status: 'already_ready' });
          continue;
        }
        const result = await ensureBbbRecordingPublishedAndReady(t.recordId, {
          attempts: Math.min(3, Number(body.attempts || 2)),
          waitMs: Math.min(1500, Number(body.wait_ms || 600))
        });
        if (result.published) published += 1;
        if (result.ready) {
          ready += 1;
          out.push({
            recordId: t.recordId,
            name: t.name,
            status: 'published_ready',
            playbackUrl: buildBbbPresentationPlaybackUrl(t.recordId)
          });
        } else {
          stillMissing += 1;
          out.push({
            recordId: t.recordId,
            name: t.name,
            status: 'media_missing',
            published: result.published
          });
        }
      }
      return res.status(200).json({
        ok: true,
        date: day || null,
        scanned: targets.length,
        ready,
        published_attempts: published,
        still_missing: stillMissing,
        details: out
      });
    }

    if (op === 'set-attendance-prefs') {
      if (role !== 'admin' && role !== 'super_admin') {
        return res.status(403).json({ error: 'forbidden' });
      }
      let iid = institutionId ? String(institutionId).trim() : '';
      if (role === 'super_admin') {
        iid = String(body.institution_id || req.query.institution_id || '').trim();
      }
      if (!iid) return res.status(400).json({ error: 'institution_id_required' });
      if (!isUuid(iid)) {
        return res.status(400).json({
          error: 'invalid_institution_uuid',
          hint: 'Kurum kimliği UUID olmalı.'
        });
      }
      const auto = Object.prototype.hasOwnProperty.call(body, 'auto_whatsapp_absent')
        ? Boolean(body.auto_whatsapp_absent)
        : true;
      const { error: pe } = await supabaseAdmin.from('attendance_institution_prefs').upsert(
        {
          institution_id: iid,
          auto_whatsapp_absent: Boolean(auto),
          updated_at: new Date().toISOString()
        },
        { onConflict: 'institution_id' }
      );
      if (pe && !String(pe.message || '').toLowerCase().includes('relation') && !String(pe.message || '').includes('does not exist')) {
        return res.status(500).json({ error: pe.message });
      }
      return res.status(200).json({ ok: true, data: { institution_id: iid, auto_whatsapp_absent: Boolean(auto) } });
    }

    if (op === 'bulk-attendance-notify') {
      const allowed = ['teacher', 'coach', 'admin', 'super_admin'];
      if (!allowed.includes(role)) return res.status(403).json({ error: 'forbidden' });
      const targets = Array.isArray(body.targets) ? body.targets : [];
      if (!targets.length) return res.status(400).json({ error: 'targets_required' });
      const preset = String(body.message_preset || 'absent_standard').trim();
      const custom = String(body.custom_message || '').trim();
      const ctx = body.session_context && typeof body.session_context === 'object' ? body.session_context : {};
      const visible = await getVisibleStudentIdSet(supabaseAdmin, normalizeRole, actor, institutionId);
      const varsBase = {
        student_name: String(ctx.student_name || '{{student_name}}'),
        subject: String(ctx.subject || ''),
        lesson_time: String(ctx.lesson_time || ''),
        teacher_name: String(ctx.teacher_name || ''),
        lesson_date: String(ctx.lesson_date || ''),
        class_name: String(ctx.class_name || '')
      };
      const results = [];
      for (const t of targets) {
        const sid = String(t.student_id || '').trim();
        if (!sid) continue;
        if (visible && !visible.has(sid)) {
          results.push({ student_id: sid, ok: false, error: 'forbidden_student' });
          continue;
        }
        const { data: stu } = await supabaseAdmin
          .from('students')
          .select('id,name,phone,parent_phone,coach_id')
          .eq('id', sid)
          .maybeSingle();
        if (!stu) {
          results.push({ student_id: sid, ok: false, error: 'student_not_found' });
          continue;
        }
        const channels = String(t.channels || 'parent').trim().toLowerCase();
        const vars = {
          ...varsBase,
          student_name: stu.name || varsBase.student_name,
          subject: String(t.subject || varsBase.subject || ''),
          lesson_date: String(t.lesson_date || varsBase.lesson_date || ''),
          lesson_time: String(t.lesson_time || varsBase.lesson_time || ''),
          class_name: String(t.class_name || varsBase.class_name || ''),
          teacher_name: String(t.teacher_name || varsBase.teacher_name || '')
        };
        const rowPreset = String(t.message_preset || preset).trim();
        const rowCustom = String(t.custom_message || custom || '').trim();
        const text = buildAttendanceNotifyText(rowPreset, rowCustom, vars);
        const sendOne = async (phoneRaw) => {
          const e164 = normalizePhoneToE164(phoneRaw);
          if (!e164) return { ok: false, error: 'invalid_phone' };
          try {
            await sendMetaTextMessage({ toE164: e164, text });
            return { ok: true };
          } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : 'send_failed' };
          }
        };
        const rowResult = { student_id: sid, channels: [], parts: [], staff: [] };
        const notifyParent =
          channels === 'parent' ||
          channels === 'both' ||
          channels === 'parent_staff' ||
          (channels !== 'student' && channels !== 'parent' && channels !== 'both' && channels !== 'staff');
        const notifyStudent = channels === 'student' || channels === 'both';

        if (notifyStudent) {
          const r = await sendOne(stu.phone);
          rowResult.parts.push({ to: 'student', ...r });
        }
        if (notifyParent) {
          const r = await sendOne(stu.parent_phone);
          rowResult.parts.push({ to: 'parent', ...r });
        }
        rowResult.ok = rowResult.parts.some((p) => p.ok);
        rowResult.message = text;
        try {
          const kind =
            rowPreset === 'camera_off' || rowPreset === 'class_camera_off_notice'
              ? 'class_camera_off_notice'
              : 'class_absent_parent_notice';
          await supabaseAdmin.from('message_logs').insert({
            student_id: sid,
            kind,
            related_id: String(ctx.session_id || t.session_id || '') || null,
            message: text,
            status: rowResult.ok ? 'sent' : 'failed',
            log_date: new Date().toISOString().slice(0, 10),
            error: rowResult.ok ? null : rowResult.parts.map((p) => p.error).filter(Boolean).join('; ') || 'send_failed',
            phone: normalizePhoneToE164(stu.parent_phone) || normalizePhoneToE164(stu.phone)
          });
        } catch {
          /* gönderimi bozma */
        }
        results.push(rowResult);
      }
      return res.status(200).json({ ok: true, results });
    }

    if (op === 'create-class') {
      if (!isAdminRole(role)) return res.status(403).json({ error: 'forbidden' });
      const name = String(body.name || '').trim();
      if (!name) return res.status(400).json({ error: 'name_required' });
      const teacherIds = Array.isArray(body.teacher_ids) ? body.teacher_ids.map(String).filter(Boolean) : [];
      const studentIds = Array.isArray(body.student_ids) ? body.student_ids.map(String).filter(Boolean) : [];
      const classLevelRaw = String(body.class_level || '').trim() || null;
      const branchRaw = String(body.branch || '').trim() || null;
      const programIdRaw = String(body.program_id || '').trim() || null;

      let writeInstitutionId = institutionId;
      if (role === 'super_admin') {
        const bodyInst = String(body.institution_id || req.query.institution_id || '').trim();
        if (bodyInst) writeInstitutionId = bodyInst;
      }
      if (!writeInstitutionId) {
        return res.status(400).json({
          error: 'institution_id_required',
          message: 'Sınıf oluşturmak için üst menüden kurum seçin.'
        });
      }

      const baseRow = {
        institution_id: writeInstitutionId,
        name,
        description: String(body.description || '').trim() || null,
        created_by: actor.sub
      };

      if (programIdRaw) {
        const progErr = await validateClassProgram(programIdRaw, writeInstitutionId, { requireActive: true });
        if (progErr) return res.status(progErr.status).json({ error: progErr.error });
      }

      let insertRow = { ...baseRow, class_level: classLevelRaw, branch: branchRaw };
      if (programIdRaw) insertRow.program_id = programIdRaw;
      let usedMinimalClassesInsert = false;
      let { data: created, error: insErr } = await supabaseAdmin
        .from('classes')
        .insert(insertRow)
        .select('*')
        .maybeSingle();

      if (insErr && isMissingClassesOptionalColumnError(insErr)) {
        usedMinimalClassesInsert = true;
        ({ data: created, error: insErr } = await supabaseAdmin
          .from('classes')
          .insert(baseRow)
          .select('*')
          .maybeSingle());
      }

      if (insErr) {
        const mapped = mapClassesInsertError(insErr);
        console.warn('[class-live-lessons create-class]', insErr.code, insErr.message);
        return res.status(mapped.status).json(mapped.body);
      }
      if (!created?.id) {
        return res.status(500).json({ error: 'Sınıf kaydı oluşturulamadı (yanıt boş).' });
      }

      if (teacherIds.length) {
        const { error: tErr } = await supabaseAdmin
          .from('class_teachers')
          .insert(teacherIds.map((teacherId) => ({ class_id: created.id, teacher_id: teacherId })));
        if (tErr) {
          await supabaseAdmin.from('classes').delete().eq('id', created.id);
          console.warn('[class-live-lessons create-class] class_teachers', tErr);
          return res.status(400).json({
            error: `Öğretmen atanamadı (geçerli kullanıcı id gerekli): ${tErr.message}`,
            code: String(tErr.code || '')
          });
        }
      }
      if (studentIds.length) {
        const { error: sErr } = await supabaseAdmin
          .from('class_students')
          .insert(studentIds.map((studentId) => ({ class_id: created.id, student_id: studentId })));
        if (sErr) {
          await supabaseAdmin.from('class_teachers').delete().eq('class_id', created.id);
          await supabaseAdmin.from('classes').delete().eq('id', created.id);
          console.warn('[class-live-lessons create-class] class_students', sErr);
          return res.status(400).json({
            error: `Öğrenci atanamadı (geçerli öğrenci kaydı gerekli): ${sErr.message}`,
            code: String(sErr.code || '')
          });
        }
      }

      let responseRow = created;
      if (usedMinimalClassesInsert && (classLevelRaw || branchRaw)) {
        // program_id kolonu yoksa (SQL henüz çalışmadı) program sessizce atlanır
        const patch = {};
        if (classLevelRaw) patch.class_level = classLevelRaw;
        if (branchRaw) patch.branch = branchRaw;
        const { data: patched, error: pErr } = await supabaseAdmin
          .from('classes')
          .update(patch)
          .eq('id', created.id)
          .select('*')
          .maybeSingle();
        if (!pErr && patched) responseRow = patched;
      }

      return res.status(201).json({ data: responseRow });
    }

    if (op === 'update-class-members') {
      if (!isAdminRole(role)) return res.status(403).json({ error: 'forbidden' });
      const classId = String(body.class_id || '').trim();
      if (!classId) return res.status(400).json({ error: 'class_id_required' });
      const teacherIds = Array.isArray(body.teacher_ids) ? body.teacher_ids.map(String).filter(Boolean) : [];
      const studentIds = Array.isArray(body.student_ids) ? body.student_ids.map(String).filter(Boolean) : [];
      const studentSubjects =
        body.student_subjects && typeof body.student_subjects === 'object' ? body.student_subjects : null;

      await Promise.all([
        supabaseAdmin.from('class_teachers').delete().eq('class_id', classId),
        supabaseAdmin.from('class_students').delete().eq('class_id', classId)
      ]);
      if (teacherIds.length) {
        await supabaseAdmin
          .from('class_teachers')
          .insert(teacherIds.map((teacherId) => ({ class_id: classId, teacher_id: teacherId })));
      }
      if (studentIds.length) {
        const rows = studentIds.map((studentId) => {
          const row = { class_id: classId, student_id: studentId };
          if (studentSubjects && Object.prototype.hasOwnProperty.call(studentSubjects, studentId)) {
            const subs = studentSubjects[studentId];
            row.subjects = Array.isArray(subs) ? subs.map(String).filter(Boolean) : [];
          }
          return row;
        });
        await supabaseAdmin.from('class_students').insert(rows);
        // Sınıfa eklenen kurumsuz öğrenciye sınıfın kurumunu yaz (yoksa ders/sınıf ekranlarında görünmez).
        const { data: memberClass } = await supabaseAdmin
          .from('classes')
          .select('institution_id')
          .eq('id', classId)
          .maybeSingle();
        await fillMissingStudentInstitution(studentIds, memberClass?.institution_id);
      }
      if (Object.prototype.hasOwnProperty.call(body, 'class_level') || Object.prototype.hasOwnProperty.call(body, 'branch') || Object.prototype.hasOwnProperty.call(body, 'name') || Object.prototype.hasOwnProperty.call(body, 'program_id')) {
        const clsPatch = {};
        if (Object.prototype.hasOwnProperty.call(body, 'program_id')) {
          const nextProgram = String(body.program_id || '').trim() || null;
          if (nextProgram) {
            const { data: clsInst } = await supabaseAdmin
              .from('classes')
              .select('institution_id')
              .eq('id', classId)
              .maybeSingle();
            const progErr = await validateClassProgram(nextProgram, clsInst?.institution_id || null, {
              requireActive: false
            });
            if (progErr) return res.status(progErr.status).json({ error: progErr.error });
          }
          clsPatch.program_id = nextProgram;
        }
        if (Object.prototype.hasOwnProperty.call(body, 'class_level'))
          clsPatch.class_level = String(body.class_level || '').trim() || null;
        if (Object.prototype.hasOwnProperty.call(body, 'branch'))
          clsPatch.branch = String(body.branch || '').trim() || null;
        if (Object.prototype.hasOwnProperty.call(body, 'name')) {
          const nextName = String(body.name || '').trim();
          if (!nextName) {
            return res.status(400).json({ error: 'name_required', hint: 'Sınıf adı boş olamaz.' });
          }
          clsPatch.name = nextName;
        }
        const { error: clsErr } = await supabaseAdmin.from('classes').update(clsPatch).eq('id', classId);
        if (clsErr) {
          const mapped = mapClassesInsertError(clsErr);
          return res.status(mapped.status).json(mapped.body);
        }
      }
      return res.status(200).json({ ok: true });
    }

    /**
     * Öğrenciyi tek bir şube/gruba ekle (Program → Seviye → Grup seçimi).
     * Öğrencinin kaydı ve diğer sınıf üyelikleri değişmez; yalnız bu grup için class_students satırı eklenir.
     */
    if (op === 'add-student-to-class' || op === 'remove-student-from-class') {
      if (!isAdminRole(role)) return res.status(403).json({ error: 'forbidden' });
      const classId = String(body.class_id || '').trim();
      const studentId = String(body.student_id || '').trim();
      if (!classId || !studentId) return res.status(400).json({ error: 'class_id_and_student_id_required' });
      const { data: cls, error: cErr } = await supabaseAdmin
        .from('classes')
        .select('*')
        .eq('id', classId)
        .maybeSingle();
      if (cErr) return res.status(500).json({ error: cErr.message });
      if (!cls) return res.status(404).json({ error: 'Grup bulunamadı.' });
      if (cls.institution_id && !hasClassInstitutionAccess(actor, role, roleTags, cls.institution_id)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      if (op === 'remove-student-from-class') {
        const { error: dErr } = await supabaseAdmin
          .from('class_students')
          .delete()
          .eq('class_id', classId)
          .eq('student_id', studentId);
        if (dErr) return res.status(500).json({ error: dErr.message });
        return res.status(200).json({ ok: true });
      }
      const { data: student, error: sErr } = await supabaseAdmin
        .from('students')
        .select('id, institution_id, deleted_at')
        .eq('id', studentId)
        .maybeSingle();
      if (sErr) return res.status(500).json({ error: sErr.message });
      let program = null;
      if (cls.program_id) {
        const { data: p } = await supabaseAdmin
          .from('edu_programs')
          .select('id, is_active')
          .eq('id', cls.program_id)
          .maybeSingle();
        program = p || null;
      }
      const ruleErr = checkMembershipTarget({ cls, student, program });
      if (ruleErr) return res.status(ruleErr.status).json({ error: ruleErr.error });
      const { data: existing } = await supabaseAdmin
        .from('class_students')
        .select('id')
        .eq('class_id', classId)
        .eq('student_id', studentId)
        .maybeSingle();
      if (existing) return res.status(200).json({ ok: true, already: true });
      const { error: iErr } = await supabaseAdmin
        .from('class_students')
        .insert({ class_id: classId, student_id: studentId });
      if (iErr) {
        if (String(iErr.code) === '23505') return res.status(200).json({ ok: true, already: true });
        return res.status(500).json({ error: iErr.message });
      }
      return res.status(201).json({ ok: true });
    }

    if (op === 'create-session') {
      const classId = String(body.class_id || '').trim();
      if (!classId) return res.status(400).json({ error: 'class_id_required' });
      const details = await getClassDetails(classId);
      if (!details.class) return res.status(404).json({ error: 'class_not_found' });
      if (!canAssignAnyClassTeacher(role, roleTags) && !details.teacher_ids.includes(actor.sub)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const teacherIdRaw = String(body.teacher_id || '').trim();
      /** Etüt: öğretmen seçmek zorunlu değil (öğretmensiz ortak etüt). */
      const etutOgretmensiz = isEtutSubject(body.subject);
      if (canAssignAnyClassTeacher(role, roleTags) && !teacherIdRaw && !etutOgretmensiz) {
        return res.status(400).json({
          error: 'teacher_required',
          message: 'Öğretmen seçin. Sınıftaki ilk öğretmene otomatik atanmaz.'
        });
      }
      const teacherId = (canAssignAnyClassTeacher(role, roleTags) ? teacherIdRaw : actor.sub) || null;
      if (!teacherId && !etutOgretmensiz) return res.status(400).json({ error: 'teacher_required' });
      if (teacherId && canAssignAnyClassTeacher(role, roleTags) && details.teacher_ids.length && !details.teacher_ids.includes(teacherId)) {
        await ensureClassTeacherLink(classId, teacherId);
      }
      const date = String(body.lesson_date || '').trim();
      const start = hhmmss(body.start_time, '09:00:00');
      const duration = Math.max(15, Number(body.duration_minutes || 40));
      const end = hhmmss(body.end_time, addMinutesToTime(start, duration));
      const subject = String(body.subject || '').trim();
      const manualMeetingLink = String(body.meeting_link || '').trim();
      if (!date || !subject) {
        return res.status(400).json({ error: 'lesson_date_subject_meeting_link_required' });
      }
      let meetingLink;
      let meetingLinkModerator = null;
      let autoBbb = null;
      const resolved = await resolveClassMeetingLinkFromRequest({
        manualLink: manualMeetingLink,
        subject,
        className: details.class?.name || '',
        classLevel: details.class?.class_level || '',
        teacherId,
        durationMinutes: resolveBbbMeetingDurationMinutes(duration),
        meetingKeyPrefix: `classsession${classId}`,
        lessonDate: date,
        startTime: start
      });
      if (!resolved.ok) {
        return res.status(resolved.code === 'bbb_create_failed' ? 502 : 400).json({
          error: resolved.error,
          code: resolved.code
        });
      }
      meetingLink = resolved.meetingLink;
      meetingLinkModerator = resolved.meetingLinkModerator;
      autoBbb = resolved.autoBbb;
      const { data, error } = await insertOneOptionalModerator('class_sessions', {
          class_id: classId,
          institution_id: details.class.institution_id || institutionId,
          lesson_date: date,
          start_time: start,
          end_time: end,
          subject,
          teacher_id: teacherId,
          meeting_link: meetingLink,
          ...(meetingLinkModerator ? { meeting_link_moderator: meetingLinkModerator } : {}),
          ...bbbFieldsFromResolved(resolved),
          homework: String(body.homework || '').trim() || null,
          status: 'scheduled'
        });
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ data, auto_bbb: autoBbb });
    }

    if (op === 'send-lesson-reminder') {
      const sessionId = String(body.session_id || '').trim();
      if (!sessionId) return res.status(400).json({ error: 'session_id_required' });

      const { data: session } = await supabaseAdmin
        .from('class_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();
      if (!session) return res.status(404).json({ error: 'session_not_found' });
      if (String(session.status || '') !== 'scheduled') {
        return res.status(400).json({ error: 'session_not_scheduled' });
      }

      const details = await getClassDetails(session.class_id);
      if (!isAdminRole(role) && session.teacher_id !== actor.sub && !details.teacher_ids.includes(actor.sub)) {
        return res.status(403).json({ error: 'forbidden' });
      }

      if (session.reminder_sent) {
        return res.status(200).json({
          ok: true,
          skipped: 'already_sent',
          reminder_sent: true,
          sent_count: 0,
          failed_count: 0
        });
      }

      if (shouldSkipClassLessonReminder(session.subject)) {
        return res.status(200).json({
          ok: true,
          skipped: 'excluded_subject',
          reminder_sent: false,
          sent_count: 0,
          failed_count: 0,
          message: 'Rehberlik derslerine grup hatırlatması gönderilmez.'
        });
      }

      const templateRow = await loadClassLessonReminderTemplate();
      const tplCheck = validateClassLessonReminderTemplate(templateRow);
      if (!tplCheck.ok) {
        return res.status(400).json({ error: tplCheck.code });
      }

      const enrollmentRows = await loadClassStudentSubjectRows([session.class_id]);
      const subjectMap = buildClassStudentSubjectMap(enrollmentRows);
      const studentIds = filterStudentIdsForClassSubject(
        subjectMap,
        session.class_id,
        session.subject,
        details.student_ids || []
      );
      const { data: students } = studentIds.length
        ? await supabaseAdmin
            .from('students')
            .select('id,name,phone,parent_phone')
            .in('id', studentIds)
        : { data: [] };
      const studentById = new Map((students || []).map((s) => [String(s.id), s]));
      const className = details.class?.name || 'Sınıf';

      const result = await sendClassLessonReminderForSession({
        session,
        templateRow,
        className,
        studentIds,
        studentById,
        applyConsecutiveSkip: false,
        source: 'manual'
      });

      const reminderMarked = await markClassSessionReminderSent(session.id, result);
      const sentCount = result.log.filter((x) => x.ok === true && !x.skipped).length;
      const failedCount = result.log.filter((x) => x.error && !x.skipped).length;

      return res.status(200).json({
        ok: sentCount > 0,
        reminder_sent: reminderMarked,
        sent_count: sentCount,
        failed_count: failedCount,
        students_in_class: studentIds.length,
        details: result.log
      });
    }

    if (op === 'bbb-sync-attendance') {
      if (!isBbbAutoAttendanceEnabled()) {
        return res.status(403).json({ error: 'bbb_auto_attendance_disabled' });
      }
      const sessionId = String(body.session_id || '').trim();
      if (!sessionId) return res.status(400).json({ error: 'session_id_required' });
      const { data: session } = await supabaseAdmin
        .from('class_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();
      if (!session) return res.status(404).json({ error: 'session_not_found' });
      const details = await getClassDetails(session.class_id);
      if (!isAdminRole(role) && session.teacher_id !== actor.sub && !details.teacher_ids.includes(actor.sub)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      await pollBbbPresenceForSession(session);
      const { data: fresh } = await supabaseAdmin
        .from('class_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();
      const row = fresh || session;
      const className = details.class?.name || 'Sınıf';
      const studentIds = details.student_ids || [];

      let early = { ok: true, skipped: 'not_scheduled' };
      if (String(row.status) === 'scheduled') {
        early = await applyEarlyBbbAbsentCheck(row, studentIds, className);
      }

      const result = await applyAutoAttendanceForClassSession(row, studentIds, className, {
        force: String(row.status) === 'completed'
      });

      const guests = { ok: true, detected: 0, reason: 'manual_only' };

      return res.status(200).json({
        ok: true,
        early_absent: early,
        final_attendance: result,
        guests
      });
    }

    if (op === 'mark-attendance') {
      const sessionId = String(body.session_id || '').trim();
      const rows = Array.isArray(body.attendance) ? body.attendance : [];
      if (!sessionId || !rows.length) return res.status(400).json({ error: 'session_id_and_attendance_required' });
      const { data: session } = await supabaseAdmin
        .from('class_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();
      if (!session) return res.status(404).json({ error: 'session_not_found' });
      const details = await getClassDetails(session.class_id);
      if (!isAdminRole(role) && session.teacher_id !== actor.sub && !details.teacher_ids.includes(actor.sub)) {
        return res.status(403).json({ error: 'forbidden' });
      }

      let priorRows = null;
      {
        const priorRes = await supabaseAdmin
          .from('class_session_attendance')
          .select('student_id,status,camera_status')
          .eq('session_id', sessionId);
        if (priorRes.error && String(priorRes.error.message || '').toLowerCase().includes('camera_status')) {
          const fallback = await supabaseAdmin
            .from('class_session_attendance')
            .select('student_id,status')
            .eq('session_id', sessionId);
          priorRows = fallback.data;
        } else {
          priorRows = priorRes.data;
        }
      }
      const priorByStudent = new Map(
        (priorRows || []).map((r) => [
          String(r.student_id),
          { status: String(r.status || ''), camera_status: r.camera_status ?? null }
        ])
      );

      const nameById = new Map();
      for (const r of rows) {
        const sid = String(r.student_id || '').trim();
        const nm = String(r.student_name || r.name || '').trim();
        if (sid && nm) nameById.set(sid, nm);
      }

      const prepared = [];
      for (const r of rows) {
        const studentId = String(r.student_id || '').trim();
        if (!studentId) continue;
        const status = normalizeAttendanceStatus(r.status);
        // Eksik kamera → on (Kaydet engellenmesin; öğretmen sonradan kapalıya çekebilir)
        const camera_status = normalizeCameraStatus(status, r.camera_status);
        prepared.push({
          session_id: sessionId,
          student_id: studentId,
          status,
          camera_status:
            status === 'absent' || status === 'excused'
              ? 'n_a'
              : camera_status === 'off'
                ? 'off'
                : 'on',
          marked_by: actor.sub,
          marked_at: new Date().toISOString(),
          student_name: nameById.get(studentId) || null
        });
      }

      if (!prepared.length) return res.status(400).json({ error: 'session_id_and_attendance_required' });

      const upsertPayload = prepared.map(({ student_name: _n, ...rest }) => rest);
      const { error } = await upsertAttendanceRows(upsertPayload);
      if (error) return res.status(500).json({ error: error.message });

      const instKey = session.institution_id != null ? String(session.institution_id).trim() : '';
      const className = details.class?.name || 'Sınıf';
      const plan = computeAttendanceNotifyPlan(priorByStudent, prepared);
      const summary = buildAttendanceSummary(prepared);

      /** Deneme dersi öğrencileri (Kullanıcı Yönetimi → kayıt durumu "Deneme dersi") */
      let trialStudents = new Map();
      try {
        trialStudents = await loadTrialStudents(prepared.map((r) => r.student_id));
      } catch (e) {
        console.warn('[class-live-lessons] deneme öğrencileri:', e?.message || e);
      }
      const trialIds = new Set(trialStudents.keys());
      // Koç özetinde deneme öğrencileri "(Deneme dersi)" etiketiyle görünsün
      // Koç özeti: yalnız bu istekteki satırlar değil, dersin tam listesi (kayıtlı + işaretlenmemiş)
      let coachBaseRows = prepared;
      let rosterTrialIds = new Set();
      try {
        const full = await loadCoachSummaryFullRows({ session, prepared });
        if (full.rows.length) coachBaseRows = full.rows;
        rosterTrialIds = full.trialIds;
      } catch (e) {
        console.warn('[class-live-lessons] koç özeti tam liste:', e?.message || e);
      }
      const coachRows = coachBaseRows.map((r) =>
        trialIds.has(String(r.student_id)) || rosterTrialIds.has(String(r.student_id))
          ? {
              ...r,
              student_name: `${r.student_name || trialStudents.get(String(r.student_id))?.name || 'Öğrenci'} (${TRIAL_LABEL})`
            }
          : r
      );

      /** Yoklama DB'de; koç özeti önce (timeout’ta kaybolmasın), sonra veli bildirimleri */
      const runNotices = async () => {
        const warnings = [];
        const studentIdsForCoach = coachRows.map((r) => r.student_id);

        /** @type {object|null} */
        let coach_whatsapp = null;
        // Koç tam özeti her Kaydet’te dene (message_logs already_sent ile tek sefer)
        try {
          coach_whatsapp = await sendCoachLessonAttendanceSummary({
            session,
            className,
            rows: coachRows,
            studentIds: studentIdsForCoach,
            institutionId: instKey,
            forceResend: coachSummaryShouldRefresh(priorByStudent, prepared)
          });
          if (coach_whatsapp?.warning) warnings.push(coach_whatsapp.warning);
        } catch (e) {
          coach_whatsapp = { ok: false, note: e instanceof Error ? e.message : 'exception' };
          warnings.push('Yoklama kaydedildi ancak koç WhatsApp bildirimi gönderilemedi.');
        }

        /** Deneme dersi raporu → öğrencinin koçu + kurum yöneticileri + süper yöneticiler (gateway) */
        /** @type {object|null} */
        let trial_report = null;
        if (trialIds.size && trialRowsNeedingReport(priorByStudent, prepared, trialIds)) {
          try {
            trial_report = await sendTrialLessonReport({
              session,
              className,
              teacherName: await resolveTeacherName(session.teacher_id),
              rows: prepared,
              trialStudents,
              institutionId: instKey || null
            });
            if (!trial_report.ok && !trial_report.skipped) {
              warnings.push('Deneme dersi raporu WhatsApp ile gönderilemedi.');
            } else if (trial_report.skipped === 'no_recipient_phone') {
              warnings.push('Deneme dersi raporu için koç / yönetici telefonu bulunamadı.');
            }
          } catch (e) {
            trial_report = { ok: false, note: e instanceof Error ? e.message : 'exception' };
            warnings.push('Deneme dersi raporu gönderilemedi.');
          }
        }

        /** Deneme süresi doldu mu? (3 farklı günde katıldı) → admin + süper admin uyarısı, öğrenci başına bir kez */
        /** @type {object|null} */
        let trial_period = null;
        const attendedTrialIds = prepared
          .filter((r) => trialIds.has(String(r.student_id)) && (r.status === 'present' || r.status === 'late'))
          .map((r) => String(r.student_id));
        if (attendedTrialIds.length) {
          try {
            trial_period = await runTrialPeriodAlerts({ studentIds: attendedTrialIds });
          } catch (e) {
            console.warn('[class-live-lessons] deneme süresi uyarısı:', e?.message || e);
          }
        }

        /** @type {{ student_id: string, ok: boolean, note?: string|null, skipped?: string }[]} */
        const camera_whatsapp = [];
        for (const row of plan.newlyCameraOff || []) {
          try {
            const r = await sendCameraOffNoticeForStudent({
              session,
              className,
              studentId: row.student_id,
              institutionId: instKey,
              studentName: row.student_name
            });
            camera_whatsapp.push({
              student_id: row.student_id,
              ok: Boolean(r.ok),
              note: r.ok ? null : r.note || null,
              skipped: r.skipped
            });
          } catch (e) {
            camera_whatsapp.push({
              student_id: row.student_id,
              ok: false,
              note: e instanceof Error ? e.message : 'exception'
            });
          }
        }

        /** @type {{ student_id: string, ok: boolean, note?: string|null, error_code?: string|null, skipped?: string }[]} */
        const absent_whatsapp = [];
        for (const row of plan.newlyAbsent) {
          try {
            const r = await sendAbsentNoticeForStudent({
              session,
              className,
              studentId: row.student_id,
              institutionId: instKey
            });
            absent_whatsapp.push({
              student_id: row.student_id,
              ok: Boolean(r.ok),
              note: r.ok ? null : r.note || null,
              error_code: r.ok ? null : r.error_code || null,
              skipped: r.skipped
            });
          } catch (e) {
            absent_whatsapp.push({
              student_id: row.student_id,
              ok: false,
              note: e instanceof Error ? e.message : 'exception'
            });
          }
        }

        /** @type {{ student_id: string, ok: boolean, note?: string|null, skipped?: string }[]} */
        const late_whatsapp = [];
        for (const row of plan.lateFromAbsent) {
          try {
            const r = await sendLateArrivalUpdateForStudent({
              session,
              className,
              studentId: row.student_id,
              institutionId: instKey,
              cameraStatus: row.camera_status
            });
            late_whatsapp.push({
              student_id: row.student_id,
              ok: Boolean(r.ok),
              note: r.ok ? null : r.note || null,
              skipped: r.skipped
            });
          } catch (e) {
            late_whatsapp.push({
              student_id: row.student_id,
              ok: false,
              note: e instanceof Error ? e.message : 'exception'
            });
          }
        }

        // absent→late kısa koç delta (tam özete ek)
        if (plan.sendCoachLateDelta) {
          try {
            const delta = await sendCoachLateArrivalDelta({
              session,
              className,
              lateRows: plan.lateFromAbsent,
              allRows: prepared,
              studentIds: studentIdsForCoach,
              institutionId: instKey
            });
            if (delta?.warning) warnings.push(delta.warning);
            // İlk kayıttaki tam özet yoksa delta bilgisini yüzeyde tut
            if (!coach_whatsapp?.ok && delta) {
              coach_whatsapp = {
                ...(coach_whatsapp && typeof coach_whatsapp === 'object' ? coach_whatsapp : {}),
                ...delta,
                coach_summary: coach_whatsapp,
                late_delta: true
              };
            } else if (coach_whatsapp && typeof coach_whatsapp === 'object') {
              coach_whatsapp = { ...coach_whatsapp, late_delta: delta };
            }
          } catch (e) {
            warnings.push(
              `Koç geç-katılım güncellemesi gönderilemedi: ${e instanceof Error ? e.message : 'exception'}`
            );
          }
        }

        return { absent_whatsapp, late_whatsapp, camera_whatsapp, coach_whatsapp, trial_report, trial_period, warnings };
      };

      let noticeResult = {
        absent_whatsapp: [],
        late_whatsapp: [],
        camera_whatsapp: [],
        coach_whatsapp: null,
        warnings: /** @type {string[]} */ ([])
      };
      let noticeTimer = null;
      try {
        noticeResult = await Promise.race([
          runNotices().finally(() => {
            if (noticeTimer) clearTimeout(noticeTimer);
          }),
          new Promise((resolve) => {
            noticeTimer = setTimeout(
              () =>
                resolve({
                  absent_whatsapp: [],
                  late_whatsapp: [],
                  camera_whatsapp: [],
                  coach_whatsapp: null,
                  warnings: [
                    'Yoklama kaydedildi; WhatsApp bildirimleri zaman aşımına uğradı (arka planda devam edebilir).'
                  ]
                }),
              25000
            );
          })
        ]);
      } catch (e) {
        if (noticeTimer) clearTimeout(noticeTimer);
        noticeResult = {
          absent_whatsapp: [],
          late_whatsapp: [],
          camera_whatsapp: [],
          coach_whatsapp: { ok: false, note: e instanceof Error ? e.message : 'exception' },
          warnings: ['Yoklama kaydedildi ancak bildirimler gönderilemedi.']
        };
      }

      return res.status(200).json({
        ok: true,
        suggest_notify: plan.newlyAbsent.length > 0 || (plan.newlyCameraOff || []).length > 0,
        summary,
        absent_whatsapp: noticeResult.absent_whatsapp,
        late_whatsapp: noticeResult.late_whatsapp,
        camera_whatsapp: noticeResult.camera_whatsapp,
        coach_whatsapp: noticeResult.coach_whatsapp,
        trial_report: noticeResult.trial_report || null,
        trial_period: noticeResult.trial_period || null,
        trial_student_ids: [...trialIds],
        warnings: noticeResult.warnings,
        notify_plan: {
          newly_absent: plan.newlyAbsent.length,
          newly_camera_off: (plan.newlyCameraOff || []).length,
          late_from_absent: plan.lateFromAbsent.length,
          unchanged_absent: plan.unchangedAbsent.length,
          coach_full_summary: plan.sendCoachFullSummary,
          coach_late_delta: plan.sendCoachLateDelta
        }
      });
    }

    if (op === 'set-homework') {
      const sessionId = String(body.session_id || '').trim();
      if (!sessionId) return res.status(400).json({ error: 'session_id_required' });
      const { data: session } = await supabaseAdmin
        .from('class_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();
      if (!session) return res.status(404).json({ error: 'session_not_found' });
      const details = await getClassDetails(session.class_id);
      if (!isAdminRole(role) && session.teacher_id !== actor.sub && !details.teacher_ids.includes(actor.sub)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const { data, error } = await supabaseAdmin
        .from('class_sessions')
        .update({
          homework: String(body.homework || '').trim() || null,
          updated_at: new Date().toISOString()
        })
        .eq('id', sessionId)
        .select('*')
        .maybeSingle();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ data });
    }

    if (op === 'create-slot') {
      const classId = String(body.class_id || '').trim();
      if (!classId) return res.status(400).json({ error: 'class_id_required' });
      const details = await getClassDetails(classId);
      if (!details.class) return res.status(404).json({ error: 'class_not_found' });
      if (!canAssignAnyClassTeacher(role, roleTags) && !details.teacher_ids.includes(actor.sub)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const teacherIdRaw = String(body.teacher_id || '').trim();
      /** Etüt: öğretmen seçmek zorunlu değil (öğretmensiz ortak etüt). */
      const etutOgretmensiz = isEtutSubject(body.subject);
      if (canAssignAnyClassTeacher(role, roleTags) && !teacherIdRaw && !etutOgretmensiz) {
        return res.status(400).json({
          error: 'teacher_required',
          message: 'Öğretmen seçin. Sınıftaki ilk öğretmene otomatik atanmaz.'
        });
      }
      const teacherId = (canAssignAnyClassTeacher(role, roleTags) ? teacherIdRaw : actor.sub) || null;
      if (!teacherId && !etutOgretmensiz) return res.status(400).json({ error: 'teacher_required' });
      if (teacherId && canAssignAnyClassTeacher(role, roleTags) && details.teacher_ids.length && !details.teacher_ids.includes(teacherId)) {
        // Sınıfa atanmamış öğretmeni de seçebilir; class_teachers'a ekle
        await ensureClassTeacherLink(classId, teacherId);
      }
      const dayOfWeek = Number(body.day_of_week);
      if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 7) {
        return res.status(400).json({ error: 'day_of_week_invalid' });
      }
      const start = hhmmss(body.start_time, '10:00:00');
      const end = hhmmss(body.end_time, addMinutesToTime(start, Math.max(15, Number(body.duration_minutes || 40))));
      const subject = String(body.subject || '').trim();
      const manualMeetingLink = String(body.meeting_link || '').trim();
      const duration = Math.max(15, Number(body.duration_minutes || 40));
      if (!subject) return res.status(400).json({ error: 'subject_meeting_link_required' });

      let meetingLink;
      let meetingLinkModerator = null;
      let autoBbb = null;
      const resolved = await resolveClassMeetingLinkFromRequest({
        manualLink: manualMeetingLink,
        subject,
        className: details.class?.name || '',
        classLevel: details.class?.class_level || '',
        teacherId,
        durationMinutes: resolveBbbMeetingDurationMinutes(duration),
        meetingKeyPrefix: `classslot${classId}`,
        dayOfWeek,
        startTime: start
      });
      if (!resolved.ok) {
        return res.status(resolved.code === 'bbb_create_failed' ? 502 : 400).json({
          error: resolved.error,
          code: resolved.code
        });
      }
      meetingLink = resolved.meetingLink;
      meetingLinkModerator = resolved.meetingLinkModerator;
      autoBbb = resolved.autoBbb;

      const { data: sameTeacherSlots, error: cErr } = teacherId
        ? await supabaseAdmin
            .from('class_weekly_slots')
            .select('id,class_id,subject,start_time,end_time')
            .eq('teacher_id', teacherId)
            .eq('day_of_week', dayOfWeek)
        : { data: [], error: null };
      if (cErr) return res.status(500).json({ error: cErr.message });
      const slotHit = findBlockingTeacherRow({
        start,
        end,
        subject,
        ownClassId: classId,
        rows: sameTeacherSlots || []
      });
      if (
        !isSolutionLessonSubject(subject) &&
        !isSharedMultiClassSubject(subject) &&
        slotHit
      ) {
        return res.status(409).json({
          error: await teacherConflictMessage({ teacherId, row: slotHit, weekly: true, dayOfWeek }),
          code: 'teacher_time_conflict'
        });
      }

      const { data, error } = await insertOneOptionalModerator('class_weekly_slots', {
          class_id: classId,
          institution_id: details.class.institution_id || institutionId,
          day_of_week: dayOfWeek,
          start_time: start,
          end_time: end,
          subject,
          teacher_id: teacherId,
          meeting_link: meetingLink,
          ...(meetingLinkModerator ? { meeting_link_moderator: meetingLinkModerator } : {}),
          ...bbbFieldsFromResolved(resolved),
          homework: String(body.homework || '').trim() || null
        });
      if (error) return res.status(500).json({ error: error.message });
      if (teacherId && classId) await ensureClassTeacherLink(classId, teacherId);
      return res.status(201).json({ data, auto_bbb: autoBbb });
    }

    /**
     * Tarihli oturumları toplu oluşturur: tekrarlanmıyorsa yalnızca başlangıç günü,
     * repeat_interval_days 7 = haftalık, 15 = 15 günlük vb.
     */
    if (op === 'bulk-schedule-sessions') {
      const classId = String(body.class_id || '').trim();
      if (!classId) return res.status(400).json({ error: 'class_id_required' });
      const details = await getClassDetails(classId);
      if (!details.class) return res.status(404).json({ error: 'class_not_found' });
      if (!canAssignAnyClassTeacher(role, roleTags) && !details.teacher_ids.includes(actor.sub)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const teacherIdRaw = String(body.teacher_id || '').trim();
      /** Etüt: öğretmen seçmek zorunlu değil (öğretmensiz ortak etüt). */
      const etutOgretmensiz = isEtutSubject(body.subject);
      if (canAssignAnyClassTeacher(role, roleTags) && !teacherIdRaw && !etutOgretmensiz) {
        return res.status(400).json({
          error: 'teacher_required',
          message: 'Öğretmen seçin. Sınıftaki ilk öğretmene otomatik atanmaz.'
        });
      }
      const teacherId = (canAssignAnyClassTeacher(role, roleTags) ? teacherIdRaw : actor.sub) || null;
      if (!teacherId && !etutOgretmensiz) return res.status(400).json({ error: 'teacher_required' });
      if (teacherId && canAssignAnyClassTeacher(role, roleTags) && details.teacher_ids.length && !details.teacher_ids.includes(teacherId)) {
        await ensureClassTeacherLink(classId, teacherId);
      }

      const startDate = String(body.lesson_date || body.lesson_date_start || '').trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
        return res.status(400).json({ error: 'lesson_date_invalid' });
      }
      const rawInterval = Number(body.repeat_interval_days);
      const repeatInterval = Number.isFinite(rawInterval) && rawInterval >= 0 ? Math.floor(rawInterval) : 0;
      const ALLOWED = [0, 7, 15];
      if (!ALLOWED.includes(repeatInterval)) {
        return res.status(400).json({ error: 'repeat_interval_days_invalid', allowed: ALLOWED });
      }
      let occurrences = Math.floor(Number(body.occurrences ?? (repeatInterval === 0 ? 1 : 8)));
      if (repeatInterval === 0) occurrences = 1;
      if (!Number.isFinite(occurrences) || occurrences < 1) occurrences = 1;
      occurrences = Math.min(occurrences, 52);

      const start = hhmmss(body.start_time, '10:00:00');
      const duration = Math.max(15, Number(body.duration_minutes || 40));
      const end = hhmmss(body.end_time, addMinutesToTime(start, duration));
      const subject = String(body.subject || '').trim();
      const manualMeetingLink = String(body.meeting_link || '').trim();
      if (!subject) return res.status(400).json({ error: 'subject_meeting_link_required' });

      let meetingLink;
      let meetingLinkModerator = null;
      let autoBbb = null;
      const resolved = await resolveClassMeetingLinkFromRequest({
        manualLink: manualMeetingLink,
        subject,
        className: details.class?.name || '',
        classLevel: details.class?.class_level || '',
        teacherId,
        durationMinutes: resolveBbbMeetingDurationMinutes(duration),
        meetingKeyPrefix: `classbulk${classId}`,
        lessonDate: startDate,
        startTime: start
      });
      if (!resolved.ok) {
        return res.status(resolved.code === 'bbb_create_failed' ? 502 : 400).json({
          error: resolved.error,
          code: resolved.code
        });
      }
      meetingLink = resolved.meetingLink;
      meetingLinkModerator = resolved.meetingLinkModerator;
      autoBbb = resolved.autoBbb;

      const scheduleBatchId = randomUUID();
      const rowsToInsert = [];
      const skipped = [];
      /** Panelde "Ortak ders olarak ekle" ile gelir: başka sınıftaki çakışmada aynı odayı paylaş. */
      const sharedRequested = body.shared_lesson === true || body.shared_lesson === 'true';
      const sharedWith = [];
      for (let i = 0; i < occurrences; i++) {
        const lessonDate =
          repeatInterval === 0 ? startDate : addDaysIsoDate(startDate, i * repeatInterval);
        if (!lessonDate) {
          return res.status(400).json({ error: 'date_compute_failed' });
        }
        const clash = await teacherTimeConflictOnDate({
          teacherId,
          lessonDate,
          start,
          end,
          subject,
          sameClassId: classId
        });
        /**
         * Ortak ders: öğretmen bu saatte BAŞKA bir sınıfta derste ise yeni oturum yine eklenir
         * ve mevcut dersin odası (link / BBB) paylaşılır; iki sınıf aynı canlı derse girer.
         * Aynı sınıfın kendi dersiyle çakışma ortak ders sayılmaz, atlanır.
         */
        let sharedRoomFields = null;
        if (!clash.ok) {
          const conflictClassId = String(clash.conflict?.class_id || '').trim();
          const canShare = sharedRequested && conflictClassId && conflictClassId !== classId;
          if (!canShare) {
            skipped.push({
              lesson_date: lessonDate,
              reason: clash.reason || 'Çakışma',
              conflict_class_id: conflictClassId || null
            });
            continue;
          }
          if (clash.source === 'session' && clash.conflict?.id) {
            const { data: hostSession } = await supabaseAdmin
              .from('class_sessions')
              .select('meeting_link,meeting_link_moderator,bbb_meeting_id,bbb_attendee_pw')
              .eq('id', clash.conflict.id)
              .maybeSingle();
            if (hostSession?.meeting_link) {
              // Odanın tamamı ana dersten alınır; kendi oda bilgisi karışmasın diye boşlar da yazılır.
              sharedRoomFields = {
                meeting_link: hostSession.meeting_link,
                ...(meetingLinkModerator || hostSession.meeting_link_moderator
                  ? { meeting_link_moderator: hostSession.meeting_link_moderator || null }
                  : {}),
                ...(resolved?.bbbMeetingId || hostSession.bbb_meeting_id
                  ? { bbb_meeting_id: hostSession.bbb_meeting_id || null }
                  : {}),
                ...(resolved?.bbbAttendeePw || hostSession.bbb_attendee_pw
                  ? { bbb_attendee_pw: hostSession.bbb_attendee_pw || null }
                  : {})
              };
            }
          }
          sharedWith.push({
            lesson_date: lessonDate,
            class_id: conflictClassId,
            reason: clash.reason || ''
          });
        }
        rowsToInsert.push({
          class_id: classId,
          institution_id: details.class.institution_id || institutionId,
          lesson_date: lessonDate,
          start_time: start,
          end_time: end,
          subject,
          teacher_id: teacherId,
          meeting_link: meetingLink,
          ...(meetingLinkModerator ? { meeting_link_moderator: meetingLinkModerator } : {}),
          ...bbbFieldsFromResolved(resolved),
          homework: String(body.homework || '').trim() || null,
          status: 'scheduled',
          schedule_batch_id: scheduleBatchId,
          ...(sharedRoomFields || {})
        });
      }

      if (!rowsToInsert.length) {
        const first = skipped[0] || {};
        const conflictClassId = String(first.conflict_class_id || '').trim();
        return res.status(409).json({
          error: first.reason || 'Hiçbir oturum oluşturulamadı (tüm tarihlerde çakışma).',
          code: 'teacher_time_conflict',
          lesson_date: first.lesson_date,
          can_share: !sharedRequested && Boolean(conflictClassId) && conflictClassId !== classId,
          skipped
        });
      }

      const { data: created, error: insErr } = await insertManyOptionalModerator(
        'class_sessions',
        rowsToInsert
      );
      if (insErr) return res.status(500).json({ error: insErr.message });
      return res.status(201).json({ data: created || [], auto_bbb: autoBbb, skipped, shared_with: sharedWith });
    }

    if (op === 'teacher-extra-item') {
      if (!isPaymentSummaryAdmin(role)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const teacherId = String(body.teacher_id || '').trim();
      const periodFrom = String(body.period_from || body.from || '').trim().slice(0, 10);
      const periodTo = String(body.period_to || body.to || '').trim().slice(0, 10);
      const itemDate = String(body.item_date || body.date || '').trim().slice(0, 10);
      const kind = String(body.kind || '').trim().toLowerCase();
      const label = String(body.label || '').trim().slice(0, 120) || null;
      const note = String(body.note || '').trim().slice(0, 500) || null;
      const quantity = Number(body.quantity);
      const unitPrice = Number(body.unit_price_tl);
      const amountOverride = body.amount_tl != null ? Number(body.amount_tl) : null;
      if (!teacherId) return res.status(400).json({ error: 'teacher_id_required' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(periodFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(periodTo)) {
        return res.status(400).json({ error: 'from_to_invalid', hint: 'YYYY-MM-DD' });
      }
      if (periodFrom > periodTo) return res.status(400).json({ error: 'from_after_to' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(itemDate)) {
        return res.status(400).json({ error: 'item_date_required', hint: 'YYYY-MM-DD' });
      }
      if (!TEACHER_EXTRA_KINDS.has(kind)) {
        return res.status(400).json({
          error: 'invalid_kind',
          hint: 'ders | rehberlik | ozel_ders | soru_cozumu | diger'
        });
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return res.status(400).json({ error: 'invalid_quantity' });
      }
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        return res.status(400).json({ error: 'invalid_unit_price_tl' });
      }
      const computed = Math.round(quantity * unitPrice * 100) / 100;
      const amountTl =
        amountOverride != null && Number.isFinite(amountOverride) && amountOverride >= 0
          ? Math.round(amountOverride * 100) / 100
          : computed;
      const { data, error } = await supabaseAdmin
        .from('teacher_payment_extra_items')
        .insert({
          teacher_id: teacherId,
          institution_id: institutionId || null,
          period_from: periodFrom,
          period_to: periodTo,
          item_date: itemDate,
          kind,
          label,
          quantity: Math.round(quantity * 100) / 100,
          unit_price_tl: Math.round(unitPrice * 100) / 100,
          amount_tl: amountTl,
          note,
          created_by: actor.sub || null
        })
        .select(
          'id,teacher_id,institution_id,period_from,period_to,item_date,kind,label,quantity,unit_price_tl,amount_tl,note,created_by,created_at'
        )
        .maybeSingle();
      if (error) {
        const msg = String(error.message || '').toLowerCase();
        if (msg.includes('teacher_payment_extra_items')) {
          return res.status(503).json({
            error: 'teacher_extras_table_missing',
            hint: 'student-coaching-system/sql/2026-08-04-teacher-payment-extra-items.sql'
          });
        }
        if (msg.includes('item_date')) {
          return res.status(503).json({
            error: 'item_date_column_missing',
            hint: 'student-coaching-system/sql/2026-08-04b-teacher-payment-extra-item-date.sql'
          });
        }
        return res.status(500).json({ error: error.message });
      }
      return res.status(201).json({ data });
    }

    if (op === 'delete-teacher-extra-item') {
      if (!isPaymentSummaryAdmin(role)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const id = String(body.id || body.extra_item_id || '').trim();
      if (!id) return res.status(400).json({ error: 'id_required' });
      let delQ = supabaseAdmin.from('teacher_payment_extra_items').delete().eq('id', id);
      if (institutionId) delQ = delQ.eq('institution_id', institutionId);
      const { data: deleted, error } = await delQ.select('id');
      if (error) {
        if (String(error.message || '').toLowerCase().includes('teacher_payment_extra_items')) {
          return res.status(503).json({
            error: 'teacher_extras_table_missing',
            hint: 'student-coaching-system/sql/2026-08-04-teacher-payment-extra-items.sql'
          });
        }
        return res.status(500).json({ error: error.message });
      }
      if (!deleted?.length) return res.status(404).json({ error: 'extra_item_not_found' });
      return res.status(200).json({ ok: true, deleted: deleted.length });
    }
  }

  if (req.method === 'PATCH') {
    const body = parseBody(req);
    if (String(body.op || '') === 'teacher-rates') {
      if (!isPaymentSummaryAdmin(role)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const teacherId = String(body.teacher_id || '').trim();
      const unitPrice = Number(body.unit_price_tl);
      if (!teacherId) return res.status(400).json({ error: 'teacher_id_required' });
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        return res.status(400).json({ error: 'invalid_unit_price_tl' });
      }
      const { data, error } = await supabaseAdmin
        .from('teacher_group_lesson_rates')
        .upsert(
          {
            teacher_id: teacherId,
            institution_id: institutionId || null,
            unit_price_tl: Math.round(unitPrice * 100) / 100,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'teacher_id' }
        )
        .select('teacher_id,unit_price_tl,updated_at')
        .maybeSingle();
      if (error) {
        if (String(error.message || '').toLowerCase().includes('teacher_group_lesson_rates')) {
          return res.status(503).json({
            error: 'teacher_rates_table_missing',
            hint: 'student-coaching-system/sql/2026-06-01-teacher-group-lesson-rates.sql'
          });
        }
        return res.status(500).json({ error: error.message });
      }
      return res.status(200).json({ data });
    }

    if (String(body.op || '') === 'teacher-payout') {
      if (!isPaymentSummaryAdmin(role)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const teacherId = String(body.teacher_id || '').trim();
      const periodFrom = String(body.period_from || body.from || '').trim().slice(0, 10);
      const periodTo = String(body.period_to || body.to || '').trim().slice(0, 10);
      const paid = body.paid !== false && body.paid !== 0 && String(body.paid || 'true') !== 'false';
      if (!teacherId) return res.status(400).json({ error: 'teacher_id_required' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(periodFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(periodTo)) {
        return res.status(400).json({ error: 'from_to_invalid', hint: 'YYYY-MM-DD' });
      }
      if (periodFrom > periodTo) return res.status(400).json({ error: 'from_after_to' });

      if (!paid) {
        let delQ = supabaseAdmin
          .from('teacher_group_lesson_payouts')
          .delete()
          .eq('teacher_id', teacherId)
          .eq('period_from', periodFrom)
          .eq('period_to', periodTo);
        if (institutionId) delQ = delQ.eq('institution_id', institutionId);
        const { error: delErr } = await delQ;
        if (delErr) {
          if (String(delErr.message || '').toLowerCase().includes('teacher_group_lesson_payouts')) {
            return res.status(503).json({
              error: 'teacher_payouts_table_missing',
              hint: 'student-coaching-system/sql/2026-06-01-teacher-group-lesson-payouts.sql'
            });
          }
          return res.status(500).json({ error: delErr.message });
        }
        return res.status(200).json({ ok: true, paid: false });
      }

      const amountRaw = body.amount_tl != null ? Number(body.amount_tl) : null;
      const amountTl =
        amountRaw != null && Number.isFinite(amountRaw) && amountRaw >= 0
          ? Math.round(amountRaw * 100) / 100
          : null;
      const { data, error } = await supabaseAdmin
        .from('teacher_group_lesson_payouts')
        .upsert(
          {
            teacher_id: teacherId,
            institution_id: institutionId || null,
            period_from: periodFrom,
            period_to: periodTo,
            amount_tl: amountTl,
            paid_at: new Date().toISOString(),
            paid_by: String(actor.sub || actor.id || '').trim() || null
          },
          { onConflict: 'teacher_id,institution_id,period_from,period_to' }
        )
        .select('teacher_id,period_from,period_to,amount_tl,paid_at,paid_by')
        .maybeSingle();
      if (error) {
        if (String(error.message || '').toLowerCase().includes('teacher_group_lesson_payouts')) {
          return res.status(503).json({
            error: 'teacher_payouts_table_missing',
            hint: 'student-coaching-system/sql/2026-06-01-teacher-group-lesson-payouts.sql'
          });
        }
        return res.status(500).json({ error: error.message });
      }
      return res.status(200).json({ data, paid: true });
    }

    const slotMode = String(body.kind || '') === 'slot';
    const rowId = String(body.id || '').trim();
    if (!rowId) return res.status(400).json({ error: 'id_required' });
    const table = slotMode ? 'class_weekly_slots' : 'class_sessions';
    const notFound = slotMode ? 'slot_not_found' : 'session_not_found';
    const { data: session } = await supabaseAdmin
      .from(table)
      .select('*')
      .eq('id', rowId)
      .maybeSingle();
    if (!session) return res.status(404).json({ error: notFound });
    const details = await getClassDetails(session.class_id);
    if (!isAdminRole(role) && session.teacher_id !== actor.sub && !details.teacher_ids.includes(actor.sub)) {
      return res.status(403).json({ error: 'forbidden' });
    }
    const patch = { updated_at: new Date().toISOString() };
    if (!slotMode && body.lesson_date) patch.lesson_date = String(body.lesson_date).slice(0, 10);
    if (slotMode && body.day_of_week != null) patch.day_of_week = Number(body.day_of_week);
    if (body.start_time) patch.start_time = hhmmss(body.start_time);
    if (body.end_time) patch.end_time = hhmmss(body.end_time);
    if (body.subject) patch.subject = String(body.subject).trim();
    if (Object.prototype.hasOwnProperty.call(body, 'recording_link')) {
      const rec = String(body.recording_link || '').trim();
      patch.recording_link = rec || null;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'meeting_link')) {
      const manual = String(body.meeting_link || '').trim();
      const existing = String(session.meeting_link || '').trim();
      if (manual) {
        patch.meeting_link = manual;
        // Zoom/Meet vb. harici link: BBB alanlarını temizle ki Katıl BBB'ye düşmesin
        const isExternal =
          /zoom\.us|meet\.google|teams\.microsoft|webex\.com|whereby\.com/i.test(manual) ||
          (manual !== 'bbb:auto' && !/bigbluebutton|\/bigbluebutton\//i.test(manual) && /^https?:\/\//i.test(manual));
        if (isExternal && manual !== 'bbb:auto') {
          patch.meeting_link_moderator = null;
          patch.bbb_meeting_id = null;
          patch.bbb_attendee_pw = null;
        }
      } else if (!existing) {
        const teacherIdForBbb = String((patch.teacher_id ?? session.teacher_id) || '');
        const subjectForBbb = String((patch.subject ?? session.subject) || 'Ders');
        const classNameForBbb = details.class?.name || '';
        const durMin = Math.max(
          15,
          Math.round(
            Number(
              body.duration_minutes ??
                (session.end_time && session.start_time
                  ? 40
                  : 40)
            ) || 40
          )
        );
        const resolved = await resolveClassMeetingLinkFromRequest({
          manualLink: '',
          subject: subjectForBbb,
          className: classNameForBbb,
          classLevel: details.class?.class_level || '',
          teacherId: teacherIdForBbb,
          durationMinutes: durMin,
          meetingKeyPrefix: `classpatch${session.id}`,
          lessonDate: session.lesson_date,
          dayOfWeek: session.day_of_week,
          startTime: session.start_time
        });
        if (!resolved.ok) {
          return res.status(resolved.code === 'bbb_create_failed' ? 502 : 400).json({
            error: resolved.error,
            code: resolved.code
          });
        }
        patch.meeting_link = resolved.meetingLink;
        if (resolved.meetingLinkModerator) {
          patch.meeting_link_moderator = resolved.meetingLinkModerator;
        }
      }
    }
    if (body.status && ['scheduled', 'completed', 'cancelled'].includes(String(body.status))) {
      patch.status = String(body.status);
    }
    if (body.homework !== undefined) patch.homework = String(body.homework || '').trim() || null;

    const applyScope = String(body.apply_scope || body.applyScope || 'single').trim().toLowerCase();
    const applyBatch = applyScope === 'batch' || applyScope === 'series' || applyScope === 'all';

    if (body.teacher_id !== undefined) {
      const tid = String(body.teacher_id || '').trim();
      if (!tid) {
        return res.status(400).json({ error: 'teacher_id_required', code: 'teacher_id_invalid' });
      }
      if (!details.teacher_ids.includes(tid)) {
        // Yönetici/koordinatör herhangi bir öğretmeni atayabilir: 400 yerine sınıfa bağla.
        if (canAssignAnyClassTeacher(role, roleTags)) {
          await ensureClassTeacherLink(session.class_id, tid);
          details.teacher_ids.push(tid);
        } else {
          return res.status(400).json({
            error:
              'Bu öğretmen sınıfın atanmış öğretmenleri arasında değil. Önce sınıf ayarlarından öğretmeni ekleyin.',
            code: 'teacher_not_in_class'
          });
        }
      }
      patch.teacher_id = tid;
    }

    if (!slotMode && (patch.lesson_date || patch.start_time || patch.end_time || patch.teacher_id)) {
      const teacherIdForCheck = String((patch.teacher_id ?? session.teacher_id) || '');
      const lessonDate = String((patch.lesson_date ?? session.lesson_date) || '').slice(0, 10);
      const start = hhmmss(patch.start_time || session.start_time, '09:00:00');
      const end = hhmmss(patch.end_time || session.end_time, '10:00:00');
      const subjectForCheck = String((patch.subject ?? session.subject) || '');
      const clash = await teacherTimeConflictOnDate({
        teacherId: teacherIdForCheck,
        lessonDate,
        start,
        end,
        excludeSessionIds: [rowId],
        subject: subjectForCheck,
        sameClassId: session.class_id
      });
      if (!clash.ok) {
        return res.status(409).json({
          error: clash.reason || 'Çakışma',
          code: 'teacher_time_conflict'
        });
      }
    }

    if (slotMode && (patch.start_time || patch.end_time || patch.day_of_week || patch.teacher_id)) {
      const teacherId = String((patch.teacher_id || session.teacher_id) || '');
      const dayOfWeek = Number(patch.day_of_week || session.day_of_week);
      const start = String((patch.start_time || session.start_time) || '');
      const end = String((patch.end_time || session.end_time) || '');
      const subjectForCheck = String((patch.subject ?? session.subject) || '');
      const { data: sameTeacherSlots, error: cErr } = teacherId
        ? await supabaseAdmin
            .from('class_weekly_slots')
            .select('id,class_id,subject,start_time,end_time')
            .eq('teacher_id', teacherId)
            .eq('day_of_week', dayOfWeek)
            .neq('id', rowId)
        : { data: [], error: null };
      if (cErr) return res.status(500).json({ error: cErr.message });
      const slotHit = findBlockingTeacherRow({
        start,
        end,
        subject: subjectForCheck,
        ownClassId: session.class_id,
        rows: sameTeacherSlots || [],
        excludeIds: [rowId]
      });
      if (
        !isSolutionLessonSubject(subjectForCheck) &&
        !isSharedMultiClassSubject(subjectForCheck) &&
        slotHit
      ) {
        return res.status(409).json({
          error: await teacherConflictMessage({ teacherId, row: slotHit, weekly: true, dayOfWeek }),
          code: 'teacher_time_conflict'
        });
      }
    }

    if (!slotMode && applyBatch) {
      const peerIds = await listScheduledSessionBatchPeers(session);
      if (peerIds.length > 1) {
        const batchPatch = { ...patch };
        delete batchPatch.lesson_date;

        if (batchPatch.teacher_id || batchPatch.start_time || batchPatch.end_time) {
          for (const pid of peerIds) {
            const { data: peer, error: peerErr } = await supabaseAdmin
              .from('class_sessions')
              .select('*')
              .eq('id', pid)
              .maybeSingle();
            if (peerErr) throw peerErr;
            if (!peer) continue;
            const teacherIdForCheck = String((batchPatch.teacher_id ?? peer.teacher_id) || '');
            const lessonDate = String(peer.lesson_date || '').slice(0, 10);
            const start = hhmmss(batchPatch.start_time || peer.start_time, '09:00:00');
            const end = hhmmss(batchPatch.end_time || peer.end_time, '10:00:00');
            const subjectForCheck = String((batchPatch.subject ?? peer.subject ?? session.subject) || '');
            const clash = await teacherTimeConflictOnDate({
              teacherId: teacherIdForCheck,
              lessonDate,
              start,
              end,
              excludeSessionIds: peerIds,
              subject: subjectForCheck,
              sameClassId: peer.class_id || session.class_id
            });
            if (!clash.ok) {
              return res.status(409).json({
                error: `${lessonDate}: ${clash.reason || 'Çakışma'}`,
                code: 'teacher_time_conflict',
                lesson_date: lessonDate
              });
            }
          }
        }

        const { data: batchRows, error: batchErr } = await supabaseAdmin
          .from('class_sessions')
          .update(batchPatch)
          .in('id', peerIds)
          .select('*');
        if (batchErr) return res.status(500).json({ error: batchErr.message });
        const primary = (batchRows || []).find((r) => String(r.id) === rowId) || batchRows?.[0] || null;
        if (patch.status) {
          const tids = new Set(
            (batchRows || [])
              .map((r) => String(r.teacher_id || '').trim())
              .filter(Boolean)
          );
          if (session?.teacher_id) tids.add(String(session.teacher_id));
          for (const tid of tids) {
            try {
              await refreshTeacherCompletedLessonCount(tid);
            } catch (_) {
              /* best-effort */
            }
          }
        }
        // Toplu düzenlemede haftalık şablon da güncellenir; aksi halde ileri
        // tarihler eski saat/öğretmenle yeniden üretilir.
        const originSlotId = String(session.origin_slot_id || '').trim();
        if (originSlotId) {
          const slotPatch = {};
          if (batchPatch.start_time) slotPatch.start_time = batchPatch.start_time;
          if (batchPatch.end_time) slotPatch.end_time = batchPatch.end_time;
          if (batchPatch.teacher_id) slotPatch.teacher_id = batchPatch.teacher_id;
          if (batchPatch.subject) slotPatch.subject = batchPatch.subject;
          if (Object.keys(slotPatch).length) {
            slotPatch.updated_at = new Date().toISOString();
            const { error: slotSyncErr } = await supabaseAdmin
              .from('class_weekly_slots')
              .update(slotPatch)
              .eq('id', originSlotId);
            if (slotSyncErr) {
              console.warn('[class-live-lessons] slot sync', slotSyncErr.message);
            }
          }
        }

        return res.status(200).json({
          data: primary,
          updated_count: batchRows?.length ?? peerIds.length,
          batch: true
        });
      }
    }

    const { data, error } = await supabaseAdmin
      .from(table)
      .update(patch)
      .eq('id', rowId)
      .select('*')
      .maybeSingle();
    if (error) return res.status(500).json({ error: error.message });
    if (patch.status) {
      const tid = String(data?.teacher_id || session?.teacher_id || '').trim();
      if (tid) {
        try {
          await refreshTeacherCompletedLessonCount(tid);
        } catch (_) {
          /* best-effort */
        }
      }
    }
    return res.status(200).json({ data });
  }

  if (req.method === 'DELETE') {
    const classId = String(req.query.class_id || '').trim();
    const sessionId = String(req.query.session_id || '').trim();
    const sessionIdsRaw = String(req.query.session_ids || '').trim();
    const slotId = String(req.query.slot_id || '').trim();

    if (sessionIdsRaw) {
      const ids = [
        ...new Set(
          sessionIdsRaw
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        )
      ].slice(0, 200);
      if (!ids.length) return res.status(400).json({ error: 'session_ids_required' });
      if (!isAdminRole(role)) {
        const { data: sessions } = await supabaseAdmin
          .from('class_sessions')
          .select('id, teacher_id, class_id')
          .in('id', ids);
        for (const session of sessions || []) {
          const details = await getClassDetails(session.class_id);
          if (session.teacher_id !== actor.sub && !details.teacher_ids.includes(actor.sub)) {
            return res.status(403).json({ error: 'forbidden' });
          }
        }
      }
      const { updated } = await cancelClassSessionsByIds(ids);
      return res.status(200).json({ ok: true, cancelled_count: updated, requested: ids.length });
    }

    if (sessionId) {
      const { data: session } = await supabaseAdmin
        .from('class_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();
      if (!session) return res.status(404).json({ error: 'session_not_found' });
      const details = await getClassDetails(session.class_id);
      if (!isAdminRole(role) && session.teacher_id !== actor.sub && !details.teacher_ids.includes(actor.sub)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const applyScope = String(req.query.apply_scope || req.query.applyScope || 'single')
        .trim()
        .toLowerCase();
      const applyBatch = applyScope === 'batch' || applyScope === 'series' || applyScope === 'all';
      if (applyBatch) {
        const peerIds = await listScheduledSessionBatchPeers(session);
        if (peerIds.length > 1) {
          const { updated } = await cancelClassSessionsByIds(peerIds);
          return res.status(200).json({ ok: true, cancelled_count: updated, batch: true });
        }
      }
      const { updated } = await cancelClassSessionsByIds([sessionId]);
      if (!updated) {
        const { data: again } = await supabaseAdmin
          .from('class_sessions')
          .select('id,status')
          .eq('id', sessionId)
          .maybeSingle();
        if (again?.id && String(again.status || '') === 'cancelled') {
          return res.status(200).json({ ok: true, cancelled: true, already_cancelled: true });
        }
        return res.status(404).json({ error: 'session_not_found' });
      }
      return res.status(200).json({ ok: true, cancelled: true });
    }
    if (classId) {
      if (!canDeleteClass(role, roleTags)) {
        return res.status(403).json({
          error: 'forbidden',
          hint: 'Grup sınıfını yalnızca yönetici veya süper yönetici silebilir.'
        });
      }
      /**
       * Kalıcı DELETE yerine arşivleme: sınıf öğrencileri, öğretmenleri, haftalık
       * programı, tüm dersleri, yoklamaları, ödevleri ve konu takibiyle birlikte
       * saklanır ve tek çağrıyla aynen geri alınabilir.
       */
      const { data: archiveId, error } = await supabaseAdmin.rpc('archive_class', {
        p_class_id: classId,
        p_actor: actor.sub || null
      });
      if (error) {
        if (/class_not_found/i.test(error.message || '')) {
          return res.status(404).json({ error: 'class_not_found' });
        }
        return res.status(500).json({ error: error.message });
      }
      return res.status(200).json({ ok: true, archived: true, archive_id: archiveId });
    }
    if (slotId) {
      const { data: slot } = await supabaseAdmin
        .from('class_weekly_slots')
        .select('*')
        .eq('id', slotId)
        .maybeSingle();
      if (!slot) {
        return res.status(200).json({ ok: true, already_deleted: true });
      }
      const details = await getClassDetails(slot.class_id);
      // Haftalık blok silmek dersi programdan tümüyle kaldırır: yönetici işi
      if (!canDeleteClass(role, roleTags)) {
        return res.status(403).json({
          error: 'forbidden',
          hint: 'Haftalık ders bloğunu yalnızca yönetici veya süper yönetici silebilir.'
        });
      }
      const { error } = await supabaseAdmin.from('class_weekly_slots').delete().eq('id', slotId);
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'class_id_or_session_id_or_slot_id_required' });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
