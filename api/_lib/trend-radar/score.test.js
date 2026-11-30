import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeTrendScore, WEIGHTS, WEIGHT_TOTAL } from './score.js';

const sqlPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../sql/2026-11-30-trend-radar-foundation.sql'
);

describe('trend skoru eksik metriği sıfır saymaz', () => {
  it('yalnız 100.000 görüntüleme viral değildir ve skor üretmez', () => {
    const result = computeTrendScore({ views: 100_000 });
    assert.equal(result.score, null);
    assert.equal(result.reliability, 0);
    assert.equal(result.isViral, false);
    assert.equal(result.viewsAloneAreNotViral, true);
    assert.equal(result.components.every((c) => c.used === false), true);
  });

  it('takipçi ve tarih varken etkileşim ile hız hâlâ devre dışıdır', () => {
    const now = Date.parse('2026-11-30T09:00:00Z');
    const result = computeTrendScore({
      views: 100_000,
      followers: 50_000,
      publishedAt: new Date(now).toISOString(),
      now
    });
    const byKey = Object.fromEntries(result.components.map((c) => [c.key, c]));
    assert.equal(byKey.view_per_follower.used, true);
    assert.equal(byKey.recency.used, true);
    assert.equal(byKey.engagement.used, false);
    assert.equal(byKey.view_velocity.used, false);
    assert.equal(byKey.branch_fit.used, false);
    assert.equal(result.reliability, (WEIGHTS.viewPerFollower + WEIGHTS.recency) / WEIGHT_TOTAL);
    assert.equal(result.isViral, false);
    assert.ok(result.score > 0);
  });

  it('beğeni null ise sıfır yazılmaz; ölçülmüş 0 kullanılır', () => {
    const missing = computeTrendScore({ views: 10_000, likes: null, comments: null, shares: null });
    const measuredZero = computeTrendScore({ views: 10_000, likes: 0, comments: null, shares: null });
    assert.equal(missing.components.find((c) => c.key === 'engagement').used, false);
    const zero = measuredZero.components.find((c) => c.key === 'engagement');
    assert.equal(zero.used, true);
    assert.equal(zero.score, 0);
  });

  it('önceki görüntüleme yoksa hız uydurulmaz', () => {
    const result = computeTrendScore({ views: 100_000, viewsPrev: null, hoursBetween: 1 });
    assert.equal(result.components.find((c) => c.key === 'view_velocity').used, false);
  });

  it('bilinen branş uyumsuzluğu 0, bilinmeyen branş ise yok', () => {
    const now = Date.parse('2026-11-30T09:00:00Z');
    const publishedAt = new Date(now).toISOString();
    const mismatch = computeTrendScore({ branchFit: false, publishedAt, now });
    const unknown = computeTrendScore({ branchFit: null, publishedAt, now });
    assert.equal(mismatch.components.find((c) => c.key === 'branch_fit').score, 0);
    assert.equal(unknown.components.find((c) => c.key === 'branch_fit').used, false);
    assert.ok(unknown.score > mismatch.score);
  });
});

describe('viral eşiği görüntüleme adedi değildir', () => {
  it('20.000 görüntülemeli tam sinyal viral olabilir', () => {
    const now = Date.parse('2026-11-30T09:00:00Z');
    const result = computeTrendScore({
      views: 20_000,
      followers: 10_000,
      likes: 2000,
      comments: 400,
      shares: 200,
      viewsPrev: 1000,
      hoursBetween: 2,
      publishedAt: new Date(now - 36e5).toISOString(),
      branchFit: true,
      now
    });
    assert.equal(result.reliability, 1);
    assert.equal(result.isViral, true);
    assert.ok(result.score >= 75);
  });

  it('100.000 görüntüleme ve yalnız takipçi oranı eşiği geçmez', () => {
    const result = computeTrendScore({ views: 100_000, followers: 50_000 });
    assert.equal(result.reliability, WEIGHTS.viewPerFollower / WEIGHT_TOTAL);
    assert.equal(result.isViral, false);
  });
});

describe('SQL formülü aynı sabitleri taşır', () => {
  it('ağırlıklar ve viral yasağı dosyada durur', () => {
    const sql = fs.readFileSync(sqlPath, 'utf8');
    assert.match(sql, /TREND_WEIGHT_VIEW_PER_FOLLOWER 30/);
    assert.match(sql, /TREND_WEIGHT_VIEW_VELOCITY 25/);
    assert.match(sql, /TREND_WEIGHT_ENGAGEMENT 20/);
    assert.match(sql, /TREND_WEIGHT_RECENCY 15/);
    assert.match(sql, /TREND_WEIGHT_BRANCH_FIT 10/);
    assert.match(sql, /TREND_VIRAL_MIN_SCORE 75/);
    assert.match(sql, /TREND_VIRAL_MIN_RELIABILITY 0\.70/);
    assert.match(sql, /100000 görüntüleme tek başına viral yapmaz/);
    assert.match(sql, /compute_trend_score/);
    assert.doesNotMatch(sql, /is_viral\s*=\s*[^;]*100000/);
    assert.equal(WEIGHTS.viewPerFollower + WEIGHTS.viewVelocity + WEIGHTS.engagement + WEIGHTS.recency + WEIGHTS.branchFit, 100);
  });
});
