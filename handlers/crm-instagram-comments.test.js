/** Yorum yönetimi: her kurum yalnız kendi anahtarıyla, yalnız yönetici, doğru Graph çağrısı. */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
process.env.APP_JWT_SECRET = 'test-secret';

const PLATFORM = '73323d75-eea1-4552-8bba-d50555423589';
const A = '11111111-2222-3333-4444-555555555555';
const B = '99999999-2222-3333-4444-555555555555';
const USERS = {
  yonetici: { role: 'admin', roles: ['admin'], institution_id: A },
  bagsiz: { role: 'admin', roles: ['admin'], institution_id: B },
  temsilci: { role: 'crm_agent', roles: ['crm_agent'], institution_id: A }
};

let graphCalls = [];
let hiddenRows = [];
let hiddenFails = false;
let order = [];
let graphReply = { status: 200, body: { id: '900000' } };
const gercekFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  if (url.hostname === 'graph.facebook.com') {
    order.push(`graph:${init.method || 'GET'}`);
    graphCalls.push({
      method: init.method || 'GET',
      path: url.pathname.replace(/^\/v[\d.]+\//, ''),
      query: Object.fromEntries(url.searchParams),
      token: init.headers?.Authorization,
      body: init.body ? JSON.parse(init.body) : null
    });
    return new Response(JSON.stringify(graphReply.body), { status: graphReply.status });
  }
  const tablo = url.pathname.split('/').pop();
  const p = (k) => String(url.searchParams.get(k) || '').replace(/^eq\./, '');
  let rows = [];
  if (tablo === 'crm_ig_hidden_comments') {
    const m = init.method || 'GET';
    order.push(`db:${m}`);
    if (hiddenFails) return new Response(JSON.stringify({ message: 'yok' }), { status: 500 });
    if (m === 'POST') hiddenRows.push(JSON.parse(init.body));
    if (m === 'DELETE') hiddenRows = hiddenRows.filter((r) => r.comment_id !== p('comment_id') || r.ig_user_id !== p('ig_user_id'));
    if (m === 'GET') rows = hiddenRows.filter((r) => r.ig_user_id === p('ig_user_id') && r.media_id === p('media_id'));
  }
  if (tablo === 'users' && USERS[p('id')]) rows = [{ id: p('id'), ...USERS[p('id')] }];
  if (tablo === 'institution_features') rows = [{ crm_module: true }];
  if (tablo === 'crm_meta_connections' && p('institution_id') === A) {
    rows = [{ institution_id: A, ig_page_token: 'A-anahtar', ig_page_id: '1', ig_user_id: '1780000' }];
  }
  if (tablo === 'crm_instagram_accounts' && p('ig_user_id') === '1790000') {
    rows = [{ id: 1, ig_user_id: '1790000', page_token: 'ana-anahtar', page_id: '2', institution_id: null, is_active: true }];
  }
  return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
};
after(() => {
  globalThis.fetch = gercekFetch;
});
beforeEach(() => {
  graphCalls = [];
  hiddenRows = [];
  hiddenFails = false;
  order = [];
  graphReply = { status: 200, body: { id: '900000' } };
});

const { signAuthToken } = await import('../api/_lib/auth.js');
const { default: handler } = await import('./crm-instagram-comments.js');

async function call(sub, method, op, input = {}) {
  const u = USERS[sub];
  const res = {
    code: 200,
    status(c) {
      this.code = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
    setHeader() {}
  };
  const token = signAuthToken({ sub, role: u?.role, institution_id: u?.institution_id });
  await handler(
    {
      method,
      headers: { authorization: `Bearer ${token}` },
      query: method === 'GET' ? { op, ...input } : { op },
      body: method === 'GET' ? undefined : input
    },
    res
  );
  return res;
}

test('yorumları kurumun kendi anahtarıyla listeler', async () => {
  graphReply.body = {
    data: [{ id: '555555', text: 'merhaba', username: 'veli', hidden: true, replies: { data: [{ id: '555556', text: 'selam' }] } }],
    paging: { cursors: { after: 'X' }, next: 'https://sonraki' }
  };
  const r = await call('yonetici', 'GET', 'comments', { media_id: '1234567' });
  assert.equal(r.code, 200);
  assert.equal(r.body.data.items[0].hidden, true);
  assert.equal(r.body.data.items[0].replies[0].text, 'selam');
  assert.equal(r.body.data.next, 'X');
  assert.equal(graphCalls[0].token, 'Bearer A-anahtar');
  assert.equal(JSON.stringify(r.body).includes('anahtar'), false);
});

test('ekle, yanıtla, gizle, göster ve sil doğru Graph çağrısını yapar', async () => {
  await call('yonetici', 'POST', 'add', { media_id: '1234567', text: ' selam ' });
  await call('yonetici', 'POST', 'reply', { comment_id: '555555', text: 'yanıt' });
  await call('yonetici', 'POST', 'hide', { comment_id: '555555', media_id: '1234567', hidden: true });
  await call('yonetici', 'POST', 'hide', { comment_id: '555555', hidden: false });
  await call('yonetici', 'POST', 'delete', { comment_id: '555555' });
  assert.deepEqual(
    graphCalls.filter((c) => c.method !== 'GET').map((c) => [c.method, c.path, c.body?.message ?? c.query.hide ?? null]),
    [
      ['POST', '1234567/comments', 'selam'],
      ['POST', '555555/replies', 'yanıt'],
      ['POST', '555555', 'true'],
      ['POST', '555555', 'false'],
      ['DELETE', '555555', null]
    ]
  );
  assert.ok(graphCalls.every((c) => c.token === 'Bearer A-anahtar'));
});

test('temsilci ve oturumsuz istek reddedilir', async () => {
  assert.equal((await call('temsilci', 'POST', 'delete', { comment_id: '555555' })).code, 403);
  assert.equal(graphCalls.length, 0);
});

test('başka kurum istenirse yok sayılır, kendi anahtarı kullanılır', async () => {
  await call('yonetici', 'POST', 'delete', { comment_id: '555555', institution_id: PLATFORM });
  assert.equal(graphCalls[0].token, 'Bearer A-anahtar');
});

test('bağlantısı olmayan kurum ve yabancı hesap ana hesaba düşmez', async () => {
  assert.equal((await call('bagsiz', 'GET', 'media')).code, 409);
  assert.equal((await call('yonetici', 'POST', 'delete', { comment_id: '555555', ig_user_id: '1790000' })).code, 409);
  assert.equal((await call('yonetici', 'POST', 'delete', { comment_id: '555555', ig_user_id: '1700001' })).code, 409);
  assert.equal(graphCalls.length, 0);
});

test('geçersiz girdi Meta’ya gitmez', async () => {
  assert.equal((await call('yonetici', 'POST', 'delete', { comment_id: '../me' })).code, 400);
  assert.equal((await call('yonetici', 'POST', 'add', { media_id: '1234567', text: '  ' })).code, 400);
  assert.equal((await call('yonetici', 'POST', 'hide', { comment_id: '555555' })).code, 400);
  assert.equal((await call('yonetici', 'GET', 'delete', { comment_id: '555555' })).code, 405);
  assert.equal(graphCalls.length, 0);
});

test('Meta izin hatası anlaşılır kodla döner', async () => {
  graphReply = { status: 400, body: { error: { code: 10, message: 'no permission' } } };
  const r = await call('yonetici', 'GET', 'comments', { media_id: '1234567' });
  assert.equal(r.code, 502);
  assert.equal(r.body.error, 'permission_missing');
});

test('gizlenen yorum listede kalır, gösterilince kayıt silinir', async () => {
  graphReply.body = { id: '555555', text: 'spam', username: 'biri', timestamp: '2026-12-22T07:00:00+0000', media: { id: '1234567' } };
  assert.equal((await call('yonetici', 'POST', 'hide', { comment_id: '555555', hidden: true })).code, 200);
  assert.deepEqual(order, ['graph:GET', 'db:POST', 'graph:POST']);
  graphReply.body = { data: [] };
  const r = await call('yonetici', 'GET', 'comments', { media_id: '1234567' });
  assert.deepEqual(r.body.data.items.map((c) => [c.id, c.text, c.hidden]), [['555555', 'spam', true]]);
  await call('yonetici', 'POST', 'hide', { comment_id: '555555', hidden: false });
  assert.equal(hiddenRows.length, 0);
});

test('kayıt yazılamazsa yorum gizlenmez', async () => {
  graphReply.body = { id: '555555', media: { id: '1234567' } };
  hiddenFails = true;
  assert.equal((await call('yonetici', 'POST', 'hide', { comment_id: '555555', hidden: true })).code, 500);
  assert.ok(graphCalls.every((c) => c.method === 'GET'));
});

test('başka hesabın gizli yorumu görünmez; Instagram’da açılan yorum iki kez çıkmaz', async () => {
  hiddenRows = [
    { comment_id: '777777', ig_user_id: '1790000', media_id: '1234567', comment_text: 'yabancı' },
    { comment_id: '555555', ig_user_id: '1780000', media_id: '1234567', comment_text: 'eski' }
  ];
  graphReply.body = { data: [{ id: '555555', text: 'eski', hidden: false }] };
  const r = await call('yonetici', 'GET', 'comments', { media_id: '1234567' });
  assert.deepEqual(r.body.data.items.map((c) => [c.id, c.hidden]), [['555555', false]]);
});
