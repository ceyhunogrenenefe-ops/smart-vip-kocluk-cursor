/**
 * Öğretmen saat çakışması: aynı sınıfta çakışma yasak.
 * Farklı sınıfta aynı ders (8A + 8C Fen aynı saat) birleşik grup — serbest.
 */

export function normalizeLessonSubjectKey(subject) {
  return String(subject || '')
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/\s+/g, ' ');
}

export function timeRangesOverlapHms(aStart, aEnd, bStart, bEnd) {
  const A1 = String(aStart || '').slice(0, 8);
  const A2 = String(aEnd || '').slice(0, 8);
  const B1 = String(bStart || '').slice(0, 8);
  const B2 = String(bEnd || '').slice(0, 8);
  return A1 < B2 && A2 > B1;
}

export function subjectsMatchCombined(a, b) {
  const left = normalizeLessonSubjectKey(a);
  const right = normalizeLessonSubjectKey(b);
  return Boolean(left && right && left === right);
}

/**
 * true = bu satır yeni dersi engeller.
 * ownClassId + farklı class_id + aynı subject → engelleme (birleşik sınıf).
 */
export function teacherRowBlocksNewLesson({ start, end, subject, ownClassId }, row) {
  if (!row) return false;
  if (!timeRangesOverlapHms(start, end, row.start_time, row.end_time)) return false;
  const otherClass = String(row.class_id || '').trim();
  const own = String(ownClassId || '').trim();
  if (own && otherClass && otherClass !== own && subjectsMatchCombined(subject, row.subject)) {
    return false;
  }
  return true;
}

export function findBlockingTeacherRow({ start, end, subject, ownClassId, rows, excludeIds = [] }) {
  const ex = new Set((excludeIds || []).map(String));
  for (const row of rows || []) {
    if (ex.has(String(row.id || ''))) continue;
    if (teacherRowBlocksNewLesson({ start, end, subject, ownClassId }, row)) return row;
  }
  return null;
}

/**
 * Haftalık şablon o gün ders olduğunu söylüyor ama bu TARİHTEKİ oturum iptal
 * edilmişse gerçekte ders yoktur; yerine yenisi eklenebilmelidir.
 *
 * @param {object} args
 * @param {{class_id?: string, start_time?: string, end_time?: string}} args.slot
 * @param {Array<{class_id?: string, start_time?: string, end_time?: string}>} args.cancelledRows
 * @returns {boolean} true = şablon engeli düşer
 */
export function slotFreedByCancelledSession({ slot, cancelledRows }) {
  if (!slot) return false;
  const slotClassId = String(slot.class_id || '').trim();
  if (!slotClassId) return false;
  return (cancelledRows || []).some(
    (row) =>
      String(row?.class_id || '').trim() === slotClassId &&
      timeRangesOverlapHms(slot.start_time, slot.end_time, row?.start_time, row?.end_time)
  );
}

/**
 * Şablondan üretilen o günkü oturum başka saate taşınmış, başka öğretmene verilmiş
 * ya da (taşındıktan sonra) iptal edilmişse şablonun eski saati o tarihte boştur.
 * Oturum hâlâ o saatteyse zaten oturum çakışması olarak yakalanır; burada yalnızca
 * şablonun kendi engeli değerlendirilir.
 *
 * @param {{slot: {id?: string}, sessionsOnDate: Array<{origin_slot_id?: string}>}} args
 * @returns {boolean} true = şablon engeli düşer
 */
export function slotReplacedBySessionOnDate({ slot, sessionsOnDate }) {
  const slotId = String(slot?.id || '').trim();
  if (!slotId) return false;
  return (sessionsOnDate || []).some((row) => String(row?.origin_slot_id || '').trim() === slotId);
}
