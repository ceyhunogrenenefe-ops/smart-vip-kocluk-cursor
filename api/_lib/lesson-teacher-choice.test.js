import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveLessonTeacherId } from './lesson-teacher-choice.js';

const coach = { sub: 'koc', role: 'coach', institution_id: 'k1' };
const ogretmen = { id: 'ogr', role: 'coach', roles: ['coach', 'teacher'], is_active: true, institution_id: 'k1' };
const run = (actor, requestedId, tags = [], user = ogretmen) =>
  resolveLessonTeacherId({ actor, requestedId, loadTags: async () => tags, loadUser: async () => user });

test('user_manager etiketli koç başka öğretmen seçebilir', async () => {
  assert.deepEqual(await run(coach, 'ogr', ['coach', 'user_manager']), { teacherId: 'ogr' });
});

test('etiketi olmayan koç, CRM temsilcisi ve öğretmende ders kendi adına yazılır', async () => {
  assert.deepEqual(await run(coach, 'ogr', ['coach', 'teacher', 'crm_agent']), { teacherId: 'koc' });
  assert.deepEqual(await run({ ...coach, role: 'teacher' }, 'ogr', ['teacher']), { teacherId: 'koc' });
});

test('seçim yoksa ders tanımlayanın adına yazılır; yönetici her zaman seçer', async () => {
  assert.deepEqual(await run(coach, '', ['user_manager']), { teacherId: 'koc' });
  assert.deepEqual(await run({ sub: 'y', role: 'admin' }, 'ogr'), { teacherId: 'ogr' });
  assert.deepEqual(await run({ sub: 'y', role: 'super_admin' }, ''), { teacherId: 'y' });
});

test('başka kurum, öğrenci, pasif ya da bulunmayan hesap reddedilir', async () => {
  const tags = ['user_manager'];
  for (const u of [
    null,
    { ...ogretmen, institution_id: 'k2' },
    { ...ogretmen, is_active: false },
    { ...ogretmen, role: 'student', roles: ['student'] }
  ]) {
    assert.equal((await run(coach, 'x', tags, u)).status, 400);
  }
});

test('ders düzenleme, users tablosunda olmayan coach_id sütununu sorgulamaz', () => {
  const src = readFileSync(new URL('../../handlers/teacher-lessons.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\.from\('users'\)\s*\.select\('[^']*coach_id/);
});
