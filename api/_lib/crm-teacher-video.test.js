/** ?op=teacher_video: öğretmenin videosu yalnız yönetici onayıyla, yalnız kendi profiline konur. */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
process.env.APP_JWT_SECRET = 'test-secret';
delete process.env.SITE_TEACHERS_WEBHOOK_URL;

const KURUM = '73323d75-eea1-4552-8bba-d50555423589';
const BASKA = '11111111-2222-3333-4444-555555555555';
let db;
let istekler;
const gercekFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
  const method = init.method || 'GET';
  const tablo = url.pathname.split('/').pop();
  if (method !== 'GET') istekler.push({ method, yol: url.pathname, tablo, body });
  if (url.pathname.endsWith('/object/copy')) return Response.json({ Key: body.destinationKey });
  let rows = db[tablo] || [];
  if (method === 'PATCH') rows = rows.map((r) => ({ ...r, ...body }));
  const tekil = String(new Headers(init.headers).get('accept') || '').includes('pgrst.object');
  return Response.json(tekil ? rows[0] ?? null : rows);
};
after(() => {
  globalThis.fetch = gercekFetch;
});
beforeEach(() => {
  istekler = [];
  const eski = [{ id: 'v-1', url: 'https://drive.google.com/file/d/kapali/view' }, { id: 'v-2', url: 'https://youtu.be/ikinci' }];
  db = {
    crm_messages: [
      {
        id: 'msg-1', conversation_id: 'conv-1', institution_id: KURUM, sender_type: 'lead', message_type: 'video',
        media_url: 'crm-media:k/s/msg-1.mp4', payload: { video: { id: '111', mime_type: 'video/mp4' } }, created_at: '2026-12-26T20:15:12Z'
      }
    ],
    crm_conversations: [{ id: 'conv-1', institution_id: KURUM, channel: 'whatsapp', contact_identifier: '905321112233' }],
    users: [
      { id: 'o1', phone: '0532 111 22 33', institution_id: KURUM },
      { id: 'o2', phone: '0532 999 99 99', institution_id: KURUM }
    ],
    teacher_profiles: [
      {
        id: 'p1', user_id: 'o1', display_name: 'Örnek Öğretmen', slug: 'ornek', status: 'published', is_active: true,
        videos: eski, video_url: eski[0].url, published_snapshot: { full_bio: 'Metin', videos: eski, video_url: eski[0].url }
      }
    ],
    teacher_profile_revisions: [{ id: 'r1', payload: { full_bio: 'Taslak', videos: eski } }]
  };
});

const { signAuthToken } = await import('./auth.js');
const handler = (await import('../../handlers/crm-inbox.js')).default;
const yonetici = { sub: 'u1', role: 'admin', institution_id: KURUM };

async function iste(actor, method = 'GET', body = {}) {
  const res = {
    code: 200,
    setHeader() {},
    status(c) {
      this.code = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    }
  };
  const headers = { authorization: `Bearer ${signAuthToken(actor)}` };
  await handler({ method, headers, query: { op: 'teacher_video', message_id: 'msg-1' }, body }, res);
  return res;
}
const depoIstegi = () => istekler.some((i) => i.yol.includes('/storage/'));

test('önce kimin profili olduğu gösterilir, hiçbir şey yazılmaz', async () => {
  const r = await iste(yonetici);
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data, { profile_id: 'p1', name: 'Örnek Öğretmen', slug: 'ornek' });
  assert.equal(istekler.length, 0);
});

test('onaylanınca video birinci sıraya geçer; diğer video, metin ve taslak korunur', async () => {
  const r = await iste(yonetici, 'POST', { profile_id: 'p1' });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const kopya = istekler.find((i) => i.yol.endsWith('/object/copy')).body;
  assert.equal(kopya.sourceKey, 'k/s/msg-1.mp4');
  assert.equal(kopya.destinationBucket, 'teacher-profiles');
  const profil = istekler.find((i) => i.tablo === 'teacher_profiles' && i.body.published_snapshot).body;
  assert.equal(profil.video_url, r.body.data.video_url);
  assert.match(profil.video_url, /\/object\/public\/teacher-profiles\/p1\/video\/.+\.mp4$/);
  assert.deepEqual(profil.videos.map((v) => v.url), [profil.video_url, 'https://youtu.be/ikinci']);
  assert.equal(profil.published_snapshot.full_bio, 'Metin');
  assert.equal(profil.published_snapshot.video_url, profil.video_url);
  const taslak = istekler.find((i) => i.tablo === 'teacher_profile_revisions').body.payload;
  assert.equal(taslak.full_bio, 'Taslak');
  assert.equal(taslak.videos[0].url, profil.video_url);
  const kayit = istekler.find((i) => i.tablo === 'teacher_profile_audit_logs').body;
  assert.equal(kayit.previous_value.video_url, 'https://drive.google.com/file/d/kapali/view');
});

test('kurumu boş öğretmen ana kurumun sayılır; başka kurumunki sayılmaz', async () => {
  db.users[0].institution_id = null;
  assert.equal((await iste(yonetici)).code, 200);
  db.users[0].institution_id = BASKA;
  assert.equal((await iste(yonetici)).code, 404);
});

test('ekranda onaylanandan farklı profile konmaz', async () => {
  assert.equal((await iste(yonetici, 'POST', { profile_id: 'p2' })).code, 409);
  assert.equal(depoIstegi(), false);
});

test('temsilci ve başka kurumun yöneticisi kullanamaz', async () => {
  assert.equal((await iste({ ...yonetici, role: 'crm_agent' }, 'POST', { profile_id: 'p1' })).code, 403);
  assert.equal((await iste({ ...yonetici, institution_id: BASKA }, 'POST', { profile_id: 'p1' })).code, 403);
  assert.equal(depoIstegi(), false);
});

test('numara öğretmene ait değilse, iki kişide birden varsa ya da profil kapalıysa konmaz', async () => {
  db.crm_conversations[0].contact_identifier = '905550000000';
  assert.equal((await iste(yonetici, 'POST', { profile_id: 'p1' })).code, 404);
  db.crm_conversations[0].contact_identifier = '905321112233';
  db.users[1].phone = '905321112233';
  db.teacher_profiles.push({ ...db.teacher_profiles[0], id: 'p2', user_id: 'o2' });
  assert.equal((await iste(yonetici, 'POST', { profile_id: 'p1' })).code, 404);
  db.teacher_profiles.pop();
  db.teacher_profiles[0].is_active = false;
  assert.equal((await iste(yonetici, 'POST', { profile_id: 'p1' })).code, 409);
  assert.equal(depoIstegi(), false);
});

test('bizim gönderdiğimiz video ve video olmayan dosya reddedilir', async () => {
  db.crm_messages[0].sender_type = 'agent';
  assert.equal((await iste(yonetici)).code, 400);
  db.crm_messages[0] = { ...db.crm_messages[0], sender_type: 'lead', message_type: 'image', payload: { image: { id: '1' } } };
  assert.equal((await iste(yonetici)).code, 400);
});
