/**
 * Deneme adından / Edesis sınıf alanından sınıf seviyesi (atama ekranı süzgeci).
 * Sunucudaki kopyası: api/_lib/edesis-exam-grade.js — ikisi aynı kalmalı.
 */
export function edesisExamGradeLevel(exam: { title?: string | null; grade_name?: string | null }): string {
  const grade = String(exam?.grade_name || '').toLocaleUpperCase('tr').trim();
  const title = String(exam?.title || '').toLocaleUpperCase('tr').trim();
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

export const EDESIS_EXAM_GRADE_OPTIONS: Array<{ value: string; label: string }> = [
  ...['3', '4', '5', '6', '7'].map((v) => ({ value: v, label: `${v}. sınıf` })),
  { value: '8', label: '8. sınıf / LGS' },
  ...['9', '10', '11'].map((v) => ({ value: v, label: `${v}. sınıf` })),
  { value: 'YKS', label: '12. sınıf / YKS' },
  { value: 'none', label: 'Sınıfı belirtilmemiş' },
];
