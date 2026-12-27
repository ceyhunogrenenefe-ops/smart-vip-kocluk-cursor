import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreStudentInEdesis } from './edesis-student-restore.js';

const ROW = { id: 's1', institution_id: 'vip', edesis_ogrenci_id: '100' };

function fakes(over = {}) {
  const calls = { links: [], provisioned: 0 };
  const deps = {
    loadSecrets: async () => null,
    isEdesisInstitution: () => true,
    fetchStudent: async () => null,
    listStudents: async () => ({ rows: [{ id: '7' }], error: null }),
    rowId: (r) => r.id,
    provision: async () => {
      calls.provisioned += 1;
      return { ok: true, created: true, edesisStudentId: '200', classroom: { name: '8-A' } };
    },
    setLink: async (_id, eid) => {
      calls.links.push(eid);
    },
    ...over
  };
  return { deps, calls };
}

test('Edesis kaydı duruyorsa numara korunur, yeni kayıt açılmaz', async () => {
  const { deps, calls } = fakes({ fetchStudent: async () => ({ id: '100', className: '8-A' }) });
  const r = await restoreStudentInEdesis(ROW, deps);
  assert.deepEqual(r, { ok: true, alreadyThere: true, edesisStudentId: '100' });
  assert.deepEqual(calls, { links: [], provisioned: 0 });
});

test('tekil sorgu boş dönse de listede varsa kayıt duruyor sayılır', async () => {
  const { deps, calls } = fakes({ listStudents: async () => ({ rows: [{ id: '100' }] }) });
  const r = await restoreStudentInEdesis(ROW, deps);
  assert.equal(r.alreadyThere, true);
  assert.equal(calls.provisioned, 0);
});

test('Edesis’te silinmişse yeniden açılır ve eski numara bildirilir', async () => {
  const { deps, calls } = fakes();
  const r = await restoreStudentInEdesis(ROW, deps);
  assert.equal(r.restored, true);
  assert.equal(r.created, true);
  assert.equal(r.edesisStudentId, '200');
  assert.equal(r.previousEdesisId, '100');
  assert.deepEqual(calls.links, [null]);
});

test('Edesis’e ulaşılamıyorsa çift kayıt açılmaz, bağlantı bozulmaz', async () => {
  for (const listStudents of [
    async () => ({ rows: [], error: null }),
    async () => ({ rows: [{ id: '7' }], error: 'HTTP 500' }),
    async () => ({ rows: [{ id: '7' }], error: null, totalCount: 774 }),
    async () => {
      throw new Error('timeout');
    }
  ]) {
    const { deps, calls } = fakes({ listStudents });
    const r = await restoreStudentInEdesis(ROW, deps);
    assert.equal(r.ok, false);
    assert.deepEqual(calls, { links: [], provisioned: 0 });
  }
});

test('yeniden açma başarısızsa eski bağlantı geri yazılır', async () => {
  for (const provision of [
    async () => ({ ok: false, error: 'edesis_classroom_not_found' }),
    async () => ({ skipped: true, reason: 'EDESIS_API_KEY_missing' }),
    async () => {
      throw new Error('patladı');
    }
  ]) {
    const { deps, calls } = fakes({ provision });
    const r = await restoreStudentInEdesis(ROW, deps);
    assert.notEqual(r.restored, true);
    assert.deepEqual(calls.links, [null, '100']);
  }
});

test('Edesis numarası hiç olmayan öğrenci geri alınınca eklenir', async () => {
  const { deps, calls } = fakes({
    fetchStudent: async () => assert.fail('numara yokken sorgulanmamalı')
  });
  const r = await restoreStudentInEdesis({ ...ROW, edesis_ogrenci_id: null }, deps);
  assert.equal(r.restored, true);
  assert.deepEqual(calls, { links: [], provisioned: 1 });
});

test('Edesis kullanmayan kurumun öğrencisine dokunulmaz', async () => {
  const { deps, calls } = fakes({ isEdesisInstitution: () => false });
  const r = await restoreStudentInEdesis(ROW, deps);
  assert.equal(r.skipped, 'institution_not_edesis');
  assert.deepEqual(calls, { links: [], provisioned: 0 });
});
