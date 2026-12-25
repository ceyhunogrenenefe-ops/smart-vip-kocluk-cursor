import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileMemberSelection, studentBranchAllowed, unassignedBranchFirst } from './classPickerBranch.ts';

const norm = (v: string) => v.toLowerCase();

test('şube seçilmediğinde herkes listelenir', () => {
  for (const school of ['A', 'B', '', null, undefined]) {
    assert.equal(studentBranchAllowed(school, '', norm), true);
  }
});

test('şube seçiliyken şubesi atanmamış öğrenci de listelenir', () => {
  for (const school of ['', '  ', null, undefined]) {
    assert.equal(studentBranchAllowed(school, 'B', norm), true);
  }
});

test('şube seçiliyken başka şubenin öğrencisi listelenmez', () => {
  assert.equal(studentBranchAllowed('b', 'B', norm), true);
  assert.equal(studentBranchAllowed('A', 'B', norm), false);
});

test('şubesi atanmamışlar başa gelir, kalan sıra korunur', () => {
  const list = [{ id: 1, school: 'A' }, { id: 2, school: '' }, { id: 3, school: 'B' }, { id: 4 }];
  assert.deepEqual(unassignedBranchFirst(list).map((s) => s.id), [2, 4, 1, 3]);
});

test('liste tazelenince kaldırılan işaret geri gelmez', () => {
  const before = new Set(['ali', 'veli']);
  const after = new Set(['ali', 'veli', 'yeni']);
  assert.deepEqual(reconcileMemberSelection(['veli'], ['ali', 'veli'], after, before), ['veli']);
});

test('listeye sonradan giren kayıtlı üye işaretli kalır', () => {
  const r = reconcileMemberSelection(['ali'], ['ali', 'yeni'], new Set(['ali', 'yeni']), new Set(['ali']));
  assert.deepEqual([...r].sort(), ['ali', 'yeni']);
});

test('şube değiştirilip geri alınınca kayıtlı üyeler geri işaretlenir', () => {
  assert.deepEqual(reconcileMemberSelection([], ['ali'], new Set(['ali']), new Set()), ['ali']);
  assert.deepEqual(reconcileMemberSelection(['ali'], ['ali'], new Set(), new Set(['ali'])), []);
});
