import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AD_BRANCH_SLUG,
  buildDashboardSections,
  buildPostCard,
  isAdAccount,
  parseContentIdea,
  parseManualPost,
  poolSlotChange
} from './dashboard.js';
import { parseAccountPatch } from './account-patch.js';

const now = Date.parse('2026-11-30T09:00:00Z');

function account(extra = {}) {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name: 'Hesap',
    platform: 'youtube',
    followers: 20000,
    isActive: true,
    isAd: false,
    branchSlugs: ['lise-matematik'],
    createdAt: '2026-11-20T09:00:00Z',
    ...extra
  };
}

describe('video kartı uydurma yapmaz', () => {
  it('100 bin görüntüleme viral değildir ve eksik beğeni null kalır', () => {
    const card = buildPostCard(
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        url: 'https://www.youtube.com/watch?v=abc',
        title: 'Konu',
        publishedAt: null,
        thumbnailUrl: null
      },
      account({ followers: null }),
      [{ measuredAt: '2026-11-30T08:00:00Z', views: 100_000, likes: null, comments: null, shares: null }],
      { now, favoriteIds: new Set() }
    );
    assert.equal(card.reaches100k, true);
    assert.equal(card.isViral, false);
    assert.equal(card.likes, null);
    assert.equal(card.trendScore, null);
    assert.equal(card.thumbnailUrl, null);
    assert.equal(card.velocityPerHour, null);
    assert.equal(card.followers, null);
  });

  it('tek ölçüm yükselen listesine girmez', () => {
    const card = buildPostCard(
      {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        url: 'https://www.youtube.com/shorts/abc',
        publishedAt: '2026-11-29T09:00:00Z'
      },
      account(),
      [{ measuredAt: '2026-11-30T08:00:00Z', views: 4000, likes: 10, comments: 1, shares: null }],
      { now }
    );
    const sections = buildDashboardSections({ cards: [card], accounts: [], now, branchSlug: 'all' });
    assert.equal(sections.rising.length, 0);
    assert.equal(sections.mostViewed.length, 1);
    assert.equal(sections.views100k.length, 0);
    assert.equal(card.shares, null);
  });

  it('iki ölçüm arasındaki artış yükselendir', () => {
    const card = buildPostCard(
      {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        url: 'https://www.tiktok.com/@ornek/video/1',
        publishedAt: '2026-11-28T09:00:00Z'
      },
      account({ branchSlugs: ['ortaokul-fen-bilimleri'] }),
      [
        { measuredAt: '2026-11-29T08:00:00Z', views: 1000, likes: 10, comments: 0, shares: 0 },
        { measuredAt: '2026-11-30T08:00:00Z', views: 5000, likes: 40, comments: 2, shares: 1 }
      ],
      { now }
    );
    const sections = buildDashboardSections({
      cards: [card],
      accounts: [],
      now,
      branchSlug: 'ortaokul-fen-bilimleri'
    });
    assert.equal(sections.rising.length, 1);
    assert.ok(card.velocityPerHour > 0);
    assert.equal(buildDashboardSections({ cards: [card], accounts: [], now, branchSlug: 'lise-fizik' }).rising.length, 0);
  });

  it('yayın tarihi yoksa haftalık listeye girmez', () => {
    const card = buildPostCard(
      { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', url: 'https://www.instagram.com/reel/abc' },
      account(),
      [{ measuredAt: '2026-11-30T08:00:00Z', views: 10, likes: 1, comments: 0, shares: 0 }],
      { now }
    );
    assert.equal(buildDashboardSections({ cards: [card], now }).weekly.length, 0);
  });
});

describe('hesap etiketi ve havuz yuvası', () => {
  it('reklam branşı okul dersi sayılmaz', () => {
    assert.equal(isAdAccount([{ slug: 'lise-matematik', kind: 'school_subject' }]), false);
    assert.equal(isAdAccount([{ slug: AD_BRANCH_SLUG, kind: 'ad_creative' }]), true);
  });

  it('aynı grupta kalan aktif hesap yeni yuva istemez', () => {
    assert.equal(poolSlotChange({ fromGroup: 'A', fromActive: true, toGroup: 'A', toActive: true }).needsSlot, false);
    assert.equal(poolSlotChange({ fromGroup: 'B', fromActive: false, toGroup: 'B', toActive: true }).needsSlot, true);
    assert.equal(poolSlotChange({ fromGroup: 'C', fromActive: true, toGroup: null, toActive: true }).needsSlot, false);
    assert.equal(poolSlotChange({ fromGroup: 'A', fromActive: true, toGroup: 'A', toActive: false }).frees, 'A');
  });

  it('pasife alma yalnız isActive gönderir', () => {
    const parsed = parseAccountPatch({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      isActive: false
    });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value.isActive, false);
    assert.equal('followers' in parsed.value, false);
  });

  it('boş takipçi grubu siler', () => {
    const parsed = parseAccountPatch({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      followers: null
    });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value.followers, null);
    assert.equal(parsed.value.followerGroup, null);
  });
});

describe('elle içerik ve fikir', () => {
  it('boş metrik null kalır, sıfır ölçülmüş sayılır', () => {
    const parsed = parseManualPost({
      accountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      url: 'https://www.youtube.com/watch?v=abc',
      views: '',
      likes: 0,
      contentType: 'ad'
    });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value.views, null);
    assert.equal(parsed.value.likes, 0);
    assert.equal(parsed.value.shares, null);
    assert.equal(parsed.value.dataOrigin, 'manual');
  });

  it('fikir başlıksız yazılmaz', () => {
    assert.equal(parseContentIdea({ title: '  ' }).ok, false);
    assert.equal(parseContentIdea({ title: 'Üç saniyelik soru' }).ok, true);
  });
});
