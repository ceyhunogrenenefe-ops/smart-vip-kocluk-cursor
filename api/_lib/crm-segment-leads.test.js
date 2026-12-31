import test from 'node:test';
import assert from 'node:assert/strict';
import { OPT_OUT_TAG } from './crm-opt-out.js';

/** Supabase gibi davranır: istenen aralığı verir ama tek istekte 1000 satırı aşmaz. */
async function withFakeRest(tables, fn, { failAt } = {}) {
  process.env.SUPABASE_URL ||= 'http://localhost';
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'x';
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url || String(input));
    const table = url.pathname.split('/').pop();
    const offset = Number(url.searchParams.get('offset') || 0);
    const limit = Math.min(Number(url.searchParams.get('limit') || 1000), 1000);
    calls.push({ table, offset, query: url.searchParams });
    const headers = { 'content-type': 'application/json' };
    if (table === 'registration_leads' && failAt === offset)
      return new Response(JSON.stringify({ message: 'db' }), { status: 400, headers });
    return new Response(JSON.stringify((tables[table] || []).slice(offset, offset + limit)), { status: 200, headers });
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = original;
  }
}

const lead = (i) => ({
  id: `l${i}`,
  normalized_phone: `90500${String(i).padStart(7, '0')}`,
  stage: 'new_lead',
  primary_status: 'tracking'
});
const leads = (n) => Array.from({ length: n }, (_, i) => lead(i));

test('toplu mesaj listesi: 1000. kayıttan sonrakiler de gelir, temsilci süzgeci her sayfada', async () => {
  await withFakeRest({ registration_leads: leads(2300) }, async (calls) => {
    const { handleListSegmentLeads } = await import('./crm-ops-handlers.js');
    const out = await handleListSegmentLeads('kurum-1', { assigned_user_id: 't1' });
    assert.equal(out.items.length, 2300);
    assert.equal(new Set(out.items.map((l) => l.id)).size, 2300);
    const sayfalar = calls.filter((c) => c.table === 'registration_leads');
    assert.deepEqual(sayfalar.map((c) => c.offset), [0, 1000, 2000]);
    assert.ok(sayfalar.every((c) => c.query.get('assigned_user_id') === 'eq.t1' && c.query.get('institution_id') === 'eq.kurum-1'));
  });
});

test('toplu mesaj listesi: 1000. kayıttan sonraki İPTAL yazan da listeye girmez', async () => {
  const conv = { id: 'c1', lead_id: 'l1500', channel: 'whatsapp', contact_identifier: lead(1500).normalized_phone, metadata: { tags: [OPT_OUT_TAG] } };
  await withFakeRest({ registration_leads: leads(1800), crm_conversations: [conv] }, async () => {
    const { handleListSegmentLeads } = await import('./crm-ops-handlers.js');
    const out = await handleListSegmentLeads('kurum-1', {});
    assert.equal(out.items.length, 1799);
    assert.equal(out.items.some((l) => l.id === 'l1500'), false);
    assert.equal(out.opted_out, 1);
  });
});

test('toplu mesaj listesi: sayfa kayınca aynı kişi iki kez gelmez; hata yutulmaz', async () => {
  const kayan = leads(1200);
  kayan.splice(1000, 0, lead(999));
  await withFakeRest({ registration_leads: kayan }, async () => {
    const { handleListSegmentLeads } = await import('./crm-ops-handlers.js');
    assert.equal((await handleListSegmentLeads('kurum-1', {})).items.length, 1200);
  });
  await withFakeRest(
    { registration_leads: leads(1500) },
    async () => {
      const { handleListSegmentLeads } = await import('./crm-ops-handlers.js');
      await assert.rejects(handleListSegmentLeads('kurum-1', {}));
    },
    { failAt: 1000 }
  );
});
