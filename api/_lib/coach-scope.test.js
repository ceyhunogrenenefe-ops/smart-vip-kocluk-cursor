import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.SUPABASE_URL ||= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';
const { isCoachScopedActor, asAdminIfCoachAdmin, checkAsCoachThenAdmin } = await import('./coach-scope.js');

const coach = { sub: 'u1', role: 'coach', coach_id: 'c1', institution_id: 'i1' };

test('yalnız koç: kendi öğrencileriyle sınırlı kalır', () => {
  assert.equal(isCoachScopedActor(coach, ['coach', 'teacher']), true);
});

test('koç + yönetici: koç kapsamına sıkışmaz', () => {
  assert.equal(isCoachScopedActor(coach, ['coach', 'admin', 'teacher']), false);
});

test('kurumu olmayan koç + yönetici genişletilmez', () => {
  assert.equal(isCoachScopedActor({ ...coach, institution_id: null }, ['coach', 'admin']), true);
});

test('süper admin ve koç olmayanlar koç kapsamında değildir', () => {
  assert.equal(isCoachScopedActor(coach, ['coach', 'super_admin']), false);
  assert.equal(isCoachScopedActor({ role: 'teacher', institution_id: 'i1' }, ['teacher']), false);
});

test('asAdminIfCoachAdmin yalnız veritabanında yönetici olan koçu yükseltir', async () => {
  const withRoles = (r) => async () => r;
  assert.equal((await asAdminIfCoachAdmin(coach, withRoles(['coach', 'admin']))).role, 'admin');
  assert.equal(await asAdminIfCoachAdmin(coach, withRoles(['coach'])), coach);
  const forged = { ...coach, roles: ['admin'] };
  assert.equal(await asAdminIfCoachAdmin(forged, withRoles(['coach'])), forged);
  const noInst = { ...coach, institution_id: null };
  assert.equal(await asAdminIfCoachAdmin(noInst, withRoles(['coach', 'admin'])), noInst);
  const student = { sub: 's', role: 'student', institution_id: 'i1' };
  assert.equal(await asAdminIfCoachAdmin(student, withRoles(['student', 'admin'])), student);
});

test('checkAsCoachThenAdmin: koçun kendi erişimi korunur, yönetici yetkisi yalnız ekler', async () => {
  const admin = async () => ['coach', 'admin'];
  const plain = async () => ['coach'];
  const onlyCoach = async (a) => a.role === 'coach';
  const onlyAdmin = async (a) => ({ ok: a.role === 'admin' });
  assert.equal(await checkAsCoachThenAdmin(coach, onlyCoach, admin), true);
  assert.equal((await checkAsCoachThenAdmin(coach, onlyAdmin, admin)).ok, true);
  assert.equal((await checkAsCoachThenAdmin(coach, onlyAdmin, plain)).ok, false);
});

test('öğrenci erişim kontrolleri ortak kuralı kullanır', () => {
  const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  assert.match(read('handlers/edesis-sync.js'), /isCoachScopedActor\(actor, tags\)/);
  for (const p of [
    'handlers/topic-progress.js',
    'handlers/book-readings.js',
    'handlers/written-exams.js',
    'handlers/etut-session-report.js',
    'handlers/student-screen-time.js',
    'api/_lib/ai-exam-analyze.js',
    'api/_lib/edesis-ai-analyze.js'
  ]) {
    assert.match(read(p), /checkAsCoachThenAdmin\(actor/, p);
  }
});
