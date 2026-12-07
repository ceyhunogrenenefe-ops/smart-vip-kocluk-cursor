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
