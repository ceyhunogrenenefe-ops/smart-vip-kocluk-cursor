import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { followerGroup, canAdmitToFollowerPool, DEFAULT_POOL_CAP } from './groups.js';
import { parseManualAccount } from './manual.js';
import { discoveryJobPlan, fetchOfficialSnapshot, listPlatformStatus } from './platforms.js';
import { trendRadarAccess } from './access.js';

describe('takipçi grupları', () => {
  it('sınırlar ve eksik sayı', () => {
    assert.equal(followerGroup(null), null);
    assert.equal(followerGroup(undefined), null);
    assert.equal(followerGroup(Number.NaN), null);
    assert.equal(followerGroup(-1), null);
    assert.equal(followerGroup(0), 'C');
    assert.equal(followerGroup(49_999), 'C');
    assert.equal(followerGroup(50_000), 'B');
    assert.equal(followerGroup(499_999), 'B');
    assert.equal(followerGroup(500_000), 'A');
  });

  it('başlangıç tavanı 7; sayı bilinmiyorsa içeri alınmaz', () => {
    assert.equal(DEFAULT_POOL_CAP, 7);
    assert.equal(canAdmitToFollowerPool({ activeCount: 6, followerGroup: 'A', listCode: 'A' }).ok, true);
    const full = canAdmitToFollowerPool({ activeCount: 7, followerGroup: 'B', listCode: 'B' });
    assert.equal(full.ok, false);
    assert.equal(full.reason, 'cap_reached');
    assert.equal(canAdmitToFollowerPool({ activeCount: null, followerGroup: 'C', listCode: 'C' }).reason, 'count_unknown');
    assert.equal(canAdmitToFollowerPool({ activeCount: 0, followerGroup: null, listCode: 'A' }).reason, 'followers_unknown');
    assert.equal(canAdmitToFollowerPool({ activeCount: 0, followerGroup: 'C', listCode: 'A' }).reason, 'group_mismatch');
    assert.equal(canAdmitToFollowerPool({ activeCount: 9, followerGroup: 'A', listCode: 'A', cap: 10 }).ok, true);
  });
});

describe('elle hesap girişi', () => {
  const valid = {
    name: 'Örnek Öğretmen',
    platform: 'youtube',
    profileUrl: 'https://www.youtube.com/@ornek',
    username: '@ornek',
    branches: ['lise-matematik', 'diger-yks']
  };

  it('https ve doğru host ister, grubu takipçiden üretir', () => {
    const parsed = parseManualAccount({ ...valid, followers: 12000 });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value.followerGroup, 'C');
    assert.equal(parsed.value.dataOrigin, 'manual');
    assert.equal(parsed.value.username, 'ornek');
    assert.equal(parsed.value.highPerforming, null);
  });

  it('takipçi boşsa grup null kalır', () => {
    const parsed = parseManualAccount(valid);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value.followers, null);
    assert.equal(parsed.value.followerGroup, null);
  });

  it('resmi kaynak ve yanlış host reddedilir', () => {
    assert.equal(parseManualAccount({ ...valid, dataOrigin: 'official_api' }).ok, false);
    assert.equal(parseManualAccount({ ...valid, profileUrl: 'http://www.youtube.com/@ornek' }).ok, false);
    assert.equal(
      parseManualAccount({ ...valid, platform: 'instagram', profileUrl: 'https://www.youtube.com/@ornek' }).ok,
      false
    );
  });
});

describe('platform adaptörleri', () => {
  it('anahtar yoksa bekler ve null döner, ağ çağırmaz', async () => {
    const env = {};
    const previous = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error('network');
    };
    try {
      const status = listPlatformStatus(env);
      assert.deepEqual(
        status.map((p) => p.status),
        ['pending', 'pending', 'pending']
      );
      const snap = await fetchOfficialSnapshot('instagram', env);
      assert.equal(snap.status, 'pending');
      assert.equal(snap.account, null);
      assert.equal(snap.posts, null);
      assert.equal(snap.metrics, null);
    } finally {
      globalThis.fetch = previous;
    }
  });

  it('anahtar olsa bile faz 1 metrik çekmez', async () => {
    const env = { YOUTUBE_API_KEY: 'test-key' };
    const snap = await fetchOfficialSnapshot('youtube', env);
    assert.equal(snap.status, 'configured_fetch_not_enabled');
    assert.equal(snap.metrics, null);
    assert.equal(snap.posts, null);
    const plan = discoveryJobPlan();
    assert.equal(plan.enabled, false);
    assert.equal(plan.platforms.every((p) => p.mode === 'official_api_only' && p.enabled === false), true);
  });

  it('Instagram anahtarı olsa da şema yoksa ağ çağırmaz', async () => {
    let called = false;
    const previous = globalThis.fetch;
    globalThis.fetch = () => {
      called = true;
      throw new Error('network');
    };
    try {
      const snap = await fetchOfficialSnapshot(
        'instagram',
        { INSTAGRAM_GRAPH_ACCESS_TOKEN: 'secret-token' },
        { schemaReady: false }
      );
      assert.equal(called, false);
      assert.equal(snap.status, 'schema_not_ready');
      assert.equal(snap.posts, null);
      assert.equal(snap.metrics, null);
      assert.equal(snap.account, null);
    } finally {
      globalThis.fetch = previous;
    }
  });

  it('CRM sayfa tokenını içerik anahtarı saymaz', () => {
    const [instagram] = listPlatformStatus({ INSTAGRAM_PAGE_ACCESS_TOKEN: 'page-token' });
    assert.equal(instagram.status, 'pending');
    assert.deepEqual(instagram.missingEnv, ['INSTAGRAM_GRAPH_ACCESS_TOKEN']);
  });
});

describe('roller', () => {
  it('öğretmen okur, yönetici hesap yönetir, koç giremez', () => {
    assert.equal(trendRadarAccess(['teacher']).ok, true);
    assert.equal(trendRadarAccess(['teacher']).canManageAccounts, false);
    assert.equal(trendRadarAccess(new Set(['admin'])).canManageAccounts, true);
    assert.equal(trendRadarAccess(['super_admin', 'teacher']).role, 'super_admin');
    assert.equal(trendRadarAccess(['coach']).ok, false);
    assert.equal(trendRadarAccess(['student']).ok, false);
    assert.equal(trendRadarAccess(['crm_agent']).ok, false);
  });
});
