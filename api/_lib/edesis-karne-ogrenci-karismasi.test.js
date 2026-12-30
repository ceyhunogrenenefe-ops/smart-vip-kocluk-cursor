import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) =>
  readFileSync(new URL(`../../student-coaching-system/src/${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('karne paneli öğrenci değişince sıfırdan kurulur (eski Edesis ID / telefon kalmaz)', () => {
  const s = src('pages/EdesisExamAnalysisPage.tsx');
  assert.match(s, /<EdesisResultsKarnePanel\s+key=\{studentId\}/);
});

test('analiz sayfası öğrenci değişince eski veriyi temizler, geç gelen yanıtı yok sayar', () => {
  const s = src('pages/EdesisExamAnalysisPage.tsx');
  const load = s.split('const load = useCallback')[1].split('}, [studentId, family')[0];
  assert.match(load, /setPayload\(null\);\s*setEvals\(\[\]\);\s*setPdfs\(\[\]\);/);
  assert.match(load, /if \(stale\(\)\) return;\s*setPayload\(j\)/);
  assert.match(load, /if \(stale\(\)\) return;\s*setEvals\(ev/);
});

test('karne paneli geç gelen sonuç yanıtını yok sayar', () => {
  const s = src('components/edesis/EdesisResultsKarnePanel.tsx');
  assert.match(s, /if \(seq !== resultsSeq\.current\) return;\s*setResultExams\(r\.exams/);
});
