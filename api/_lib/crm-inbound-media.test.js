/** WhatsApp'tan gelen dosya kapalı depoya alınır, anahtar dışarı sızmaz, silinince dosya da gider. */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
process.env.META_WHATSAPP_TOKEN = 'gizli-anahtar';

const PLATFORM = '73323d75-eea1-4552-8bba-d50555423589';
const satir = (ek = {}) => ({
  id: 'msg-1',
  conversation_id: 'conv-1',
  institution_id: PLATFORM,
  message_type: 'video',
  media_url: null,
  payload: { type: 'video', video: { id: '111', mime_type: 'video/mp4' } },
  created_at: new Date(Date.now() - 86_400_000).toISOString(),
  ...ek
});

let istekler;
let graph;
let dosyaAdresi;
let adaylar;
let guncellenen;
let yuklemeHatasi;
let depoIstegi;
const json = (v, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
const gercekFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const method = init.method || 'GET';
  const headers = new Headers(init.headers);
  istekler.push({ host: url.hostname, path: url.pathname, method, headers, body: init.body, params: url.searchParams });
  if (url.hostname === 'graph.facebook.com') return graph(url);
  if (url.hostname !== 'supabase.test') return new Response(Buffer.from('VIDEO'));
  if (url.pathname.startsWith('/storage/')) {
    if (url.pathname.includes('/object/sign/')) return json({ signedURL: '/object/sign/crm-media/x?token=t' });
    if (method === 'POST' && url.pathname.endsWith('/bucket')) depoIstegi = JSON.parse(init.body);
    if (yuklemeHatasi && url.pathname.includes('/object/crm-media/')) return json({ message: yuklemeHatasi }, 413);
    return json({ name: 'crm-media', Key: 'x', Id: '1' });
  }
  if (url.pathname.endsWith('/crm_messages')) return json(method === 'PATCH' ? guncellenen : adaylar);
  return json(headers.get('accept')?.includes('pgrst.object') ? null : []);
};
after(() => {
  globalThis.fetch = gercekFetch;
});
beforeEach(() => {
  istekler = [];
  adaylar = [];
  guncellenen = [{ id: 'msg-1' }];
  yuklemeHatasi = null;
  dosyaAdresi = 'https://lookaside.fbsbx.com/whatsapp/x';
  graph = () => json({ url: dosyaAdresi, mime_type: 'video/mp4', file_size: 5 });
});

const M = await import('./crm-inbound-media.js');
const yama = () => istekler.filter((r) => r.method === 'PATCH').map((r) => JSON.parse(r.body));
const yuklemeler = () => istekler.filter((r) => r.method === 'POST' && r.path.includes('/object/crm-media/'));

test('gelen video indirilir, depoya yazılır ve mesaja yolu işlenir', async () => {
  const path = await M.archiveMessageMedia(satir());
  assert.equal(path, `${PLATFORM}/conv-1/msg-1.mp4`);
  assert.equal(yuklemeler().length, 1);
  assert.deepEqual(yama(), [{ media_url: `crm-media:${path}` }]);
});

test('depo kapalı açılır; projenin genel sınırına takılan boyut sınırı istenmez', () => {
  // İlk testte açılan deponun isteği
  assert.equal(depoIstegi.public, false);
  assert.equal(depoIstegi.file_size_limit ?? null, null);
});

test('depo sınırından büyük dosya bir kez denenir, sonra atlanır', async () => {
  yuklemeHatasi = 'The object exceeded the maximum allowed size';
  await assert.rejects(M.archiveMessageMedia(satir()), { code: 'too_large' });
  assert.deepEqual(yama(), [{ media_url: 'meta-media-toolarge:111' }]);
  adaylar = [satir({ media_url: 'meta-media-toolarge:111' })];
  assert.equal((await M.runMediaArchiveJob()).candidates, 0);
});

test('erişim anahtarı Meta dışı adrese gönderilmez', async () => {
  dosyaAdresi = 'https://kotu.example.com/x';
  await assert.rejects(M.archiveMessageMedia(satir()), { code: 'meta' });
  assert.ok(!istekler.some((r) => r.host === 'kotu.example.com'));
  assert.equal(M.isMetaMediaHost('https://fbsbx.com.kotu.com/x'), false);
  assert.equal(M.isMetaMediaHost('http://lookaside.fbsbx.com/x'), false);
});

test('zaten alınmış dosya yeniden indirilmez', async () => {
  assert.equal(await M.archiveMessageMedia(satir({ media_url: 'crm-media:a/b/c.mp4' })), 'a/b/c.mp4');
  assert.equal(istekler.length, 0);
});

test('Meta "yok" derse yalnız 7 günden eski mesaj kalıcı işaretlenir', async () => {
  graph = () => json({ error: { code: 100 } }, 400);
  await assert.rejects(M.archiveMessageMedia(satir()), { code: 'expired' });
  assert.deepEqual(yama(), []);
  const eski = new Date(Date.now() - 10 * 86_400_000).toISOString();
  await assert.rejects(M.archiveMessageMedia(satir({ created_at: eski })), { code: 'expired' });
  assert.deepEqual(yama(), [{ media_url: 'meta-media-expired:111' }]);
});

test('indirme sürerken silinen mesajın dosyası depoda kalmaz', async () => {
  guncellenen = [];
  await assert.rejects(M.archiveMessageMedia(satir()), { code: 'deleted' });
  assert.ok(istekler.some((r) => r.method === 'DELETE' && r.path.includes('/object/crm-media')));
});

test('metin mesajı ve açık bağlantılı (Instagram / panelden giden) medya atlanır', () => {
  assert.equal(M.messageMediaInfo(satir({ message_type: 'text', payload: { text: { body: 'x' } } })), null);
  assert.equal(M.messageMediaInfo(satir({ media_url: 'https://x.test/a.pdf' })), null);
  assert.equal(M.messageMediaInfo(satir({ payload: { video: { id: '../1' } } })), null);
});

test('belge kendi adıyla iner; yol dosya adından etkilenmez', () => {
  const row = satir({
    message_type: 'document',
    payload: { document: { id: '5', mime_type: 'application/pdf', filename: '../../Özgeçmiş.PDF' } }
  });
  const info = M.messageMediaInfo(row);
  assert.equal(info.filename, '../../Özgeçmiş.PDF');
  assert.equal(M.mediaStoragePath(row, info), `${PLATFORM}/conv-1/msg-1.pdf`);
});

test('cron: biri başarısız olsa da diğerleri alınır, süresi dolmuşlar denenmez', async () => {
  adaylar = [
    satir({ id: 'a', payload: { video: { id: '1' } } }),
    satir({ id: 'b', payload: { video: { id: '2' } } }),
    satir({ id: 'c', media_url: 'meta-media-expired:3', payload: { video: { id: '3' } } })
  ];
  graph = (u) => (u.pathname.endsWith('/1') ? json({}, 500) : json({ url: dosyaAdresi, mime_type: 'video/mp4' }));
  const r = await M.runMediaArchiveJob();
  assert.equal(r.candidates, 2);
  assert.equal(r.archived, 1);
  assert.deepEqual(r.errors, { meta: 1 });
});

test('cron: anahtarı reddedilen kurum o turda bir kez denenir', async () => {
  adaylar = [satir({ id: 'a' }), satir({ id: 'b' })];
  graph = () => json({ error: { code: 190 } }, 401);
  const r = await M.runMediaArchiveJob({ concurrency: 1 });
  assert.deepEqual([r.failed, r.left], [1, 1]);
});

test('silmede yalnız depodaki dosyalar kaldırılır', async () => {
  assert.equal(await M.removeStoredMedia([{ media_url: 'crm-media:a/b/c.mp4' }, { media_url: null }]), 1);
  assert.equal(await M.removeStoredMedia([{ media_url: 'https://x.test/a' }]), 0);
});
