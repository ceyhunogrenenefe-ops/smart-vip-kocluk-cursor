import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fetchOfficialSnapshot } from './platforms.js';
import { runTrendJob } from './jobs.js';
import {
  fetchInstagramConnectedMedia,
  mapInstagramMediaItem,
  matchConnectedAccount
} from './instagram.js';

const TOKEN = 'test-instagram-graph-token';
const NOW = Date.parse('2026-11-30T06:00:00Z');

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    }
  };
}

function graphFetch(routes) {
  const calls = [];
    const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    const found = routes.find((route) => String(url).includes(route.match));
    if (!found) return jsonResponse({ error: { message: 'unexpected', code: 100 } }, 400);
    const payload = typeof found.body === 'function' ? found.body(url) : found.body;
    const status = found.status || (payload?.error ? 400 : 200);
    return jsonResponse(payload, status);
  };
  return { calls, fetchImpl };
}

describe('instagram medya eşlemesi', () => {
  it('eksik alan null kalır, sıfır ölçülmüş sayıdır', () => {
    const mapped = mapInstagramMediaItem({
      id: '1789',
      permalink: 'https://www.instagram.com/reel/ABC/',
      timestamp: '2026-11-30T06:00:00+0000',
      like_count: 0,
      media_product_type: 'REELS',
      media_type: 'VIDEO'
    }, 'acc-1');
    assert.equal(mapped.contentType, 'reel');
    assert.equal(mapped.metrics.likes, 0);
    assert.equal(mapped.metrics.comments, null);
    assert.equal(mapped.metrics.views, null);
    assert.equal(mapped.metrics.shares, null);
    assert.equal(mapped.title, null);
    assert.equal(mapInstagramMediaItem({ id: '1', permalink: 'http://instagram.com/p/x/' }, 'acc-1'), null);
  });

  it('başka kullanıcı adını profil yolu sanmaz', () => {
    const connected = { id: 'ig-1', username: 'onlinevip' };
    const accounts = [
      { id: 'mine', username: '@OnlineVip', profileUrl: 'https://www.instagram.com/onlinevip/' },
      { id: 'other', username: 'baskahoca', profileUrl: 'https://www.instagram.com/baskahoca/' },
      { id: 'reel', username: null, profileUrl: 'https://www.instagram.com/reel/ABC/' }
    ];
    assert.equal(matchConnectedAccount(connected, accounts)?.id, 'mine');
    assert.equal(matchConnectedAccount({ id: 'ig-9', username: null }, accounts), null);
  });
});

describe('bağlı hesap okuması', () => {
  const accounts = [
    { id: 'mine', username: 'onlinevip', profileUrl: 'https://www.instagram.com/onlinevip/' },
    { id: 'other', username: 'baskahoca', profileUrl: 'https://www.instagram.com/baskahoca/' }
  ];

  it('token hesabı göremezse skip eder ve metrik yazmaz', async () => {
    const { calls, fetchImpl } = graphFetch([
      { match: 'graph.instagram.com', status: 400, body: { error: { message: 'invalid', code: 190 } } },
      { match: 'graph.facebook.com', status: 400, body: { error: { message: 'invalid', code: 190 } } }
    ]);
    const snap = await fetchInstagramConnectedMedia(
      { INSTAGRAM_GRAPH_ACCESS_TOKEN: TOKEN },
      { schemaReady: true, accounts, username: 'baskahoca', fetch: fetchImpl }
    );
    assert.equal(snap.status, 'skipped');
    assert.equal(snap.error, 'token_cannot_see_account');
    assert.equal(snap.posts, null);
    assert.equal(snap.metrics, null);
    assert.equal(calls.length > 0, true);
    assert.equal(calls.every((call) => !call.url.includes('baskahoca')), true);
    assert.equal(calls.every((call) => !call.url.includes('access_token')), true);
    assert.equal(calls.every((call) => !call.url.includes(TOKEN)), true);
    assert.equal(calls.every((call) => call.init.headers.Authorization === `Bearer ${TOKEN}`), true);
    assert.equal(calls.every((call) => call.init.credentials === 'omit'), true);
    assert.equal(JSON.stringify(snap).includes(TOKEN), false);
  });

  it('reddedilen görüntüleme alanını düşer, dönen beğeni ve yorumu yazar', async () => {
    let mediaCalls = 0;
    const { calls, fetchImpl } = graphFetch([
      {
        match: 'graph.instagram.com/v21.0/me?fields=id',
        body: { id: 'app-scoped', user_id: '17840000000000001', username: 'onlinevip', account_type: 'BUSINESS' }
      },
      {
        match: 'me/media',
        body: (url) => {
          mediaCalls += 1;
          if (String(url).includes('total_views_count')) {
            return { error: { message: '(#100) Tried accessing nonexisting field (total_views_count)', code: 100 } };
          }
          return {
            data: [
              {
                id: 'm1',
                caption: 'Gizli metin yazılmasın diye capability dışında',
                permalink: 'https://www.instagram.com/reel/M1/',
                timestamp: '2026-11-29T10:00:00+0000',
                username: 'onlinevip',
                like_count: 4,
                comments_count: 1,
                media_type: 'VIDEO',
                media_product_type: 'REELS'
              },
              {
                id: 'm2',
                permalink: 'https://www.instagram.com/p/M2/',
                username: 'baskahoca',
                like_count: 9,
                comments_count: 2,
                media_type: 'IMAGE'
              }
            ]
          };
        }
      }
    ]);
    const snap = await fetchOfficialSnapshot(
      'instagram',
      { INSTAGRAM_GRAPH_ACCESS_TOKEN: TOKEN },
      { schemaReady: true, accounts, username: 'baskahoca', fetch: fetchImpl }
    );
    assert.equal(mediaCalls >= 2, true);
    assert.equal(snap.status, 'configured');
    assert.equal(snap.account.id, 'mine');
    assert.equal(snap.posts.length, 1);
    assert.equal(snap.posts[0].externalId, 'm1');
    assert.equal(snap.posts[0].metrics.views, null);
    assert.equal(snap.posts[0].metrics.likes, 4);
    assert.equal(snap.posts[0].metrics.comments, 1);
    assert.equal(snap.metrics, null);
    assert.deepEqual(snap.skips, [{ accountId: 'other', reason: 'token_cannot_see_account' }]);
    assert.equal(snap.capability.viewField, null);
    assert.equal(snap.capability.fieldsRejected.includes('total_views_count'), true);
    assert.equal(snap.capability.likesPresent, true);
    assert.equal(snap.capability.commentsPresent, true);
    assert.equal(calls.every((call) => !String(call.url).includes('baskahoca')), true);
    assert.equal(calls.every((call) => !String(call.url).includes('access_token')), true);
  });

  it('iş, bağlı hesabın metriklerini yazar ve diğerini skip eder', async () => {
    const state = { logs: [], posts: [], metrics: [] };
    const deps = {
      async findLog() { return null; },
      async writeLog(entry) {
        state.logs.push(entry);
        return { ok: true };
      },
      async findPost(platform, externalId) {
        return state.posts.find((post) => post.platform === platform && post.externalId === externalId) || null;
      },
      async insertPost(post) {
        const id = `post-${state.posts.length + 1}`;
        state.posts.push({ ...post, id });
        return { id, duplicate: false };
      },
      async insertMetric(row) {
        state.metrics.push(row);
        return { duplicate: false };
      }
    };
    const { fetchImpl } = graphFetch([
      {
        match: 'graph.facebook.com/v21.0/me?fields=id,instagram_business_account',
        body: { id: 'page-1', instagram_business_account: { id: '17840000000000009', username: 'onlinevip' } }
      },
      {
        match: 'graph.instagram.com',
        status: 400,
        body: { error: { message: 'not an instagram user token', code: 190 } }
      },
      {
        match: '/17840000000000009/media',
        body: {
          data: [{
            id: 'vid-1',
            permalink: 'https://www.instagram.com/reel/VID1/',
            timestamp: '2026-11-28T08:00:00+0000',
            username: 'onlinevip',
            caption: 'Kısa anlatım',
            like_count: 12,
            comments_count: 3,
            total_views_count: 80,
            media_type: 'VIDEO',
            media_product_type: 'REELS'
          }]
        }
      }
    ]);
    const previous = globalThis.fetch;
    globalThis.fetch = fetchImpl;
    try {
      const result = await runTrendJob({
        jobId: 'new_content',
        now: NOW,
        env: {
          INSTAGRAM_GRAPH_ACCESS_TOKEN: TOKEN,
          YOUTUBE_API_KEY: 'yt',
          TIKTOK_CLIENT_KEY: 'a',
          TIKTOK_CLIENT_SECRET: 'b'
        },
        schemaReady: true,
        accounts,
        deps
      });
      assert.equal(state.posts.length, 1);
      assert.equal(state.metrics.length, 1);
      assert.equal(state.metrics[0].views, 80);
      assert.equal(state.metrics[0].likes, 12);
      assert.equal(state.metrics[0].comments, 3);
      assert.equal(state.metrics[0].shares, null);
      const instagram = result.logs.find((log) => log.platform === 'instagram' && log.status === 'ok');
      assert.equal(instagram.rowsWritten, 1);
      const skipped = result.logs.find((log) => log.platform === 'instagram' && log.error === 'token_cannot_see_account');
      assert.equal(skipped.status, 'skipped');
      assert.equal(result.logs.find((log) => log.platform === 'youtube').error, 'fetch_not_enabled');
      assert.equal(result.instagramCapability.viewField, 'total_views_count');
      assert.equal(result.instagramCapability.username, 'onlinevip');
      assert.equal(JSON.stringify(result.instagramCapability).includes('Kısa anlatım'), false);
      assert.equal(JSON.stringify(result).includes(TOKEN), false);
    } finally {
      globalThis.fetch = previous;
    }
  });
});
