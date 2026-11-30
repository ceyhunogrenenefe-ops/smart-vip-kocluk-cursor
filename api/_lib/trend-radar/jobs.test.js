import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { computeTrendScore } from './score.js';
import {
  CRON_ARMED,
  JOB_INTENT,
  acceptOfficialPost,
  dedupeIncomingPosts,
  jobIdempotencyKey,
  metricRowOrNull,
  runTrendJob,
  shapeWeeklyReport
} from './jobs.js';
import { fanOutNotifications, normalizePreferences, parsePreferencePatch, webPushPlan } from './notify.js';

const NOW = Date.parse('2026-11-30T06:00:00Z');

function memory(seed = {}) {
  const state = {
    logs: [],
    posts: [],
    metrics: [],
    scores: [],
    notifications: [],
    snapshotCalls: [],
    inputs: seed.inputs || [],
    accounts: seed.accounts || [],
    teachers: seed.teachers || [],
    preferences: seed.preferences || [],
    weekly: seed.weekly,
    snapshot: seed.snapshot
  };
  return {
    state,
    async findLog(idempotencyKey) {
      return state.logs.find((log) => log.idempotencyKey === idempotencyKey && (log.status === 'ok' || log.status === 'skipped')) || null;
    },
    async writeLog(entry) {
      state.logs.push(entry);
      return { ok: true };
    },
    async findPost(platform, externalId) {
      return state.posts.find((post) => post.platform === platform && post.externalId === externalId) || null;
    },
    async insertPost(post) {
      const existing = state.posts.find((row) => row.platform === post.platform && row.externalId === post.externalId);
      if (existing) return { id: existing.id, duplicate: true };
      const id = `post-${state.posts.length + 1}`;
      state.posts.push({ ...post, id });
      return { id, duplicate: false };
    },
    async insertMetric(row) {
      const duplicate = state.metrics.some((metric) => metric.postId === row.postId && metric.measuredAt === row.measuredAt);
      if (duplicate) return { duplicate: true };
      state.metrics.push(row);
      return { duplicate: false };
    },
    async listScoreInputs() {
      return state.inputs;
    },
    async findScore(postId, day) {
      return state.scores.find((score) => score.postId === postId && String(score.computedAt).startsWith(day)) || null;
    },
    async insertScore(row) {
      state.scores.push(row);
    },
    async listNewAccounts() {
      return state.accounts;
    },
    async teachers() {
      return state.teachers;
    },
    async preferences() {
      return state.preferences;
    },
    async existingNotificationKeys() {
      return new Set(state.notifications.map((row) => `${row.profileId}:${row.kind}:${row.payload.dedupe}`));
    },
    async insertNotifications(rows) {
      state.notifications.push(...rows);
    },
    async weeklyData() {
      return state.weekly;
    },
    snapshot: state.snapshot
      ? async (platform, env) => {
          state.snapshotCalls.push(platform);
          return state.snapshot(platform, env);
        }
      : undefined
  };
}

describe('iş takvimi kurulu değil', () => {
  it('dört işin niyeti yazılıdır, cron kapalıdır', () => {
    assert.equal(CRON_ARMED, false);
    assert.equal(JOB_INTENT.new_content.armed, false);
    assert.equal(JOB_INTENT.new_content.everyHours, 6);
    assert.equal(JOB_INTENT.metric_refresh.armed, false);
    assert.equal(JOB_INTENT.trend_recompute.at, '09:00');
    assert.equal(JOB_INTENT.trend_recompute.timeZone, 'Europe/Istanbul');
    assert.equal(JOB_INTENT.weekly_report.weekday, 'Monday');
    const vercel = readFileSync(new URL('../../../vercel.json', import.meta.url), 'utf8');
    assert.equal(vercel.includes('trend-radar'), false);
    const source = readFileSync(new URL('./jobs.js', import.meta.url), 'utf8');
    assert.equal(source.includes('fetch('), false);
    const sql = readFileSync(new URL('../../../sql/2026-11-30-trend-radar-foundation.sql', import.meta.url), 'utf8');
    assert.match(sql, /social_posts_platform_external_uniq/);
  });

  it('aynı pencerede aynı anahtarı üretir', () => {
    assert.equal(
      jobIdempotencyKey('new_content', NOW, 'youtube'),
      'new_content:youtube:2026-11-30:h06'
    );
    assert.equal(jobIdempotencyKey('weekly_report', NOW), 'weekly_report:all:2026-11-30');
  });
});

describe('şema veya anahtar yoksa iş durur', () => {
  it('şema yoksa hiçbir yazma çağrılmaz', async () => {
    let called = false;
    const deps = { writeLog() { called = true; } };
    const result = await runTrendJob({
      jobId: 'new_content',
      now: NOW,
      schemaReady: false,
      deps
    });
    assert.equal(result.status, 'skipped');
    assert.equal(result.reason, 'schema_not_ready');
    assert.equal(result.cronArmed, false);
    assert.equal(result.logs[0].persisted, false);
    assert.equal(called, false);
  });

  it('platform anahtarı yoksa skip kaydı yazılır ve anlık görüntü istenmez', async () => {
    const deps = memory({
      snapshot() {
        throw new Error('snapshot çağrılmamalı');
      }
    });
    const previous = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error('network');
    };
    try {
      const result = await runTrendJob({
        jobId: 'metric_refresh',
        now: NOW,
        env: {},
        schemaReady: true,
        deps
      });
      assert.equal(result.cronArmed, false);
      assert.equal(deps.state.snapshotCalls.length, 0);
      assert.equal(deps.state.posts.length, 0);
      assert.equal(deps.state.metrics.length, 0);
      assert.equal(deps.state.logs.every((log) => log.status === 'skipped' && log.error.startsWith('missing:')), true);
      const again = await runTrendJob({
        jobId: 'metric_refresh',
        now: NOW,
        env: {},
        schemaReady: true,
        deps
      });
      assert.equal(again.logs.every((log) => log.error === 'already_ran'), true);
      assert.equal(deps.state.logs.length, 3);
    } finally {
      globalThis.fetch = previous;
    }
  });

  it('şema yokken token olsa da Instagram çağrılmaz', async () => {
    let called = false;
    const previous = globalThis.fetch;
    globalThis.fetch = () => {
      called = true;
      throw new Error('network');
    };
    try {
      const result = await runTrendJob({
        jobId: 'new_content',
        now: NOW,
        env: { INSTAGRAM_GRAPH_ACCESS_TOKEN: 'secret-token' },
        schemaReady: false,
        deps: { writeLog() { throw new Error('yazılmamalı'); } }
      });
      assert.equal(called, false);
      assert.equal(result.reason, 'schema_not_ready');
      assert.equal(result.logs[0].persisted, false);
    } finally {
      globalThis.fetch = previous;
    }
  });

  it('YouTube ve TikTok anahtarı canlı çağrı açmaz', async () => {
    const deps = memory();
    const previous = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error('network');
    };
    try {
      const result = await runTrendJob({
        jobId: 'new_content',
        now: NOW,
        env: { YOUTUBE_API_KEY: 'present', TIKTOK_CLIENT_KEY: 'a', TIKTOK_CLIENT_SECRET: 'b' },
        schemaReady: true,
        deps
      });
      assert.equal(deps.state.posts.length, 0);
      assert.equal(deps.state.metrics.length, 0);
      assert.equal(result.logs.every((log) => log.error === 'fetch_not_enabled' || log.error.startsWith('missing:')), true);
      assert.equal(result.logs.find((log) => log.platform === 'youtube').error, 'fetch_not_enabled');
      assert.equal(result.logs.find((log) => log.platform === 'tiktok').error, 'fetch_not_enabled');
    } finally {
      globalThis.fetch = previous;
    }
  });
});

describe('aynı gönderi iki kez yazılmaz', () => {
  it('aynı platform ve external id tek satırdır', async () => {
    const deps = memory({
      snapshot(platform) {
        if (platform !== 'youtube') return { posts: null, metrics: null, account: null, status: 'configured_fetch_not_enabled' };
        return {
          status: 'configured',
          account: { id: 'acc-1' },
          posts: [
            { externalId: 'yt-1', url: 'https://www.youtube.com/watch?v=yt-1', accountId: 'acc-1', title: 'Bir', metrics: { views: 10, likes: null, comments: null, shares: null } },
            { externalId: 'yt-1', url: 'https://www.youtube.com/watch?v=yt-1', accountId: 'acc-1', title: 'Bir', metrics: { views: 10, likes: null, comments: null, shares: null } }
          ]
        };
      }
    });
    const env = { YOUTUBE_API_KEY: 'present' };
    await runTrendJob({ jobId: 'new_content', now: NOW, env, schemaReady: true, deps });
    assert.equal(deps.state.posts.length, 1);
    assert.equal(deps.state.metrics.length, 1);
    assert.equal(deps.state.metrics[0].views, 10);
    deps.state.logs = [];
    await runTrendJob({ jobId: 'new_content', now: NOW, env, schemaReady: true, deps });
    assert.equal(deps.state.posts.length, 1);
    assert.equal(deps.state.metrics.length, 1);
  });

  it('boş metrik sıfır satır olmaz, ölçülmüş sıfır yazılır', () => {
    assert.equal(metricRowOrNull({ views: null, likes: null, comments: '', shares: null }), null);
    assert.deepEqual(metricRowOrNull({ views: 0, likes: null, comments: null, shares: null }).views, 0);
    assert.equal(acceptOfficialPost({ externalId: 'x', url: 'https://youtu.be/x' }), null);
    const { unique, duplicates } = dedupeIncomingPosts([
      { externalId: 'a', url: 'https://youtu.be/a', accountId: '1', platform: 'youtube' },
      { externalId: 'a', url: 'https://youtu.be/a', accountId: '1', platform: 'youtube' }
    ]);
    assert.equal(unique.length, 1);
    assert.equal(duplicates, 1);
  });

  it('metrik yenileme var olmayan gönderiyi eklemez', async () => {
    const deps = memory({
      snapshot() {
        return {
          posts: [
            { externalId: 'missing', url: 'https://www.youtube.com/watch?v=missing', accountId: 'acc', metrics: { views: null, likes: null, comments: null, shares: null } },
            { externalId: 'known', url: 'https://www.youtube.com/watch?v=known', accountId: 'acc', metrics: { views: 0, likes: null, comments: null, shares: null } }
          ]
        };
      }
    });
    deps.state.posts.push({ id: 'post-known', platform: 'youtube', externalId: 'known' });
    const env = { YOUTUBE_API_KEY: 'present' };
    await runTrendJob({ jobId: 'metric_refresh', now: NOW, env, schemaReady: true, deps });
    assert.equal(deps.state.posts.length, 1);
    assert.equal(deps.state.metrics.length, 1);
    assert.equal(deps.state.metrics[0].views, 0);
    assert.equal(deps.state.metrics[0].likes, null);
  });

  it('yazma hatası loga düşer', async () => {
    const deps = memory({
      snapshot(platform) {
        if (platform !== 'youtube') return { posts: null, metrics: null, account: null };
        return {
          posts: [{
            externalId: 'a',
            url: 'https://www.youtube.com/watch?v=a',
            accountId: '1',
            metrics: { views: 3, likes: null, comments: null, shares: null }
          }]
        };
      }
    });
    deps.insertPost = async () => {
      throw new Error('db down');
    };
    const result = await runTrendJob({
      jobId: 'new_content',
      now: NOW,
      env: { YOUTUBE_API_KEY: 'present' },
      schemaReady: true,
      deps
    });
    const youtube = result.logs.find((log) => log.platform === 'youtube');
    assert.equal(youtube?.status, 'error');
    assert.equal(youtube?.error, 'db down');
    assert.equal(deps.state.posts.length, 0);
    assert.equal(result.push.sent, false);
  });
});

describe('skor ve haftalık rapor uydurma yapmaz', () => {
  it('100 bin görüntüleme tek başına bildirim üretmez', async () => {
    const viral = {
      postId: 'viral',
      title: 'Tam sinyal',
      branchIds: ['br-1'],
      views: 20_000,
      followers: 10_000,
      likes: 2000,
      comments: 400,
      shares: 200,
      viewsPrev: 1000,
      hoursBetween: 2,
      publishedAt: new Date(NOW - 36e5).toISOString(),
      branchFit: true
    };
    assert.equal(computeTrendScore({ ...viral, now: NOW }).isViral, true);
    const deps = memory({
      inputs: [
        viral,
        { postId: 'views-only', title: 'Yalnız görüntüleme', branchIds: ['br-1'], views: 100_000 }
      ],
      teachers: [{ profileId: 'teacher-1', branchIds: ['br-1'] }]
    });
    const result = await runTrendJob({ jobId: 'trend_recompute', now: NOW, schemaReady: true, deps });
    assert.equal(result.push.sent, false);
    assert.equal(result.emailsSent, 0);
    assert.equal(deps.state.scores.length, 2);
    assert.equal(deps.state.scores.find((score) => score.postId === 'views-only').isViral, false);
    assert.equal(deps.state.notifications.some((row) => row.kind === 'new_viral' && row.payload.postId === 'views-only'), false);
    assert.equal(deps.state.notifications.filter((row) => row.kind === 'new_viral').length, 1);
    const again = await runTrendJob({ jobId: 'trend_recompute', now: NOW, schemaReady: true, deps });
    assert.equal(again.logs[0].error, 'already_ran');
    assert.equal(deps.state.notifications.filter((row) => row.kind === 'new_viral').length, 1);
  });

  it('kapalı tercih satır yazmaz', async () => {
    const deps = memory({
      inputs: [{
        postId: 'rise',
        title: 'Yükselen',
        branchIds: ['br-1'],
        views: 500,
        viewsPrev: 100,
        hoursBetween: 5,
        publishedAt: new Date(NOW - 36e5).toISOString()
      }],
      teachers: [{ profileId: 'teacher-1', branchIds: ['br-1'] }],
      preferences: [{ profileId: 'teacher-1', kind: 'rising_in_branch', inApp: false, webPush: true }]
    });
    const result = await runTrendJob({ jobId: 'trend_recompute', now: NOW, schemaReady: true, deps });
    assert.equal(deps.state.notifications.length, 0);
    assert.equal(result.pushSent, 0);
    assert.equal(webPushPlan({ webPush: true }).sent, false);
    assert.equal(webPushPlan({ webPush: true }).reason, 'skeleton_no_vendor_key');
  });

  it('haftalık raporda boş görüntüleme listeye girmez', async () => {
    const deps = memory({
      teachers: [
        { profileId: 'teacher-1', branchIds: ['br-1'] },
        { profileId: 'other', branchIds: ['br-2'] }
      ],
      weekly: {
        branches: [
          { id: 'br-1', slug: 'lise-fizik', name: 'Fizik', accounts: 2, posts: 1, viral: 0 },
          { id: 'br-2', slug: 'lise-kimya', name: 'Kimya', accounts: null, posts: 0, viral: null }
        ],
        topViewed: [
          { id: 'p1', title: 'Var', views: 40, branchId: 'br-1' },
          { id: 'p2', title: 'Yok', views: null, branchId: 'br-1' }
        ]
      }
    });
    const result = await runTrendJob({ jobId: 'weekly_report', now: NOW, schemaReady: true, deps });
    assert.equal(result.report.invented, false);
    assert.equal(result.report.topViewed.length, 1);
    assert.equal(result.report.branches[1].accounts, null);
    assert.equal(deps.state.notifications.length, 2);
    const mine = deps.state.notifications.find((row) => row.profileId === 'teacher-1');
    assert.deepEqual(mine.payload.report.branches.map((branch) => branch.id), ['br-1']);
    assert.equal(mine.payload.email, false);
    assert.equal(mine.payload.push.sent, false);
    const missing = await runTrendJob({
      jobId: 'weekly_report',
      now: NOW,
      schemaReady: false,
      deps: { writeLog() { throw new Error('yazılmamalı'); } }
    });
    assert.equal(missing.reason, 'schema_not_ready');
    assert.equal(missing.report, undefined);
  });
});

describe('bildirim tercihi', () => {
  it('bilinmeyen tür kaydedilmez, varsayılan uygulama içidir', () => {
    assert.equal(parsePreferencePatch([{ kind: 'email_blast', inApp: true }]).ok, false);
    const prefs = normalizePreferences([]);
    assert.equal(prefs.every((row) => row.inApp === true && row.webPush === false), true);
    const fan = fanOutNotifications({
      events: [{ kind: 'ai_ideas', profileId: 'teacher-1', dedupe: 'analysis:1', title: 'Yeni içerik fikirleri' }],
      teachers: [{ profileId: 'teacher-1', branchIds: [] }],
      preferences: [{ profileId: 'teacher-1', kind: 'ai_ideas', inApp: true, webPush: true }],
      existingKeys: new Set()
    });
    assert.equal(fan.rows.length, 1);
    assert.equal(fan.pushSent, 0);
    assert.equal(fan.emailsSent, 0);
    assert.equal(fan.rows[0].payload.push.sent, false);
  });
});

describe('haftalık şekil', () => {
  it('veri yoksa rapor yoktur', () => {
    assert.equal(shapeWeeklyReport(null), null);
  });
});
