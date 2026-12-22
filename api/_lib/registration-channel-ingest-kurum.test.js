/** Gelen mesaj, onu alan hesabın kurumuna yazılır; ana kuruma sızmaz. */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
for (const k of [
  'REGISTRATION_INBOUND_INSTITUTION_ID',
  'META_WHATSAPP_DEFAULT_INSTITUTION_ID',
  'DEFAULT_INSTITUTION_ID',
  'CRM_INBOUND_INSTITUTION_ID'
]) delete process.env[k];

const PLATFORM = '73323d75-eea1-4552-8bba-d50555423589';
const MUSTERI = '11111111-2222-3333-4444-555555555555';

let istekler = [];
const gercekFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  if (url.hostname !== 'supabase.test') return new Response('{"error":{"message":"test"}}', { status: 400 });
  const tablo = url.pathname.split('/').pop();
  const method = init.method || 'GET';
  const body = init.body ? JSON.parse(init.body) : null;
  istekler.push({ tablo, method, body, params: url.searchParams });
  let rows = [];
  if (method === 'POST') rows = [{ id: `yeni-${tablo}`, ...body }];
  else if (tablo === 'institutions') rows = [{ id: PLATFORM }];
  else if (tablo === 'crm_meta_connections') rows = [{ institution_id: MUSTERI }];
  const tekil = String(new Headers(init.headers).get('accept') || '').includes('vnd.pgrst.object');
  return new Response(JSON.stringify(tekil ? rows[0] ?? null : rows), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
};
after(() => {
  globalThis.fetch = gercekFetch;
});
beforeEach(() => {
  istekler = [];
});

const { ingestWhatsAppCloudMessages, ingestInstagramMessagingEvents, ingestInstagramCommentChanges, findLeadByPhone } =
  await import('./registration-channel-ingest.js');

const yazilanKurumlar = (tablo) =>
  istekler.filter((r) => r.method === 'POST' && r.tablo === tablo).map((r) => r.body.institution_id);

const dm = (mid) => [{ sender: { id: '900' }, recipient: { id: '178' }, timestamp: 1797921858103, message: { mid, text: 'Merhaba' } }];
const TABLOLAR = ['registration_leads', 'registration_channel_messages', 'crm_conversations'];

test('müşteri Instagram mesajı yalnız müşteri kurumuna yazılır', async () => {
  await ingestInstagramMessagingEvents(dm('m1'), { institutionId: MUSTERI });
  for (const t of TABLOLAR) assert.deepEqual(yazilanKurumlar(t), [MUSTERI], t);
});

test('kurum verilmezse eski davranış: ana kurum', async () => {
  await ingestInstagramMessagingEvents(dm('m2'));
  for (const t of TABLOLAR) assert.deepEqual(yazilanKurumlar(t), [PLATFORM], t);
});

test('müşteri WhatsApp mesajı yalnız müşteri kurumuna yazılır', async () => {
  await ingestWhatsAppCloudMessages(
    { messages: [{ id: 'w1', from: '905321234567', type: 'text', text: { body: 'Merhaba' }, timestamp: '1797921858' }] },
    { institutionId: MUSTERI }
  );
  for (const t of TABLOLAR) assert.deepEqual(yazilanKurumlar(t), [MUSTERI], t);
});

test('müşteri yorumu yalnız müşteri kurumuna yazılır', async () => {
  await ingestInstagramCommentChanges(
    [{ field: 'comments', value: { id: 'c1', text: 'Fizik', from: { id: '901', username: 'ali' } } }],
    { institutionId: MUSTERI }
  );
  for (const t of TABLOLAR) assert.deepEqual(yazilanKurumlar(t), [MUSTERI], t);
});

test('müşteri kurumunda kişi yoksa başka kurumda aranmaz', async () => {
  assert.equal(await findLeadByPhone('5321234567', MUSTERI), null);
  const aramalar = istekler.filter((r) => r.tablo === 'registration_leads');
  assert.equal(aramalar.length, 1);
  assert.equal(aramalar[0].params.get('institution_id'), `eq.${MUSTERI}`);
});

test('ana kurum yedek araması müşteri kurumlarını dışlar, kurumsuz kayıtları korur', async () => {
  await findLeadByPhone('5321234567', PLATFORM);
  const son = istekler.filter((r) => r.tablo === 'registration_leads').at(-1);
  assert.ok(son.params.getAll('or').includes(`(institution_id.is.null,institution_id.not.in.(${MUSTERI}))`));
});
