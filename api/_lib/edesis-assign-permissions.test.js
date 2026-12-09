import test from 'node:test';
import assert from 'node:assert/strict';
import { canAssignEdesisExam, filterAssignTargetStudents } from './edesis-assign-permissions.js';

test('edesis atama: koç, admin, süper admin atayabilir', () => {
  assert.equal(canAssignEdesisExam({ role: 'coach' }, []), true);
  assert.equal(canAssignEdesisExam({ role: 'teacher' }, ['coach']), true);
  assert.equal(canAssignEdesisExam({ role: 'admin' }, []), true);
  assert.equal(canAssignEdesisExam({ role: 'super_admin' }, []), true);
});

test('edesis atama: öğrenci, öğretmen, temsilci atayamaz', () => {
  assert.equal(canAssignEdesisExam({ role: 'student' }, ['student']), false);
  assert.equal(canAssignEdesisExam({ role: 'teacher' }, ['teacher']), false);
  assert.equal(canAssignEdesisExam({ role: 'crm_agent' }, ['crm_agent']), false);
});

test('edesis atama listesi: koç kurumundaki tüm öğrencileri görür, başka kurumu görmez', () => {
  const students = [
    { id: '1', name: 'Zeynep', institution_id: 'A', coach_id: 'k1' },
    { id: '2', name: 'Ali', institution_id: 'A', coach_id: 'k2' },
    { id: '3', name: 'Can', institution_id: 'B', coach_id: 'k1' }
  ];
  const out = filterAssignTargetStudents(students, { role: 'coach', coach_id: 'k1', institution_id: 'A' }, ['coach']);
  assert.deepEqual(out.map((s) => s.id), ['2', '1']);
  const sup = filterAssignTargetStudents(students, { role: 'super_admin', institution_id: 'A' }, ['super_admin']);
  assert.equal(sup.length, 3);
});
