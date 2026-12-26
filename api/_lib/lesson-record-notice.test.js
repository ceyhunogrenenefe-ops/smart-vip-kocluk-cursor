import test from 'node:test';
import assert from 'node:assert/strict';
import { nextConsecutiveLesson, shouldShowRecordNotice, RECORD_NOTICE_UNTIL } from './lesson-record-notice.js';

const row = (id, start, end, extra = {}) => ({
  id, class_id: 'c1', teacher_id: 't1', subject: 'MATEMATİK', lesson_date: '2026-12-26',
  start_time: `${start}:00`, end_time: `${end}:00`, status: 'scheduled', ...extra
});
const a = row('a', '16:00', '16:40');
const b = row('b', '16:50', '17:30');

test('ilk derste sonraki ders bulunur, ikinci derste bulunmaz', () => {
  assert.deepEqual(nextConsecutiveLesson([b, a], a), { id: 'b', start_time: '16:50' });
  assert.equal(nextConsecutiveLesson([a, b], b), null);
});
test('ilk ders "completed" olsa da sonraki ders bulunur', () => {
  const done = { ...a, status: 'completed' };
  assert.equal(nextConsecutiveLesson([done, b], done)?.id, 'b');
});
test('iptal, başka sınıf, başka öğretmen, başka ders ve uzun ara sayılmaz', () => {
  for (const other of [
    { ...b, status: 'cancelled' }, { ...b, class_id: 'c2' }, { ...b, teacher_id: 't2' }, { ...b, subject: 'FEN' },
    row('b', '18:00', '18:40'), { ...b, lesson_date: '2026-12-27' }
  ]) assert.equal(nextConsecutiveLesson([a, other], a), null);
});
test('üç dersin ortasındakinde de uyarı çıkar', () => {
  const c = row('c', '17:40', '18:20');
  assert.equal(nextConsecutiveLesson([a, b, c], b)?.id, 'c');
});
test('yalnız dersin öğretmenine, ders gününde ve süre dolana kadar', () => {
  const day = '2026-12-26';
  assert.equal(shouldShowRecordNotice({ actorId: 't1', session: a, todayYmd: day }), true);
  assert.equal(shouldShowRecordNotice({ actorId: 'admin', session: a, todayYmd: day }), false);
  assert.equal(shouldShowRecordNotice({ actorId: 't1', session: a, todayYmd: '2026-12-25' }), false);
  const late = { ...a, lesson_date: '2027-01-18' };
  assert.ok('2027-01-18' > RECORD_NOTICE_UNTIL);
  assert.equal(shouldShowRecordNotice({ actorId: 't1', session: late, todayYmd: '2027-01-18' }), false);
});
