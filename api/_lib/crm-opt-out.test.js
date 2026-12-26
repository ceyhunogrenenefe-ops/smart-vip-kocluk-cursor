import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOptOutIndex,
  hasOptOutTag,
  isLeadOptedOut,
  isOptOutText,
  loadOptOutIndex,
  OPT_OUT_TAG,
  withOptOutTag
} from './crm-opt-out.js';

test('isOptOutText: İPTAL ve açık ret', () => {
  for (const t of [
    'İPTAL',
    'İptal',
    'iptal.',
    'IPTAL',
    'İptal lütfen 🙏',
    'Mesaj göndermeyin',
    'Bu mesajları almak istemiyorum',
    'bana mesaj atmayın',
    'Reklam mesajı yollamayınız',
    'Merhaba ben istemiyorum lütfen rahatsız etmeyiniz'
  ])
    assert.equal(isOptOutText(t), true, t);
});

test('isOptOutText: kampanya iptali olmayanlar', () => {
  for (const t of [
    '',
    'randevumu iptal et',
    'Yarınki dersi iptal edebilir miyiz',
    'iptal ederseniz ücret iade oluyor mu',
    'Aramanıza gerek yok mesaj atmanız yeterli çok teşekkür ediyorum',
    'Mesajınızı aldım, programı gönderin',
    '10. sınıf',
    'Rahatsız ettim kusura bakmayın'
  ])
    assert.equal(isOptOutText(t), false, t);
});

test('etiket: var olanlar korunur, iki kez eklenmez, elle yazılan da sayılır', () => {
  const meta = withOptOutTag({ tags: ['VIP'], x: 1 }, 'T');
  assert.deepEqual(meta, { tags: ['VIP', OPT_OUT_TAG], x: 1, opt_out_at: 'T' });
  assert.deepEqual(withOptOutTag(meta, 'T2'), meta);
  assert.equal(hasOptOutTag({ tags: ['mesaj istemiyor'] }), true);
  assert.equal(hasOptOutTag({ tags: [] }), false);
  assert.equal(hasOptOutTag(null), false);
});

test('isLeadOptedOut: aday kimliği veya aynı telefon', () => {
  const meta = { tags: [OPT_OUT_TAG] };
  const idx = buildOptOutIndex([
    { lead_id: 'a', channel: 'whatsapp', contact_identifier: '905001112233', metadata: meta },
    { lead_id: 'b', channel: 'instagram', contact_identifier: '17841400000000000', metadata: meta },
    { lead_id: 'c', channel: 'whatsapp', contact_identifier: '905009998877', metadata: { tags: ['VIP'] } }
  ]);
  assert.equal(isLeadOptedOut({ id: 'a' }, idx), true);
  assert.equal(isLeadOptedOut({ id: 'kopya', phone: '0500 111 22 33' }, idx), true);
  assert.equal(isLeadOptedOut({ id: 'b' }, idx), true);
  assert.equal(isLeadOptedOut({ id: 'c', normalized_phone: '05009998877' }, idx), false);
  assert.equal(isLeadOptedOut({ id: 'd', phone: null }, idx), false);
  assert.deepEqual([...idx.igUserIds], ['17841400000000000']);
});

test('loadOptOutIndex: hata yutulmaz', async () => {
  const q = { select: () => q, eq: () => q, ilike: () => q, order: () => q, range: async () => ({ data: null, error: new Error('db') }) };
  await assert.rejects(loadOptOutIndex({ from: () => q }, 'i'), /db/);
});

/** Supabase yerine sahte REST: tablo adına göre satır döner, istekleri kaydeder. */
async function withFakeRest(tables, fn) {
  process.env.SUPABASE_URL ||= 'http://localhost';
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'x';
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url || String(input));
    calls.push({ method: init.method || 'GET', host: url.host, table: url.pathname.split('/').pop(), query: url.searchParams, body: init.body });
    const rows = tables[url.pathname.split('/').pop()] || [];
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = original;
  }
}

const OPTED = { tags: [OPT_OUT_TAG] };

test('toplu mesaj listesi: İPTAL yazan listede yok, sayısı bildirilir', async () => {
  const lead = (id, normalized_phone) => ({ id, normalized_phone, stage: 'new_lead', primary_status: 'tracking' });
  await withFakeRest(
    {
      registration_leads: [lead('a', '905001112233'), lead('kopya', '905001112233'), lead('b', '905004445566')],
      crm_conversations: [{ id: 'c1', lead_id: 'a', channel: 'whatsapp', contact_identifier: '905001112233', metadata: OPTED }]
    },
    async (calls) => {
      const { handleListSegmentLeads } = await import('./crm-ops-handlers.js');
      const out = await handleListSegmentLeads('kurum-1', { columns: 'incoming' });
      assert.deepEqual(out.items.map((l) => l.id), ['b']);
      assert.equal(out.opted_out, 2);
      const conv = calls.find((c) => c.table === 'crm_conversations');
      assert.equal(conv.query.get('metadata->>tags'), `ilike.%${OPT_OUT_TAG}%`);
      assert.equal(conv.query.get('institution_id'), 'eq.kurum-1');
    }
  );
});

test('Instagram takip mesajı: İPTAL yazana gitmez, diğerine gider', async () => {
  const simdi = Date.now();
  const created_at = new Date(simdi - 5 * 3600 * 1000).toISOString();
  const log = (ig_user_id) => ({ id: ig_user_id, automation_id: 'oto', ig_user_id, dm_status: 'sent', created_at });
  await withFakeRest(
    {
      crm_comment_automations: [{ id: 'oto', is_active: true, followup_enabled: true, followup_text: 'Selam', followup_delay_minutes: 60 }],
      crm_comment_automation_logs: [log('111'), log('222')],
      crm_conversations: [{ id: 'c1', lead_id: null, channel: 'instagram', contact_identifier: '111', metadata: OPTED }]
    },
    async (calls) => {
      const { takipMesajlariniGonder } = await import('./ig-takip-mesaji.js');
      await takipMesajlariniGonder({ simdi });
      const kilitler = calls.filter((c) => c.method === 'POST' && c.table === 'crm_ig_send_locks').map((c) => String(c.body));
      assert.equal(kilitler.some((b) => b.includes('111')), false);
      assert.equal(kilitler.some((b) => b.includes('222')), true);
    }
  );
});
