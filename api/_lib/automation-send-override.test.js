/** Otomasyon gönderimi: müşteri kurumu kendi anahtarını, platform eski yolu kullanır. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';

const PLATFORM = '73323d75-eea1-4552-8bba-d50555423589';
const MUSTERI = '11111111-2222-3333-4444-555555555555';
const BAGLANTISIZ = '99999999-2222-3333-4444-555555555555';

const gercekFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const tablo = url.pathname.split('/').pop();
  let rows = [];
  if (tablo === 'crm_meta_connections' && url.searchParams.get('institution_id') === `eq.${MUSTERI}`) {
    rows = [{ institution_id: MUSTERI, ig_page_token: 'musteri-anahtar', ig_page_id: 'sayfa', ig_user_id: '178' }];
  }
  if (tablo === 'crm_instagram_accounts') {
    const ig = url.searchParams.get('ig_user_id');
    if (ig === 'eq.ek') rows = [{ id: 1, ig_user_id: 'ek', page_token: 'ek-anahtar', page_id: 'ek-sayfa', institution_id: PLATFORM, is_active: true }];
    if (ig === 'eq.pasif') rows = [{ id: 2, ig_user_id: 'pasif', page_token: 'x', institution_id: PLATFORM, is_active: false }];
  }
  return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
};
after(() => {
  globalThis.fetch = gercekFetch;
});

const { automationSendOverride } = await import('./crm-instagram-accounts.js');

test('müşteri kurumu kendi sayfa anahtarını kullanır', async () => {
  const o = await automationSendOverride({ institution_id: MUSTERI, ig_user_id: null });
  assert.equal(o.token, 'musteri-anahtar');
  assert.equal(o.pageId, 'sayfa');
});

test('bağlantısı olmayan kurum ana hesabın anahtarına düşmez', async () => {
  const o = await automationSendOverride({ institution_id: BAGLANTISIZ });
  assert.equal(o.token, '');
  assert.equal(o.institutionScoped, true);
});

test('platform otomasyonunda eski çözüm (undefined)', async () => {
  assert.equal(await automationSendOverride({ institution_id: PLATFORM }), undefined);
  assert.equal(await automationSendOverride({ institution_id: null }), undefined);
});

test('ek hesap kendi anahtarını kullanır, pasif hesap null', async () => {
  assert.equal((await automationSendOverride({ ig_user_id: 'ek', institution_id: PLATFORM })).token, 'ek-anahtar');
  assert.equal(await automationSendOverride({ ig_user_id: 'pasif', institution_id: PLATFORM }), null);
});
