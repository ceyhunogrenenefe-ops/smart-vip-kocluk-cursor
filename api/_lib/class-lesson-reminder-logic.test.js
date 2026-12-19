import assert from 'node:assert/strict';
import {
  isInReminderWindow,
  isSameLessonSession,
  shouldSkipConsecutiveSameLesson,
  shouldSkipClassLessonReminder,
  isAutoClassReminderSubject,
  classLessonReminderScope,
  buildStudentDaySessionIndex,
  groupStudentIdsByCoach,
  shouldReleaseReminderClaim,
  toLessonStartUtcMs,
  normalizeTimeHms
} from './class-lesson-reminder-logic.js';

assert.equal(normalizeTimeHms('10:00'), '10:00:00');
assert.equal(normalizeTimeHms('10:00:00'), '10:00:00');

const base = { class_id: 'c1', subject: 'Matematik', meeting_link: 'https://zoom/a' };

assert.equal(isSameLessonSession(base, { ...base, id: '2' }), true);
assert.equal(isSameLessonSession(base, { ...base, subject: 'Fizik' }), false);
assert.equal(isSameLessonSession(base, { ...base, class_id: 'c2' }), false);

const day = [
  { id: 'a', start_time: '10:00:00', ...base },
  { id: 'b', start_time: '10:30:00', ...base },
  { id: 'c', start_time: '11:00:00', class_id: 'c1', subject: 'Fizik', meeting_link: 'https://zoom/a' }
];
assert.equal(shouldSkipConsecutiveSameLesson(day, 'a'), false);
assert.equal(shouldSkipConsecutiveSameLesson(day, 'b'), true);
assert.equal(shouldSkipConsecutiveSameLesson(day, 'c'), false);

const lessonDate = '2026-05-20';
const start = '14:00:00';
const startMs = toLessonStartUtcMs(lessonDate, start);
const nineMinBefore = startMs - 9 * 60 * 1000;
assert.equal(isInReminderWindow(lessonDate, start, nineMinBefore), true);
// cron 5 dk'da bir: 15 ve 10 dk kala iki tur pencerede, 20 ve 5 dk kala değil
for (const [dk, beklenen] of [[20, false], [18, false], [15, true], [14, true], [10, true], [5, false]]) {
  assert.equal(isInReminderWindow(lessonDate, start, startMs - dk * 60 * 1000), beklenen, `${dk} dk`);
}
const fortyMinBefore = startMs - 40 * 60 * 1000;
assert.equal(isInReminderWindow(lessonDate, start, fortyMinBefore), false);

assert.equal(shouldSkipClassLessonReminder('TYT Deneme'), false);
assert.equal(shouldSkipClassLessonReminder('Rehberlik'), true);
assert.equal(shouldSkipClassLessonReminder('REHBERLİK'), true);
assert.equal(shouldSkipClassLessonReminder('Matematik'), false);
assert.equal(shouldSkipClassLessonReminder('Soru Çözüm Kimya'), false);

// Varsayılan kapsam: tüm grup dersleri + denemeler
delete process.env.CLASS_LESSON_REMINDER_SCOPE;
assert.equal(classLessonReminderScope(), 'all');
assert.equal(isAutoClassReminderSubject('MATEMATİK'), true);
assert.equal(isAutoClassReminderSubject('DENEME SINAVI SÖZEL'), true);
assert.equal(isAutoClassReminderSubject('REHBERLİK'), false);
process.env.CLASS_LESSON_REMINDER_SCOPE = 'etut';
assert.equal(isAutoClassReminderSubject('MATEMATİK'), false);
delete process.env.CLASS_LESSON_REMINDER_SCOPE;

// scope=etut: yalnız etüt oturumları
assert.equal(isAutoClassReminderSubject('ETÜT', 'etut'), true);
assert.equal(isAutoClassReminderSubject('Etüt', 'etut'), true);
assert.equal(isAutoClassReminderSubject('ETÜT & KİTAP OKUMA', 'etut'), true);
assert.equal(isAutoClassReminderSubject('MATEMATİK', 'etut'), false);
assert.equal(isAutoClassReminderSubject('DENEME SINAVI', 'etut'), false);
// scope=all: rehberlik hariç tüm grup dersleri
assert.equal(isAutoClassReminderSubject('MATEMATİK', 'all'), true);
assert.equal(isAutoClassReminderSubject('Rehberlik', 'all'), false);

// Yarının aynı saatli dersi bugünkü dersi "ardışık" göstermemeli
const ikiGun = [
  { ...base, id: 'bugun', lesson_date: '2026-12-21', start_time: '19:00:00' },
  { ...base, id: 'bugun2', lesson_date: '2026-12-21', start_time: '19:50:00' },
  { ...base, id: 'yarin', lesson_date: '2026-12-22', start_time: '18:50:00' }
];
const sirali = buildStudentDaySessionIndex(ikiGun, new Map([['c1', ['o1']]])).get('o1');
assert.deepEqual(sirali.map((s) => s.id), ['bugun', 'bugun2', 'yarin']);
assert.equal(shouldSkipConsecutiveSameLesson(sirali, 'bugun'), false);
assert.equal(shouldSkipConsecutiveSameLesson(sirali, 'bugun2'), true);
assert.equal(shouldSkipConsecutiveSameLesson(sirali, 'yarin'), false);

// Koç hatları: herkes tam bir hatta, koçsuz öğrenci de kaybolmuyor
const hatlar = groupStudentIdsByCoach(
  ['1', '2', '3', '4', 'yok'],
  new Map([['1', { coach_id: 'a' }], ['2', { coach_id: 'b' }], ['3', { coach_id: 'a' }], ['4', { coach_id: null }]])
);
assert.deepEqual([...hatlar], [['a', ['1', '3']], ['b', ['2']], ['', ['4']]]);

assert.equal(shouldReleaseReminderClaim({ anySucceeded: true, deferred: false }), false);
assert.equal(shouldReleaseReminderClaim({ anySucceeded: true, deferred: true }), true);
assert.equal(shouldReleaseReminderClaim({ anySucceeded: false, deferred: false }), true);

console.log('class-lesson-reminder-logic: ok');
