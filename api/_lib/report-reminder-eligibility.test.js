import test from 'node:test';
import assert from 'node:assert/strict';
import { studentNeedsReportReminder as needs } from './report-reminder-eligibility.js';

const e = (o) => [{ student_id: 'a', ...o }];

test('hiç kayıt yoksa ya da kayıt boşsa hatırlatma gider', () => {
  assert.equal(needs('a', [], []), true);
  assert.equal(needs('a', null, null), true);
  assert.equal(needs('a', e({ correct: 0, wrong: 0, blank: 0, solved_questions: 0 }), []), true);
});

test('panelde "Doldurdu" sayılan her giriş hatırlatmayı durdurur', () => {
  for (const alan of [
    'correct', 'wrong', 'blank', 'solved_questions',
    'study_minutes', 'reading_minutes', 'pages_read', 'screen_time_minutes'
  ]) {
    assert.equal(needs('a', e({ [alan]: 5 }), []), false, alan);
  }
});

test('yalnız çözülen soru sayısı girilmiş ve planı olan öğrenciye gitmez', () => {
  assert.equal(needs('a', e({ solved_questions: 27 }), e({ status: 'planned', completed_quantity: 0 })), false);
});

test('haftalık planda tamamlanan görev raporu dolu sayar, planlanan saymaz', () => {
  assert.equal(needs('a', [], e({ status: 'completed', completed_quantity: 0 })), false);
  assert.equal(needs('a', [], e({ status: 'partial', completed_quantity: '10' })), false);
  assert.equal(needs('a', [], e({ status: 'planned', completed_quantity: 0 })), true);
  assert.equal(needs('a', [], e({ status: 'missed', completed_quantity: null })), true);
});

test('başka öğrencinin raporu sayılmaz', () => {
  assert.equal(needs('b', e({ correct: 5 }), e({ status: 'completed' })), true);
});
