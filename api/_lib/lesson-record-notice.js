/**
 * "Oturumu kapatmayın" uyarısı: arka arkaya iki dersi olan öğretmen ilk derse girerken gösterilir.
 * Oturum kapanıp yeniden açılırsa BBB iki ayrı kayıt üretir ve bunlar birleştirilemez.
 */
import { extractConsecutiveChain, timeToMinutes } from './consecutive-class-bbb-reuse.js';

/** Uyarının gösterildiği son gün (dahil, İstanbul). Alışkanlık oturunca kendiliğinden kapanır. */
export const RECORD_NOTICE_UNTIL = '2027-01-17';

const norm = (s) =>
  String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

/**
 * Oturumdan hemen sonra gelen, aynı sınıf/öğretmen/ders oturumu; yoksa null.
 * @param {Array<Record<string, unknown>>} dayRows aynı günün oturumları
 * @param {Record<string, unknown>} session
 */
export function nextConsecutiveLesson(dayRows, session) {
  if (!session?.id || !session.class_id || !session.teacher_id) return null;
  const day = String(session.lesson_date || '').slice(0, 10);
  const same = (dayRows || [])
    .filter(
      (r) =>
        String(r.status || '') !== 'cancelled' &&
        String(r.class_id || '') === String(session.class_id) &&
        String(r.teacher_id || '') === String(session.teacher_id) &&
        String(r.lesson_date || '').slice(0, 10) === day &&
        norm(r.subject) === norm(session.subject)
    )
    .sort((a, b) => (timeToMinutes(a.start_time) ?? 0) - (timeToMinutes(b.start_time) ?? 0));
  const chain = extractConsecutiveChain(same, String(session.id));
  const i = chain.findIndex((r) => String(r.id) === String(session.id));
  const next = i >= 0 ? chain[i + 1] : null;
  return next ? { id: String(next.id), start_time: String(next.start_time || '').slice(0, 5) } : null;
}

/** Uyarı yalnız dersin kendi öğretmenine ve süre dolana kadar gösterilir. */
export function shouldShowRecordNotice({ actorId, session, todayYmd }) {
  if (!actorId || String(session?.teacher_id || '') !== String(actorId)) return false;
  if (String(session?.lesson_date || '').slice(0, 10) !== todayYmd) return false;
  return todayYmd <= RECORD_NOTICE_UNTIL;
}
