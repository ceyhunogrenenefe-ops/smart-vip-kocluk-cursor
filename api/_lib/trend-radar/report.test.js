import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { filterContent, shapeAdminSummary, shapeWeeklyReport, weeklyReportCsv } from './report.js';

const NOW = Date.parse('2026-11-30T09:00:00+03:00');

function card(overrides = {}) {
  return {
    id: 'post-1',
    title: 'Video',
    accountId: 'acc-1',
    accountName: 'Hesap',
    platform: 'youtube',
    branchSlugs: ['lise-fizik'],
    views: null,
    velocityPerHour: null,
    isViral: false,
    publishedAt: new Date(NOW - 60 * 60 * 1000).toISOString(),
    url: 'https://www.youtube.com/watch?v=1',
    dataOrigin: 'manual',
    ...overrides
  };
}

describe('yönetim özeti boş yolu', () => {
  it('şema yoksa sıfır üretmez', () => {
    const summary = shapeAdminSummary({ available: false, connections: [{ platform: 'youtube', status: 'pending' }] });
    assert.equal(summary.available, false);
    assert.equal(summary.videoCount, null);
    assert.equal(summary.views100k, null);
    assert.equal(summary.views500k, null);
    assert.equal(summary.platformMix, null);
    assert.equal(summary.followerPool, null);
    assert.equal(summary.collectionErrors, null);
    assert.equal(summary.connections[0].status, 'pending');
    assert.equal(shapeWeeklyReport({ available: false }), null);
    assert.equal(weeklyReportCsv(null), null);
  });

  it('satır yoksa karışım ve sayılar boş kalır', () => {
    const summary = shapeAdminSummary({
      available: true,
      accounts: [],
      cards: [],
      logs: [],
      connections: []
    });
    assert.equal(summary.available, true);
    assert.equal(summary.platformMix, null);
    assert.equal(summary.branchMix, null);
    assert.equal(summary.followerPool, null);
    assert.equal(summary.videoCount, null);
    assert.equal(summary.views100k, null);
    assert.equal(summary.views500k, null);
    assert.deepEqual(summary.fastestAccounts, []);
    assert.deepEqual(summary.collectionErrors, []);
  });
});

describe('yönetim özeti gerçek satırlardan gelir', () => {
  it('ölçülmemiş görüntülemeyi sıfır eşiğe yazmaz', () => {
    const summary = shapeAdminSummary({
      available: true,
      accounts: [
        {
          id: 'acc-1',
          name: 'Fizik',
          platform: 'youtube',
          branchSlugs: ['lise-fizik'],
          followerGroup: 'B',
          isActive: true,
          dataOrigin: 'manual',
          createdAt: new Date(NOW - 60 * 60 * 1000).toISOString(),
          followers: 80_000
        },
        {
          id: 'demo',
          name: 'Demo',
          platform: 'instagram',
          branchSlugs: ['lise-fizik'],
          followerGroup: 'A',
          isActive: true,
          dataOrigin: 'demo',
          createdAt: new Date(NOW).toISOString(),
          followers: 9
        }
      ],
      cards: [
        card({ views: 120_000, isViral: false }),
        card({ id: 'post-2', views: null, accountId: 'acc-1' }),
        card({ id: 'demo-post', views: 9_000_000, dataOrigin: 'demo', accountId: 'demo', platform: 'instagram' })
      ],
      logs: [{ status: 'error', jobKind: 'new_content', platform: 'tiktok', error: 'missing key', finishedAt: '2026-11-30T06:00:00Z' }],
      connections: [{ platform: 'tiktok', status: 'pending' }]
    });
    assert.equal(summary.videoCount, 2);
    assert.equal(summary.views100k, 1);
    assert.equal(summary.views500k, 0);
    assert.deepEqual(summary.platformMix, [{ name: 'youtube', count: 1 }]);
    assert.deepEqual(summary.followerPool, { A: 0, B: 1, C: 0 });
    assert.equal(summary.bestBranches[0].slug, 'lise-fizik');
    assert.equal(summary.bestBranches[0].views, 120_000);
    assert.equal(summary.collectionErrors.length, 1);
    assert.equal(summary.latestAccounts.some((account) => account.id === 'demo'), false);
  });

  it('100 bin görüntüleme virali açmaz', () => {
    const [matched] = filterContent([card({ views: 100_000, isViral: false })], { thresholdId: '100k', now: NOW });
    assert.equal(matched.isViral, false);
    assert.equal(matched.views, 100_000);
  });
});

describe('içerik süzgeci', () => {
  it('görüntülemesi veya tarihi olmayan kart eşiğe girmez', () => {
    const cards = [
      card({ id: 'a', views: 60_000 }),
      card({ id: 'b', views: null }),
      card({ id: 'c', views: 60_000, publishedAt: null }),
      card({ id: 'd', views: 40_000, publishedAt: new Date(NOW - 2 * 24 * 60 * 60 * 1000).toISOString() })
    ];
    const ids = filterContent(cards, { thresholdId: '50k', windowId: '24h', now: NOW }).map((item) => item.id);
    assert.deepEqual(ids, ['a']);
    const week = filterContent(cards, { thresholdId: '50k', windowId: '7d', now: NOW }).map((item) => item.id);
    assert.deepEqual(week, ['a']);
    const older = card({ id: 'e', views: 1_200_000, publishedAt: new Date(NOW - 40 * 24 * 60 * 60 * 1000).toISOString() });
    assert.equal(filterContent([older], { thresholdId: '1m', windowId: '90d', now: NOW }).length, 1);
    assert.equal(filterContent([older], { thresholdId: '1m', windowId: '30d', now: NOW }).length, 0);
  });
});

describe('haftalık rapor', () => {
  it('ilk listeleri ölçülen satırla sınırlar ve CSV boş bölümü sıfır yazmaz', () => {
    const report = shapeWeeklyReport({
      available: true,
      now: NOW,
      accounts: [
        { id: 'acc-1', name: 'Fizik', platform: 'youtube', followers: null, createdAt: new Date(NOW - 2 * 60 * 60 * 1000).toISOString(), dataOrigin: 'manual' },
        { id: 'old', name: 'Eski', platform: 'youtube', createdAt: new Date(NOW - 20 * 24 * 60 * 60 * 1000).toISOString(), dataOrigin: 'manual' }
      ],
      cards: [
        card({ views: 10, velocityPerHour: 2, branchSlugs: ['lise-fizik'] }),
        card({ id: 'slow', views: 4, velocityPerHour: null, title: 'Yavaş' })
      ],
      favorites: [
        { postId: 'post-1', profileId: 't1' },
        { postId: 'post-1', profileId: 't1' },
        { postId: 'post-1', profileId: 't2' }
      ],
      analyses: [{ topic: 'Kaldıraç', ideas: ['Kısa deney'] }],
      ideas: [{ title: 'Kaldıraç' }]
    });
    assert.equal(report.invented, false);
    assert.equal(report.topContent.length, 2);
    assert.equal(report.rising.length, 1);
    assert.equal(report.topAccounts[0].views, 14);
    assert.equal(report.topAccounts[0].followers, null);
    assert.equal(report.newlyFound.length, 1);
    assert.equal(report.mostSaved[0].saves, 2);
    assert.deepEqual(report.topics, ['Kaldıraç', 'Kısa deney']);
    const csv = weeklyReportCsv(report);
    assert.match(csv, /İlk 20 içerik/);
    assert.match(csv, /AI konu önerileri/);
    assert.equal(csv.includes('0,0,0'), false);
    const empty = weeklyReportCsv(shapeWeeklyReport({ available: true, cards: [], accounts: [], favorites: [], analyses: [], ideas: [] }));
    assert.match(empty, /kayıt yok/);
    assert.equal(empty.includes('\n0,'), false);
  });
});

describe('eşik sabitleri arayüzle aynıdır', () => {
  it('50 bin, 100 bin, 250 bin, 500 bin, 1 milyon ve süreler durur', () => {
    const ui = readFileSync(new URL('../../../student-coaching-system/src/features/trendRadar/filters.ts', import.meta.url), 'utf8');
    for (const value of ['50000', '100000', '250000', '500000', '1000000', '24h', '7d', '30d', '90d']) {
      assert.match(ui, new RegExp(value));
    }
  });
});
