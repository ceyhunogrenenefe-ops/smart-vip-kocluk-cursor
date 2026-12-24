import test from 'node:test';
import assert from 'node:assert/strict';
import { rankAtRisk, rankTopPerformers, type RankStats } from './coachDashboardLists.ts';

const S: Record<string, RankStats> = {
  a: { totalTarget: 100, totalSolved: 50, successRate: 65 },
  b: { totalTarget: 100, totalSolved: 40, successRate: 20 },
  c: { totalTarget: 0, totalSolved: 0, successRate: 0 },
  d: { totalTarget: 300, totalSolved: 0, successRate: 0 },
  e: { totalTarget: 100, totalSolved: 80, successRate: 90 },
  f: { totalTarget: 100, totalSolved: 30, successRate: 100 },
  g: { totalTarget: 100, totalSolved: 99, successRate: 90 },
  h: { totalTarget: 100, totalSolved: 99, successRate: 75 }
};
const students = Object.keys(S).map((id) => ({ id, name: id.toUpperCase() }));
const get = (id: string) => S[id];
const ids = (r: { student: { id: string } }[]) => r.map((x) => x.student.id).join('');

test('dikkat listesi en düşük orandan başlar, çözümü olmayanlar arkadadır', () => {
  assert.equal(ids(rankAtRisk(students, get)), 'badc');
});
test('başarılı listesi en yüksek orandan başlar, eşitlikte çok çözen öndedir', () => {
  assert.equal(ids(rankTopPerformers(students, get)), 'fge');
});
test('istatistiği olmayan öğrenci listelere girmez, girdi dizisi değişmez', () => {
  const before = ids(students.map((student) => ({ student })));
  assert.equal(rankAtRisk([{ id: 'yok', name: 'Yok' }], () => undefined).length, 0);
  rankAtRisk(students, get);
  assert.equal(ids(students.map((student) => ({ student }))), before);
});
