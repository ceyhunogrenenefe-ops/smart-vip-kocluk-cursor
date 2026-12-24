/**
 * Günlük rapor hatırlatması kime gider?
 *
 * Kural, koç panelindeki "Doldurdu" ile aynıdır
 * (student-coaching-system/src/lib/dailyReportTracking.ts → studentHasDailyReportFilled).
 * Panelde "Doldurdu" görünen öğrenciye "raporunuzu doldurun" mesajı gitmez.
 * Ayrıca haftalık plandaki bugünkü görevini tamamlayan öğrenci de doldurmuş sayılır.
 */

const n = (v) => Number(v) || 0;

/** weekly_entries satırı: soru, doğru/yanlış/boş, çalışma/okuma/ekran süresi veya sayfa girilmiş mi? */
export function entryCountsAsReport(e) {
  return (
    n(e?.correct) +
      n(e?.wrong) +
      n(e?.blank) +
      n(e?.solved_questions) +
      n(e?.study_minutes) +
      n(e?.reading_minutes) +
      n(e?.pages_read) +
      n(e?.screen_time_minutes) >
    0
  );
}

/** weekly_planner_entries satırı: öğrenci görevi tamamlamış (ya da bir kısmını yapmış) mı? */
export function plannerRowCountsAsDone(p) {
  return n(p?.completed_quantity) > 0 || String(p?.status || '').trim().toLowerCase() === 'completed';
}

/**
 * @param {string} studentId
 * @param {Array<Record<string, unknown>>} entriesToday — bugünkü weekly_entries satırları
 * @param {Array<Record<string, unknown>>} plannerToday — bugünkü weekly_planner_entries satırları
 */
export function studentNeedsReportReminder(studentId, entriesToday, plannerToday) {
  const sid = String(studentId || '').trim();
  if (!sid) return false;
  const own = (r) => String(r?.student_id) === sid;
  if ((entriesToday || []).some((e) => own(e) && entryCountsAsReport(e))) return false;
  if ((plannerToday || []).some((p) => own(p) && plannerRowCountsAsDone(p))) return false;
  return true;
}
