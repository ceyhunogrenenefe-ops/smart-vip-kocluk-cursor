/**
 * Trend Radar işleri.
 * Niyet: yeni içerik 6 saatte bir, metrik günde bir, skor 09:00 Europe/Istanbul, rapor pazartesi.
 * Bu dosya cron kurmaz. vercel.json crons listesine eklenmez.
 * Şema veya platform anahtarı yoksa kayıt yazmadan (şema yoksa) veya skip satırıyla (anahtar yoksa) çıkar.
 * Metrik uydurmaz. Aynı platform + external id ikinci kez eklenmez.
 * Instagram, token ve hazır şema varken bağlı hesabı okur. Diğer hesaplar skip edilir.
 * TikTok ve YouTube anahtarı olsa da fetch kapalı kalır. Cron kurulmaz.
 */
import { computeTrendScore } from './score.js';
import { fetchOfficialSnapshot, inspectPlatform, PLATFORMS } from './platforms.js';
import { fanOutNotifications, NOTIFICATION_TITLES, webPushPlan } from './notify.js';

export const CRON_ARMED = false;

export const JOB_INTENT = {
  new_content: { everyHours: 6, timeZone: 'Europe/Istanbul', armed: false },
  metric_refresh: { every: 'daily', timeZone: 'Europe/Istanbul', armed: false },
  trend_recompute: { at: '09:00', timeZone: 'Europe/Istanbul', armed: false },
  weekly_report: { weekday: 'Monday', timeZone: 'Europe/Istanbul', armed: false }
};

const WEEKDAY_INDEX = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

export function istanbulStamp(now = Date.now()) {
  const date = new Date(now);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    weekday: 'short',
    hourCycle: 'h23'
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || '';
  const dateKey = `${get('year')}-${get('month')}-${get('day')}`;
  const hour = Number(get('hour'));
  const weekday = get('weekday');
  const [year, month, day] = dateKey.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day));
  start.setUTCDate(start.getUTCDate() - (WEEKDAY_INDEX[weekday] ?? 0));
  const weekStart = start.toISOString().slice(0, 10);
  return { dateKey, hour: Number.isFinite(hour) ? hour : 0, weekday, weekStart };
}

export function jobIdempotencyKey(jobId, now = Date.now(), platform = null) {
  const stamp = istanbulStamp(now);
  const scope = platform || 'all';
  if (jobId === 'new_content') {
    const bucket = Math.floor(stamp.hour / 6) * 6;
    return `new_content:${scope}:${stamp.dateKey}:h${String(bucket).padStart(2, '0')}`;
  }
  if (jobId === 'metric_refresh') return `metric_refresh:${scope}:${stamp.dateKey}`;
  if (jobId === 'trend_recompute') return `trend_recompute:${scope}:${stamp.dateKey}`;
  if (jobId === 'weekly_report') return `weekly_report:${scope}:${stamp.weekStart}`;
  return null;
}

export function windowStartIso(jobId, now = Date.now(), platform = null) {
  const key = jobIdempotencyKey(jobId, now, platform);
  const stamp = istanbulStamp(now);
  if (jobId === 'new_content') {
    const bucket = Math.floor(stamp.hour / 6) * 6;
    return istanbulBucketIso(stamp.dateKey, bucket);
  }
  if (jobId === 'weekly_report') return `${stamp.weekStart}T00:00:00+03:00`;
  if (key) return `${stamp.dateKey}T00:00:00+03:00`;
  return null;
}

function istanbulBucketIso(dateKey, hour) {
  return `${dateKey}T${String(hour).padStart(2, '0')}:00:00+03:00`;
}

function finiteOrNull(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value);
  return null;
}

/** Ölçülmüş bir sayı yoksa satır yoktur. 0 ölçülmüş sayıdır; null sıfır yapılmaz. */
export function metricRowOrNull(metrics) {
  if (!metrics || typeof metrics !== 'object') return null;
  const views = finiteOrNull(metrics.views);
  const likes = finiteOrNull(metrics.likes);
  const comments = finiteOrNull(metrics.comments);
  const shares = finiteOrNull(metrics.shares);
  if ([views, likes, comments, shares].every((value) => value == null)) return null;
  if ([views, likes, comments, shares].some((value) => value != null && value < 0)) return null;
  return { views, likes, comments, shares, source: 'official_api' };
}

export function acceptOfficialPost(post) {
  if (!post || typeof post !== 'object') return null;
  const externalId = String(post.externalId || '').trim();
  const url = String(post.url || '').trim();
  const accountId = String(post.accountId || '').trim();
  if (!externalId || !url || !accountId) return null;
  return {
    platform: post.platform,
    externalId,
    url,
    accountId,
    title: post.title ? String(post.title) : null,
    publishedAt: post.publishedAt || null,
    contentType: post.contentType || 'video',
    metrics: metricRowOrNull(post.metrics)
  };
}

export function dedupeIncomingPosts(posts) {
  const seen = new Set();
  const unique = [];
  let duplicates = 0;
  for (const raw of posts || []) {
    const post = acceptOfficialPost(raw);
    if (!post) continue;
    const key = `${post.platform || ''}::${post.externalId}`;
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    unique.push(post);
  }
  return { unique, duplicates };
}

export function shapeWeeklyReport(input) {
  if (!input || typeof input !== 'object') return null;
  const branches = Array.isArray(input.branches)
    ? input.branches.map((branch) => ({
        id: branch.id,
        slug: branch.slug,
        name: branch.name,
        accounts: finiteOrNull(branch.accounts),
        posts: finiteOrNull(branch.posts),
        viral: finiteOrNull(branch.viral)
      }))
    : null;
  const topViewed = input.topViewed == null
    ? null
    : input.topViewed
        .filter((item) => finiteOrNull(item?.views) != null)
        .map((item) => ({
          id: item.id,
          title: item.title || null,
          views: finiteOrNull(item.views),
          platform: item.platform || null,
          branchId: item.branchId || null
        }));
  return {
    weekStart: input.weekStart || null,
    branches,
    topViewed,
    invented: false
  };
}

function scoreInputUsable(input) {
  return ['views', 'likes', 'comments', 'shares', 'followers', 'publishedAt'].some((key) => {
    const value = input?.[key];
    return value != null && value !== '';
  });
}

function risingVelocity(input) {
  const views = finiteOrNull(input.views);
  const previous = finiteOrNull(input.viewsPrev);
  const hours = finiteOrNull(input.hoursBetween);
  if (views == null || previous == null || hours == null || hours <= 0) return null;
  const velocity = (views - previous) / hours;
  return velocity > 0 ? velocity : null;
}

async function persistLog(deps, entry) {
  try {
    const written = await deps.writeLog(entry);
    return { ...entry, persisted: written?.ok !== false, duplicate: Boolean(written?.duplicate) };
  } catch (error) {
    return { ...entry, persisted: false, error: entry.error || error?.message || 'log_failed' };
  }
}

function skippedResult(reason) {
  return {
    ok: true,
    status: 'skipped',
    reason,
    stored: false,
    armed: false,
    cronArmed: CRON_ARMED,
    rowsWritten: 0,
    logs: [
      {
        jobKind: null,
        status: 'skipped',
        error: reason,
        rowsWritten: 0,
        persisted: false
      }
    ]
  };
}

function snapshotSkipReason(snap) {
  if (!snap) return 'no_snapshot';
  if (snap.status === 'configured_fetch_not_enabled') return 'fetch_not_enabled';
  if (snap.status === 'schema_not_ready') return 'schema_not_ready';
  if (snap.status === 'skipped') return snap.error || 'token_cannot_see_account';
  if (snap.posts == null && snap.metrics == null && snap.account == null) return snap.error || 'no_snapshot';
  return null;
}

async function runPlatformJob({ jobId, now, env, deps, accounts }) {
  const logs = [];
  let rowsWritten = 0;
  let instagramCapability = null;
  const measuredAt = windowStartIso(jobId, now);
  for (const platform of PLATFORMS) {
    const idempotencyKey = jobIdempotencyKey(jobId, now, platform);
    const existing = await deps.findLog(idempotencyKey);
    if (existing && (existing.status === 'ok' || existing.status === 'skipped')) {
      logs.push({
        jobKind: jobId,
        platform,
        status: 'skipped',
        error: 'already_ran',
        idempotencyKey,
        rowsWritten: 0,
        persisted: false
      });
      continue;
    }
    const info = inspectPlatform(platform, env);
    if (info.status !== 'configured') {
      logs.push(
        await persistLog(deps, {
          jobKind: jobId,
          platform,
          platformId: null,
          status: 'skipped',
          error: `missing:${info.missingEnv.join(',')}`,
          idempotencyKey,
          rowsWritten: 0
        })
      );
      continue;
    }
    let snap;
    try {
      snap = deps.snapshot
        ? await deps.snapshot(platform, env)
        : await fetchOfficialSnapshot(platform, env, {
            schemaReady: true,
            accounts: platform === 'instagram' ? accounts : null
          });
    } catch (error) {
      logs.push(
        await persistLog(deps, {
          jobKind: jobId,
          platform,
          status: 'error',
          error: error?.message || 'snapshot_failed',
          idempotencyKey,
          rowsWritten: 0
        })
      );
      continue;
    }
    if (platform === 'instagram' && snap?.capability) instagramCapability = snap.capability;
    const skipReason = snapshotSkipReason(snap);
    if (skipReason) {
      logs.push(
        await persistLog(deps, {
          jobKind: jobId,
          platform,
          status: 'skipped',
          error: skipReason,
          idempotencyKey,
          rowsWritten: 0
        })
      );
      continue;
    }
    try {
      const written = jobId === 'new_content'
        ? await writeNewContent(deps, platform, snap, measuredAt)
        : await writeMetricRefresh(deps, platform, snap, measuredAt);
      rowsWritten += written.count;
      logs.push(
        await persistLog(deps, {
          jobKind: jobId,
          platform,
          status: 'ok',
          error: null,
          idempotencyKey,
          rowsWritten: written.count
        })
      );
      if (platform === 'instagram' && snap.skips?.length) {
        logs.push(
          await persistLog(deps, {
            jobKind: jobId,
            platform,
            status: 'skipped',
            error: 'token_cannot_see_account',
            idempotencyKey: `${idempotencyKey}:unconnected`,
            rowsWritten: 0
          })
        );
      }
    } catch (error) {
      logs.push(
        await persistLog(deps, {
          jobKind: jobId,
          platform,
          status: 'error',
          error: error?.message || 'write_failed',
          idempotencyKey,
          rowsWritten: 0
        })
      );
    }
  }
  const result = finish(jobId, logs, rowsWritten);
  if (instagramCapability) result.instagramCapability = instagramCapability;
  return result;
}

async function writeNewContent(deps, platform, snap, measuredAt) {
  const { unique } = dedupeIncomingPosts(
    (snap.posts || []).map((post) => ({ ...post, platform: post.platform || platform }))
  );
  let count = 0;
  for (const post of unique) {
    const found = await deps.findPost(platform, post.externalId);
    if (found) continue;
    const inserted = await deps.insertPost({ ...post, platform, dataOrigin: 'official_api' });
    if (!inserted?.id || inserted.duplicate) continue;
    count += 1;
    if (post.metrics) {
      await deps.insertMetric({
        postId: inserted.id,
        measuredAt,
        ...post.metrics
      });
    }
  }
  return { count };
}

async function writeMetricRefresh(deps, platform, snap, measuredAt) {
  const incoming = dedupeIncomingPosts(
    (snap.posts || []).map((post) => ({ ...post, platform: post.platform || platform }))
  ).unique;
  let count = 0;
  for (const post of incoming) {
    if (!post.metrics) continue;
    const found = await deps.findPost(platform, post.externalId);
    if (!found?.id) continue;
    const inserted = await deps.insertMetric({
      postId: found.id,
      measuredAt,
      ...post.metrics
    });
    if (!inserted?.duplicate) count += 1;
  }
  return { count };
}

async function runTrendRecompute({ jobId, now, deps }) {
  const idempotencyKey = jobIdempotencyKey(jobId, now);
  const existing = await deps.findLog(idempotencyKey);
  if (existing && (existing.status === 'ok' || existing.status === 'skipped')) {
    return finish(jobId, [
      {
        jobKind: jobId,
        status: 'skipped',
        error: 'already_ran',
        idempotencyKey,
        rowsWritten: 0,
        persisted: false
      }
    ], 0);
  }
  const inputs = await deps.listScoreInputs();
  const events = [];
  let rowsWritten = 0;
  const day = istanbulStamp(now).dateKey;
  for (const input of inputs || []) {
    if (!scoreInputUsable(input)) continue;
    const scored = computeTrendScore({
      views: finiteOrNull(input.views),
      followers: finiteOrNull(input.followers),
      likes: finiteOrNull(input.likes),
      comments: finiteOrNull(input.comments),
      shares: finiteOrNull(input.shares),
      viewsPrev: finiteOrNull(input.viewsPrev),
      hoursBetween: finiteOrNull(input.hoursBetween),
      publishedAt: input.publishedAt ?? null,
      branchFit: input.branchFit ?? null,
      now
    });
    const prior = await deps.findScore?.(input.postId, day);
    if (!prior) {
      await deps.insertScore({
        postId: input.postId,
        computedAt: windowStartIso(jobId, now),
        score: scored.score,
        reliability: scored.reliability,
        isViral: scored.isViral === true,
        viewsAtScore: finiteOrNull(input.views),
        components: scored.components
      });
      rowsWritten += 1;
    }
    if (scored.isViral === true) {
      events.push({
        kind: 'new_viral',
        dedupe: `viral:${input.postId}`,
        title: NOTIFICATION_TITLES.new_viral,
        body: input.title || 'Skoru eşiği geçen bir video var.',
        branchIds: input.branchIds || [],
        payload: { postId: input.postId, score: scored.score }
      });
    }
    const velocity = risingVelocity(input);
    if (velocity != null) {
      events.push({
        kind: 'rising_in_branch',
        dedupe: `rising:${input.postId}:${day}`,
        title: NOTIFICATION_TITLES.rising_in_branch,
        body: input.title || 'Branşta ölçülen görüntüleme artıyor.',
        branchIds: input.branchIds || [],
        payload: { postId: input.postId, velocity }
      });
    }
  }
  const accounts = (await deps.listNewAccounts?.()) || [];
  for (const account of accounts) {
    if (!account?.id) continue;
    events.push({
      kind: 'new_account',
      dedupe: `account:${account.id}`,
      title: NOTIFICATION_TITLES.new_account,
      body: account.name || 'Branşına yeni bir hesap eklendi.',
      branchIds: account.branchIds || [],
      payload: { accountId: account.id }
    });
  }
  const delivered = await deliver(deps, events);
  const log = await persistLog(deps, {
    jobKind: jobId,
    status: 'ok',
    error: null,
    idempotencyKey,
    rowsWritten
  });
  return {
    ...finish(jobId, [log], rowsWritten),
    notifications: delivered.rows.length,
    pushSent: delivered.pushSent,
    emailsSent: delivered.emailsSent
  };
}

async function runWeekly({ jobId, now, deps }) {
  const idempotencyKey = jobIdempotencyKey(jobId, now);
  const existing = await deps.findLog(idempotencyKey);
  if (existing && (existing.status === 'ok' || existing.status === 'skipped')) {
    return finish(jobId, [
      {
        jobKind: jobId,
        status: 'skipped',
        error: 'already_ran',
        idempotencyKey,
        rowsWritten: 0,
        persisted: false
      }
    ], 0);
  }
  const raw = await deps.weeklyData();
  const report = shapeWeeklyReport(raw ? { ...raw, weekStart: istanbulStamp(now).weekStart } : null);
  if (!report) {
    const log = await persistLog(deps, {
      jobKind: jobId,
      status: 'error',
      error: 'report_unavailable',
      idempotencyKey,
      rowsWritten: 0
    });
    return finish(jobId, [log], 0);
  }
  const events = [
    {
      kind: 'weekly_report',
      dedupe: `week:${report.weekStart}`,
      title: NOTIFICATION_TITLES.weekly_report,
      body: 'Haftalık branş verisi hazır.',
      branchIds: (report.branches || []).map((branch) => branch.id).filter(Boolean),
      payload: { report }
    }
  ];
  const delivered = await deliver(deps, events);
  const log = await persistLog(deps, {
    jobKind: jobId,
    status: 'ok',
    error: null,
    idempotencyKey,
    rowsWritten: delivered.rows.length
  });
  return {
    ...finish(jobId, [log], delivered.rows.length),
    report,
    notifications: delivered.rows.length,
    pushSent: 0,
    emailsSent: 0
  };
}

async function deliver(deps, events) {
  const teachers = (await deps.teachers?.()) || [];
  const preferences = (await deps.preferences?.()) || [];
  const existingKeys = (await deps.existingNotificationKeys?.()) || new Set();
  const fan = fanOutNotifications({ events, teachers, preferences, existingKeys });
  if (fan.rows.length) await deps.insertNotifications(fan.rows);
  return { ...fan, pushSent: 0, emailsSent: 0 };
}

function finish(jobId, logs, rowsWritten) {
  const statuses = logs.map((log) => log.status);
  const status = statuses.includes('error') ? 'error' : statuses.every((item) => item === 'skipped') ? 'skipped' : 'ok';
  return {
    ok: status !== 'error',
    status,
    jobId,
    stored: logs.some((log) => log.persisted),
    armed: false,
    cronArmed: CRON_ARMED,
    rowsWritten,
    logs: logs.map((log) => ({ ...log, jobKind: log.jobKind || jobId })),
    push: webPushPlan({ webPush: false })
  };
}

export async function runTrendJob({
  jobId,
  now = Date.now(),
  env = process.env,
  schemaReady = false,
  deps = null,
  accounts = null
}) {
  if (!JOB_INTENT[jobId]) {
    return { ok: false, status: 'error', reason: 'unknown_job', armed: false, cronArmed: CRON_ARMED, rowsWritten: 0, logs: [] };
  }
  if (!schemaReady) {
    const result = skippedResult('schema_not_ready');
    result.jobId = jobId;
    result.logs[0].jobKind = jobId;
    return result;
  }
  if (!deps) {
    const result = skippedResult('schema_not_ready');
    result.jobId = jobId;
    result.logs[0].jobKind = jobId;
    return result;
  }
  try {
    if (jobId === 'new_content' || jobId === 'metric_refresh') {
      return await runPlatformJob({ jobId, now, env, deps, accounts });
    }
    if (jobId === 'trend_recompute') return await runTrendRecompute({ jobId, now, deps });
    return await runWeekly({ jobId, now, deps });
  } catch (error) {
    const idempotencyKey = jobIdempotencyKey(jobId, now);
    const log = await persistLog(deps, {
      jobKind: jobId,
      status: 'error',
      error: error?.message || 'job_failed',
      idempotencyKey,
      rowsWritten: 0
    });
    return finish(jobId, [log], 0);
  }
}
