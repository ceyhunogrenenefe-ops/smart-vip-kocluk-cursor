/**
 * Trend Radar işlerinin veritabanı yüzü.
 * Şema yoksa çağrılmaz. Metrik uydurmaz. Push veya e-posta göndermez.
 */
import { supabaseAdmin } from '../supabase-admin.js';
import { latestTwoMetrics } from './dashboard.js';
import { aiIdeaEvent, fanOutNotifications, normalizePreferences } from './notify.js';

const NOT_READY = /PGRST106|PGRST205|42P01|schema cache|does not exist|Invalid schema|not exposed|Could not find/i;

function db() {
  return supabaseAdmin.schema('trend_radar');
}

export async function trendRadarSchemaReady() {
  try {
    const { error } = await db().from('system_settings').select('key', { head: true, count: 'exact' });
    if (!error) return { ready: true, state: 'ok' };
    const blob = `${error.code || ''} ${error.message || ''}`;
    if (NOT_READY.test(blob)) return { ready: false, state: 'not_ready' };
    return { ready: false, state: 'unavailable' };
  } catch {
    return { ready: false, state: 'unavailable' };
  }
}

async function platformIds() {
  const { data, error } = await db().from('social_platforms').select('id, code');
  if (error) throw new Error(error.message);
  return new Map((data || []).map((row) => [row.code, row.id]));
}

function finiteOrNull(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value);
  return null;
}

export function createJobDeps() {
  return {
    async findLog(idempotencyKey) {
      const { data, error } = await db()
        .from('data_collection_logs')
        .select('status, idempotency_key')
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? { status: data.status, idempotencyKey: data.idempotency_key } : null;
    },
    async writeLog(entry) {
      const platforms = entry.platform ? await platformIds() : null;
      const { error } = await db().from('data_collection_logs').insert({
        platform_id: platforms?.get(entry.platform) || null,
        job_kind: entry.jobKind,
        status: entry.status,
        idempotency_key: entry.idempotencyKey,
        rows_written: entry.rowsWritten ?? 0,
        error: entry.error || null,
        finished_at: new Date().toISOString()
      });
      if (error?.code === '23505') return { ok: true, duplicate: true };
      if (error) throw new Error(error.message);
      return { ok: true };
    },
    async findPost(platform, externalId) {
      const platforms = await platformIds();
      const platformId = platforms.get(platform);
      if (!platformId || !externalId) return null;
      const { data, error } = await db()
        .from('social_posts')
        .select('id, external_id')
        .eq('platform_id', platformId)
        .eq('external_id', externalId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? { id: data.id, externalId: data.external_id } : null;
    },
    async insertPost(post) {
      const platforms = await platformIds();
      const platformId = platforms.get(post.platform);
      if (!platformId) throw new Error('platform_unknown');
      const { data, error } = await db()
        .from('social_posts')
        .insert({
          platform_id: platformId,
          account_id: post.accountId,
          external_id: post.externalId,
          url: post.url,
          title: post.title,
          published_at: post.publishedAt,
          content_type: post.contentType || 'video',
          is_short: post.contentType === 'short' || post.contentType === 'reel',
          data_origin: 'official_api'
        })
        .select('id')
        .single();
      if (error?.code === '23505') return { id: null, duplicate: true };
      if (error) throw new Error(error.message);
      return { id: data.id, duplicate: false };
    },
    async insertMetric(row) {
      const { error } = await db().from('post_metrics').insert({
        post_id: row.postId,
        measured_at: row.measuredAt,
        views: row.views,
        likes: row.likes,
        comments: row.comments,
        shares: row.shares,
        source: 'official_api'
      });
      if (error?.code === '23505') return { duplicate: true };
      if (error) throw new Error(error.message);
      return { duplicate: false };
    },
    async listScoreInputs() {
      const { data: posts, error } = await db()
        .from('social_posts')
        .select('id, title, published_at, branch_id, account_id')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw new Error(error.message);
      const postIds = (posts || []).map((post) => post.id);
      const accountIds = [...new Set((posts || []).map((post) => post.account_id).filter(Boolean))];
      const metrics = postIds.length
        ? await db()
            .from('post_metrics')
            .select('post_id, measured_at, views, likes, comments, shares')
            .in('post_id', postIds)
            .order('measured_at', { ascending: false })
            .limit(800)
        : { data: [], error: null };
      if (metrics.error) throw new Error(metrics.error.message);
      const accounts = accountIds.length
        ? await db().from('social_accounts').select('id, follower_count').in('id', accountIds)
        : { data: [], error: null };
      if (accounts.error) throw new Error(accounts.error.message);
      const links = accountIds.length
        ? await db().from('social_account_branches').select('account_id, branch_id').in('account_id', accountIds)
        : { data: [], error: null };
      if (links.error) throw new Error(links.error.message);
      const followers = new Map((accounts.data || []).map((row) => [row.id, row.follower_count]));
      return (posts || []).map((post) => {
        const rows = (metrics.data || []).filter((metric) => metric.post_id === post.id);
        const [latest, previous] = latestTwoMetrics(rows);
        const hours = latest?.measured_at && previous?.measured_at
          ? (new Date(latest.measured_at).getTime() - new Date(previous.measured_at).getTime()) / 36e5
          : null;
        const branchIds = [
          ...(post.branch_id ? [post.branch_id] : []),
          ...(links.data || []).filter((link) => link.account_id === post.account_id).map((link) => link.branch_id)
        ];
        return {
          postId: post.id,
          title: post.title,
          branchIds: [...new Set(branchIds)],
          views: latest ? finiteOrNull(latest.views) : null,
          likes: latest ? finiteOrNull(latest.likes) : null,
          comments: latest ? finiteOrNull(latest.comments) : null,
          shares: latest ? finiteOrNull(latest.shares) : null,
          viewsPrev: previous ? finiteOrNull(previous.views) : null,
          hoursBetween: hours && hours > 0 ? hours : null,
          followers: finiteOrNull(followers.get(post.account_id)),
          publishedAt: post.published_at,
          branchFit: branchIds.length ? true : null
        };
      });
    },
    async findScore(postId, day) {
      const { data, error } = await db()
        .from('trend_scores')
        .select('id')
        .eq('post_id', postId)
        .gte('computed_at', `${day}T00:00:00+03:00`)
        .limit(1);
      if (error) throw new Error(error.message);
      return data?.[0] || null;
    },
    async insertScore(row) {
      const { error } = await db().from('trend_scores').insert({
        post_id: row.postId,
        computed_at: row.computedAt,
        score: row.score,
        reliability: row.reliability,
        is_viral: row.isViral === true,
        views_at_score: row.viewsAtScore,
        components: row.components || []
      });
      if (error) throw new Error(error.message);
    },
    async listNewAccounts() {
      const since = new Date(Date.now() - 24 * 36e5).toISOString();
      const { data, error } = await db()
        .from('social_accounts')
        .select('id, name, created_at')
        .gte('created_at', since);
      if (error) throw new Error(error.message);
      const ids = (data || []).map((account) => account.id);
      const links = ids.length
        ? await db().from('social_account_branches').select('account_id, branch_id').in('account_id', ids)
        : { data: [], error: null };
      if (links.error) throw new Error(links.error.message);
      return (data || []).map((account) => ({
        id: account.id,
        name: account.name,
        branchIds: (links.data || []).filter((link) => link.account_id === account.id).map((link) => link.branch_id)
      }));
    },
    async teachers() {
      const { data, error } = await db().from('profile_branches').select('profile_id, branch_id');
      if (error) throw new Error(error.message);
      const grouped = new Map();
      for (const link of data || []) {
        const current = grouped.get(link.profile_id) || [];
        current.push(link.branch_id);
        grouped.set(link.profile_id, current);
      }
      return [...grouped.entries()].map(([profileId, branchIds]) => ({ profileId, branchIds }));
    },
    async preferences() {
      const { data, error } = await db()
        .from('notification_preferences')
        .select('profile_id, kind, in_app, web_push');
      if (error) throw new Error(error.message);
      return (data || []).map((row) => ({
        profileId: row.profile_id,
        kind: row.kind,
        inApp: row.in_app === true,
        webPush: row.web_push === true
      }));
    },
    async existingNotificationKeys() {
      const { data, error } = await db()
        .from('notifications')
        .select('profile_id, kind, payload')
        .order('created_at', { ascending: false })
        .limit(1000);
      if (error) throw new Error(error.message);
      const keys = new Set();
      for (const row of data || []) {
        const dedupe = row.payload?.dedupe;
        if (dedupe) keys.add(`${row.profile_id}:${row.kind}:${dedupe}`);
      }
      return keys;
    },
    async insertNotifications(rows) {
      const { error } = await db().from('notifications').insert(
        rows.map((row) => ({
          profile_id: row.profileId,
          kind: row.kind,
          title: row.title,
          body: row.body,
          payload: row.payload
        }))
      );
      if (error) throw new Error(error.message);
    },
    async weeklyData() {
      const branches = await db().from('branches').select('id, slug, name');
      if (branches.error) return null;
      const accountLinks = await db().from('social_account_branches').select('branch_id, account_id');
      if (accountLinks.error) return null;
      const posts = await db().from('social_posts').select('id, title, branch_id');
      if (posts.error) return null;
      const scores = await db().from('trend_scores').select('post_id, is_viral').eq('is_viral', true);
      if (scores.error) return null;
      const metrics = await db()
        .from('post_metrics')
        .select('post_id, measured_at, views')
        .order('measured_at', { ascending: false })
        .limit(2000);
      if (metrics.error) return null;
      const viralPosts = new Set((scores.data || []).map((row) => row.post_id));
      const latestViews = new Map();
      for (const metric of metrics.data || []) {
        if (!latestViews.has(metric.post_id)) latestViews.set(metric.post_id, finiteOrNull(metric.views));
      }
      const topViewed = (posts.data || [])
        .map((post) => ({
          id: post.id,
          title: post.title,
          branchId: post.branch_id,
          views: latestViews.has(post.id) ? latestViews.get(post.id) : null
        }))
        .filter((item) => item.views != null)
        .sort((a, b) => b.views - a.views)
        .slice(0, 20);
      return {
        branches: (branches.data || []).map((branch) => ({
          id: branch.id,
          slug: branch.slug,
          name: branch.name,
          accounts: (accountLinks.data || []).filter((link) => link.branch_id === branch.id).length,
          posts: (posts.data || []).filter((post) => post.branch_id === branch.id).length,
          viral: (posts.data || []).filter((post) => post.branch_id === branch.id && viralPosts.has(post.id)).length
        })),
        topViewed
      };
    }
  };
}

export async function readNotificationPreferences(profileId) {
  const { data, error } = await db()
    .from('notification_preferences')
    .select('kind, in_app, web_push')
    .eq('profile_id', profileId);
  if (error) return { error };
  return { preferences: normalizePreferences(data || []) };
}

export async function writeNotificationPreferences(profileId, preferences) {
  const rows = preferences.map((row) => ({
    profile_id: profileId,
    kind: row.kind,
    in_app: row.inApp,
    web_push: row.webPush
  }));
  const { error } = await db().from('notification_preferences').upsert(rows, { onConflict: 'profile_id,kind' });
  if (error) return { error };
  return readNotificationPreferences(profileId);
}

export async function readNotifications(profileId) {
  const { data, error } = await db()
    .from('notifications')
    .select('id, kind, title, body, read_at, created_at')
    .eq('profile_id', profileId)
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) return { error };
  return {
    notifications: (data || []).map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      body: row.body,
      readAt: row.read_at,
      createdAt: row.created_at
    }))
  };
}

export async function notifyAiIdeas({ profileId, analysisId, count }) {
  const prefs = await readNotificationPreferences(profileId);
  if (prefs.error) return { notified: false, pushSent: false, emailsSent: 0, reason: 'preference_unavailable' };
  const deps = createJobDeps();
  const fan = fanOutNotifications({
    events: [aiIdeaEvent({ profileId, analysisId, count })],
    teachers: [{ profileId, branchIds: [] }],
    preferences: (prefs.preferences || []).map((row) => ({ profileId, ...row })),
    existingKeys: await deps.existingNotificationKeys()
  });
  if (fan.rows.length) await deps.insertNotifications(fan.rows);
  return { notified: fan.rows.length > 0, pushSent: 0, emailsSent: 0 };
}
