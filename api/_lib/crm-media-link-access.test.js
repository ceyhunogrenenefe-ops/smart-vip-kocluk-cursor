/** ?op=media_link: dosya bağlantısını yalnız sohbetin kurumundaki CRM kullanıcısı alır. */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
process.env.APP_JWT_SECRET = 'test-secret';

const PLATFORM = '73323d75-eea1-4552-8bba-d50555423589';
const BASKA = '11111111-2222-3333-4444-555555555555';
const mesaj = {
  id: 'msg-1',
  conversation_id: 'conv-1',
  institution_id: BASKA,
  message_type: 'video',
  media_url: 'crm-media:k/s/msg-1.mp4',
  payload: { video: { id: '111', mime_type: 'video/mp4' } },
  created_at: '2026-12-26T20:15:12Z'
};
let sohbetKurumu;
let imzalar;
const gercekFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  let rows = [];
  if (url.pathname.includes('/object/sign/')) {
    imzalar.push(JSON.parse(init.body));
    return Response.json({ signedURL: '/object/sign/crm-media/k/s/msg-1.mp4?token=t' });
  }
  if (url.pathname.endsWith('/crm_messages')) rows = [mesaj];
  if (url.pathname.endsWith('/crm_conversations')) rows = [{ id: 'conv-1', institution_id: sohbetKurumu }];
  const tekil = String(new Headers(init.headers).get('accept') || '').includes('pgrst.object');
  return Response.json(tekil ? rows[0] ?? null : rows);
};
after(() => {
  globalThis.fetch = gercekFetch;
});
beforeEach(() => {
  imzalar = [];
  sohbetKurumu = PLATFORM;
});

const { signAuthToken } = await import('./auth.js');
const handler = (await import('../../handlers/crm-inbox.js')).default;

async function iste(actor, query = {}) {
  const res = {
    code: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(c) {
      this.code = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    }
  };
  const headers = actor ? { authorization: `Bearer ${signAuthToken(actor)}` } : {};
  await handler({ method: 'GET', headers, query: { op: 'media_link', message_id: 'msg-1', ...query } }, res);
  return res;
}
const temsilci = { sub: 'u1', role: 'crm_agent', institution_id: PLATFORM };

test('kendi kurumunun temsilcisi kısa ömürlü bağlantı alır', async () => {
  const r = await iste(temsilci);
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.match(r.body.data.url, /token=t/);
  assert.equal(imzalar[0].expiresIn, 600);
  assert.equal(r.headers['Cache-Control'], 'no-store');
});

test('indirme bağlantısı dosya adını taşır', async () => {
  const r = await iste(temsilci, { download: '1' });
  assert.match(r.body.data.url, /download=whatsapp-video-2026-12-26\.mp4/);
});

test('başka kurumun sohbetindeki dosyaya bağlantı verilmez', async () => {
  sohbetKurumu = BASKA;
  const r = await iste(temsilci);
  assert.equal(r.code, 403);
  assert.equal(imzalar.length, 0);
});

test('CRM yetkisi olmayan ve girişsiz istek reddedilir', async () => {
  assert.equal((await iste({ sub: 'u2', role: 'student', institution_id: PLATFORM })).code, 403);
  assert.equal((await iste(null)).code, 401);
  assert.equal(imzalar.length, 0);
});
