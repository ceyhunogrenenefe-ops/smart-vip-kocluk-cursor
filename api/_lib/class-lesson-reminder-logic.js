/**
 * Grup dersi / deneme WhatsApp hatırlatması — ders başlamadan ~15 dk (7–17 dk penceresi, cron 5 dk).
 * Pencere iki cron turunu kapsar: ilk tur ~15 dk kala gönderir, yetişmeyen kalan ~10 dk kala tamamlanır.
 */
import { parseReminderWindowConfig, isWithinReminderWindowMs } from './lesson-reminder-window.js';

const CLASS_WINDOW = parseReminderWindowConfig('CLASS_LESSON_REMINDER', { minMinutes: 7, maxMinutes: 17 });

/** @deprecated UI etiketi */
export const CLASS_LESSON_REMINDER_LEAD_MINUTES = CLASS_WINDOW.maxMinutes;
export const CLASS_LESSON_REMINDER_MAX_LEAD_MINUTES = CLASS_WINDOW.maxMinutes;
export const CLASS_LESSON_REMINDER_WINDOW_LABEL = CLASS_WINDOW.label;
export function normalizeTimeHms(timeStr, fallback = '00:00:00') {
  const s = String(timeStr || '').trim();
  if (/^\d{2}:\d{2}:\d{2}/.test(s)) return s.slice(0, 8);
  if (/^\d{2}:\d{2}$/.test(s)) return `${s}:00`;
  return fallback;
}

export function toLessonStartUtcMs(dateStr, timeStr) {
  const safeTime = normalizeTimeHms(timeStr);
  return new Date(`${String(dateStr).trim().slice(0, 10)}T${safeTime}+03:00`).getTime();
}

/** Ders başlangıcına kalan ms; henüz başlamadıysa pozitif */
export function msUntilLessonStart(dateStr, timeStr, nowMs = Date.now()) {
  return toLessonStartUtcMs(dateStr, timeStr) - nowMs;
}

/** Cron penceresi — varsayılan 7–17 dk kala (≈15 dk önce) */
export function isInReminderWindow(dateStr, timeStr, nowMs = Date.now()) {
  const until = msUntilLessonStart(dateStr, timeStr, nowMs);
  return isWithinReminderWindowMs(until, CLASS_WINDOW);
}
/** Hatırlatma henüz gitmemiş oturumları sınıflandır (panel özeti). */
export function classifyUnsentSessionReminder(session, nowMs = Date.now()) {
  if (!isAutoClassReminderSubject(session?.subject)) return 'excluded_subject';
  if (session?.reminder_sent) return 'already_sent';
  const until = msUntilLessonStart(session.lesson_date, session.start_time, nowMs);
  if (until <= 0) return 'started_without_reminder';
  if (isInReminderWindow(session.lesson_date, session.start_time, nowMs)) return 'due_now';
  return 'waiting_for_window';
}

export function summarizeUnsentClassSessions(sessions, nowMs = Date.now()) {
  let due_now = 0;
  let waiting_for_window = 0;
  let started_without_reminder = 0;
  let excluded_subject = 0;
  for (const s of sessions || []) {
    if (s?.reminder_sent || String(s?.status || '') !== 'scheduled') continue;
    const bucket = classifyUnsentSessionReminder(s, nowMs);
    if (bucket === 'excluded_subject') excluded_subject += 1;
    else if (bucket === 'due_now') due_now += 1;
    else if (bucket === 'waiting_for_window') waiting_for_window += 1;
    else if (bucket === 'started_without_reminder') started_without_reminder += 1;
  }
  return {
    due_now,
    waiting_for_window,
    started_without_reminder,
    excluded_subject,
    total_unsent: due_now + waiting_for_window + started_without_reminder
  };
}

function norm(s) {
  return String(s || '')
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/** Rehberlik oturumlarına grup dersi WhatsApp hatırlatması gönderilmez (denemelere gönderilir). */
export function shouldSkipClassLessonReminder(subject) {
  const s = norm(subject);
  if (!s) return false;
  return s.includes('rehberlik');
}

/**
 * Otomatik (cron) hatırlatmanın kapsamı. Varsayılan: denemeler dahil tüm grup dersleri (rehberlik hariç).
 * Mesajlar koçların kişisel WhatsApp hattından gider; yalnız ETÜT'e daraltmak için
 * CLASS_LESSON_REMINDER_SCOPE=etut.
 * Öğretmenin elle gönderdiği hatırlatma bu kurala tabi değildir.
 */
export function classLessonReminderScope() {
  const v = String(process.env.CLASS_LESSON_REMINDER_SCOPE || '').trim().toLowerCase();
  return v === 'etut' ? 'etut' : 'all';
}

export function isEtutSubject(subject) {
  return norm(subject).includes('etut');
}

/** Cron bu oturum için otomatik hatırlatma göndermeli mi */
export function isAutoClassReminderSubject(subject, scope = classLessonReminderScope()) {
  if (shouldSkipClassLessonReminder(subject)) return false;
  if (scope === 'all') return true;
  return isEtutSubject(subject);
}

function normSubjectCompare(s) {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/** Ardışık oturumlar “aynı ders” sayılır mı (sınıf + konu + link) */
export function isSameLessonSession(a, b) {
  if (!a || !b) return false;
  if (String(a.lesson_date || '') !== String(b.lesson_date || '')) return false;
  if (String(a.class_id || '') !== String(b.class_id || '')) return false;
  if (normSubjectCompare(a.subject) !== normSubjectCompare(b.subject)) return false;
  const linkA = norm(a.meeting_link);
  const linkB = norm(b.meeting_link);
  if (linkA && linkB && linkA !== linkB) return false;
  return true;
}

/**
 * Öğrencinin o günkü zaman sıralı oturumları içinde hemen önceki oturumla aynı ders mi?
 * @param {Array<{ id: string, start_time: string, class_id: string, subject: string, meeting_link?: string }>} orderedSessions — start_time’a göre sıralı
 * @param {string} sessionId
 */
export function shouldSkipConsecutiveSameLesson(orderedSessions, sessionId) {
  const idx = orderedSessions.findIndex((s) => String(s.id) === String(sessionId));
  if (idx <= 0) return false;
  return isSameLessonSession(orderedSessions[idx - 1], orderedSessions[idx]);
}

/**
 * class_id → öğrenci id listesi
 * @param {Array<{ class_id: string, student_id: string }>} classStudentRows
 */
export function buildClassStudentMap(classStudentRows) {
  const map = new Map();
  for (const row of classStudentRows || []) {
    const cid = String(row.class_id || '');
    const sid = String(row.student_id || '');
    if (!cid || !sid) continue;
    if (!map.has(cid)) map.set(cid, []);
    map.get(cid).push(sid);
  }
  return map;
}

/**
 * Öğrenci → oturumlar (tarih + başlangıç saati sıralı; yarının dersi bugünkünün arasına girmez)
 * @param {Array<object>} daySessions
 * @param {Map<string, string[]>} classToStudents
 */
export function buildStudentDaySessionIndex(daySessions, classToStudents) {
  /** @type {Map<string, object[]>} */
  const byStudent = new Map();
  const sorted = [...(daySessions || [])].sort((a, b) =>
    `${a.lesson_date || ''} ${a.start_time || ''}`.localeCompare(`${b.lesson_date || ''} ${b.start_time || ''}`)
  );
  for (const session of sorted) {
    const studentIds = classToStudents.get(String(session.class_id)) || [];
    for (const sid of studentIds) {
      if (!byStudent.has(sid)) byStudent.set(sid, []);
      byStudent.get(sid).push(session);
    }
  }
  return byStudent;
}

/**
 * Öğrencileri gönderen koç hattına göre ayırır. Her koçun WhatsApp oturumu ayrı olduğu için
 * hatlar birbirini beklemeden, hat içindeki mesajlar sırayla gönderilir.
 * @param {string[]} studentIds
 * @param {Map<string, { coach_id?: string|null }>} studentById
 * @returns {Map<string, string[]>}
 */
export function groupStudentIdsByCoach(studentIds, studentById) {
  const lanes = new Map();
  for (const sid of studentIds || []) {
    const st = studentById.get(String(sid));
    if (!st) continue;
    const key = String(st.coach_id || '');
    if (!lanes.has(key)) lanes.set(key, []);
    lanes.get(key).push(String(sid));
  }
  return lanes;
}

/**
 * Oturum işareti geri alınsın mı (sonraki cron turu tekrar denesin)?
 * Süreye takılan öğrenci kaldıysa ya da hiçbir mesaj başarılı olmadıysa evet.
 */
export function shouldReleaseReminderClaim({ anySucceeded, deferred }) {
  return Boolean(deferred) || !anySucceeded;
}
