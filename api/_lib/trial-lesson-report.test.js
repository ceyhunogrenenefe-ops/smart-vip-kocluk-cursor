import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTrialLessonReport, trialRowsNeedingReport, isTrialStatus } from './trial-lesson-report.js';
test('isTrialStatus', () => { assert.equal(isTrialStatus('trial'), true); assert.equal(isTrialStatus(' TRIAL '), true); assert.equal(isTrialStatus('confirmed'), false); });
test('trialRowsNeedingReport: ilk kayıt ve değişiklikte true, aynı durumda false', () => {
  const ids = new Set(['a']);
  const rows = [{ student_id: 'a', status: 'present' }, { student_id: 'b', status: 'absent' }];
  assert.equal(trialRowsNeedingReport(new Map(), rows, ids), true);
  assert.equal(trialRowsNeedingReport(new Map([['a', { status: 'present' }]]), rows, ids), false);
  assert.equal(trialRowsNeedingReport(new Map([['a', { status: 'absent' }]]), rows, ids), true);
  assert.equal(trialRowsNeedingReport(new Map(), rows, new Set()), false);
});
test('formatTrialLessonReport', () => {
  const t = formatTrialLessonReport({ className: '7-A', lessonName: 'Matematik', teacherName: 'Ayşe', lessonDateTime: '2026-12-08 10:00',
    items: [{ name: 'Ali', status: 'present', coach_name: 'Mehmet' }, { name: 'Veli', status: 'absent', coach_name: '' }] });
  assert.match(t, /Ali: \*Katıldı\* \(Koç: Mehmet\)/);
  assert.match(t, /Veli: \*Katılmadı\*/);
  assert.match(t, /2 deneme öğrencisi · 1 katıldı · 1 katılmadı/);
});

import { attendedDaysByStudent, formatTrialPeriodAlert, TRIAL_PERIOD_DAYS } from './trial-lesson-report.js';

test('attendedDaysByStudent: yalnız katıldı/geç, aynı gün bir kez sayılır', () => {
  const dates = new Map([['s1', '2026-12-01'], ['s2', '2026-12-01'], ['s3', '2026-12-03'], ['s4', '2026-12-05']]);
  const rows = [
    { student_id: 'a', session_id: 's1', status: 'present' },
    { student_id: 'a', session_id: 's2', status: 'late' }, // aynı gün
    { student_id: 'a', session_id: 's3', status: 'absent' },
    { student_id: 'a', session_id: 's4', status: 'present' },
    { student_id: 'b', session_id: 's3', status: 'excused' }
  ];
  const m = attendedDaysByStudent(rows, dates);
  assert.deepEqual(m.get('a'), ['2026-12-01', '2026-12-05']);
  assert.equal(m.has('b'), false);
  assert.equal(TRIAL_PERIOD_DAYS, 3);
});

test('formatTrialPeriodAlert', () => {
  const t = formatTrialPeriodAlert([
    { name: 'Ali', class_text: '7. sınıf / A', coach_name: 'Mehmet', dates: ['2026-12-01', '2026-12-03', '2026-12-05'] }
  ]);
  assert.match(t, /Deneme dersi süresi doldu/);
  assert.match(t, /\*Ali\* · 7\. sınıf \/ A · Koç: Mehmet/);
  assert.match(t, /Katıldığı günler \(3\): 01\.12, 03\.12, 05\.12/);
});
