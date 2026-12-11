/**
 * Deneme adından / Edesis sınıf alanından sınıf seviyesi çıkarır (atama ekranı süzgeci).
 * Dönen değer: '3'…'11', '8' (LGS dahil) ya da 'YKS' (12. sınıf, TYT, AYT, YKS, mezun). Bulunamazsa ''.
 * Ön yüzdeki kopyası: student-coaching-system/src/lib/edesis/examGrade.ts — ikisi aynı kalmalı.
 */
export function edesisExamGradeLevel(exam) {
  const e = exam && typeof exam === 'object' ? exam : {};
  const grade = String(e.grade_name || '').toLocaleUpperCase('tr').trim();
  const title = String(e.title || '').toLocaleUpperCase('tr').trim();
  for (const text of [grade, title]) {
    if (!text) continue;
    const m = text.match(/(?:^|[^0-9])(\d{1,2})\s*\.?\s*(?:SINIF|SNF|SINIFLAR)/);
    const n = m ? Number(m[1]) : NaN;
    if (n >= 3 && n <= 11) return String(n);
    if (n === 12) return 'YKS';
    if (/LGS/.test(text)) return '8';
    if (/\b(YKS|TYT|AYT|MEZUN)\b/.test(text)) return 'YKS';
    const lead = text.match(/^(\d{1,2})(?:\b|[A-ZÇĞİÖŞÜ])/);
    const ln = lead ? Number(lead[1]) : NaN;
    if (text === grade && ln >= 3 && ln <= 11) return String(ln);
    if (text === grade && ln === 12) return 'YKS';
  }
  return '';
}

export const EDESIS_EXAM_GRADE_OPTIONS = ['3', '4', '5', '6', '7', '8', '9', '10', '11', 'YKS'];
