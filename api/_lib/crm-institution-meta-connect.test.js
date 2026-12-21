import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://localhost:1';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'x';

const lib = await import('./crm-institution-meta-connect.js');
const PLATFORM = '73323d75-eea1-4552-8bba-d50555423589';

test('ana kuruma (platform) WhatsApp yazılmaz', async () => {
  for (const inst of [null, '', PLATFORM]) {
    const r = await lib.completeInstitutionWhatsApp({ institutionId: inst, code: 'abc' });
    assert.equal(r.ok, false);
    assert.match(String(r.error), /ana hesap/);
    assert.equal(r.steps.length, 0, 'Meta çağrısı yapılmadan durmalı');
  }
});

test('ana kuruma (platform) Instagram yazılmaz', async () => {
  await assert.rejects(() => lib.listInstitutionInstagramCandidates('tok', PLATFORM), /ana hesap/);
  await assert.rejects(
    () => lib.saveInstitutionInstagram({ institutionId: null, candidate: {} }),
    /ana hesap/
  );
});

test('hedef kurum: süper yönetici seçtiği kurumu, diğerleri (yönetici dahil) kendi kurumunu kullanır', async () => {
  const sup = new Set(['super_admin']);
  const admin = new Set(['admin']);
  const agent = new Set(['crm_agent']);
  assert.equal(await lib.resolveTargetInstitution({ institution_id: 'A' }, sup, 'B'), 'B');
  assert.equal(await lib.resolveTargetInstitution({ institution_id: 'A' }, admin, 'B'), 'A');
  assert.equal(await lib.resolveTargetInstitution({ institution_id: 'A' }, agent, 'B'), 'A');
  assert.equal(await lib.resolveTargetInstitution({ institution_id: 'A' }, admin, ''), 'A');
});

test('debug_token: Facebook penceresinde işaretlenen sayfa kimlikleri okunur', () => {
  const ids = lib.grantedPageIdsFromDebug({
    data: {
      granular_scopes: [
        { scope: 'pages_show_list', target_ids: ['1445673815305155'] },
        { scope: 'pages_read_engagement', target_ids: ['1445673815305155', '999999'] },
        { scope: 'instagram_basic', target_ids: ['17841450442072888'] },
        { scope: 'pages_messaging' }
      ]
    }
  });
  assert.deepEqual(ids, ['1445673815305155', '999999']);
  assert.deepEqual(lib.grantedPageIdsFromDebug({}), []);
  assert.deepEqual(lib.grantedPageIdsFromDebug({ data: { granular_scopes: [{ scope: 'pages_show_list', target_ids: ['x'] }] } }), []);
});
