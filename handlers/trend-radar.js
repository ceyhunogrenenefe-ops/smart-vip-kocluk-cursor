/**
 * Trend Radar.
 * GET  /api/trend-radar?op=status|branches|accounts|teachers|dashboard|ai-status|notifications|notification-prefs|admin-summary|weekly-report
 * POST /api/trend-radar?op=manual-account|manual-post|favorite|idea|teacher-branches|analyze|notification-prefs|run-job
 * PATCH /api/trend-radar?op=account
 *
 * Şema yoksa sayı uydurulmaz, kayıt yazılmaz, Instagram çağrılmaz.
 * Instagram Graph okuması yalnız token ve hazır şema varken, bağlı hesap için çalışır.
 * Başka kullanıcı adları okunmaz. TikTok ve YouTube çağrılmaz. İşler cron'a bağlı değil.
 * OpenAI, uygulamanın sunucu anahtarını kullanır (resolveOpenAIKey).
 * Tarayıcı anahtarı okunmaz. Şema yoksa çağrı yapılmaz.
 */
import { requireAuthenticatedActor } from '../api/_lib/auth.js';
import { actorRoleSet } from '../api/_lib/actor-roles.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { trendRadarAccess } from '../api/_lib/trend-radar/access.js';
import { discoveryJobPlan, listPlatformStatus } from '../api/_lib/trend-radar/platforms.js';
import { parseManualAccount } from '../api/_lib/trend-radar/manual.js';
import { parseAccountPatch, profileHostMatches } from '../api/_lib/trend-radar/account-patch.js';
import { canAdmitToFollowerPool, DEFAULT_POOL_CAP, followerGroup } from '../api/_lib/trend-radar/groups.js';
import { computeTrendScore } from '../api/_lib/trend-radar/score.js';
import {
  buildDashboardSections,
  buildPostCard,
  isAdAccount,
  parseContentIdea,
  parseManualPost,
  poolSlotChange
} from '../api/_lib/trend-radar/dashboard.js';
import { CRON_ARMED, JOB_INTENT, runTrendJob } from '../api/_lib/trend-radar/jobs.js';
import { shapeAdminSummary, shapeWeeklyReport, weeklyReportCsv } from '../api/_lib/trend-radar/report.js';
import {
  createJobDeps,
  notifyAiIdeas,
  readNotificationPreferences,
  readNotifications,
  trendRadarSchemaReady,
  writeNotificationPreferences
} from '../api/_lib/trend-radar/job-store.js';
import { normalizePreferences, parsePreferencePatch } from '../api/_lib/trend-radar/notify.js';
import {
  buildContentMessages,
  contentConnection,
  decideContentRequest,
  mapContentResult,
  requestContentCompletion,
  trendRadarOpenAIKey
} from '../api/_lib/trend-radar/content.js';

function parseBody(req) {
  const body = req.body;
  if (body && typeof body === 'object') return body;
  if (typeof body === 'string') {
    try {
      return JSON.parse(body || '{}');
    } catch {
      return {};
    }
  }
  return {};
}

function schemaState(error) {
  const code = String(error?.code || '');
  const msg = String(error?.message || '');
  if (
    code === '42P01' ||
    code === 'PGRST106' ||
    code === 'PGRST205' ||
    /schema cache|does not exist|Invalid schema|not exposed|Could not find/i.test(msg)
  ) {
    return 'not_ready';
  }
  return 'unavailable';
}

function db() {
  return supabaseAdmin.schema('trend_radar');
}

async function instagramPoolForFetch() {
  const platform = await db().from('social_platforms').select('id').eq('code', 'instagram').maybeSingle();
  if (platform.error) return { ok: schemaState(platform.error) !== 'not_ready', accounts: [] };
  if (!platform.data?.id) return { ok: true, accounts: [] };
  const listed = await db()
    .from('social_accounts')
    .select('id, username, profile_url')
    .eq('platform_id', platform.data.id)
    .limit(300);
  if (listed.error) return { ok: schemaState(listed.error) !== 'not_ready', accounts: [] };
  return {
    ok: true,
    accounts: (listed.data || []).map((row) => ({
      id: row.id,
      username: row.username || null,
      profileUrl: row.profile_url || null
    }))
  };
}

function notReady(res, message) {
  return res.status(503).json({
    error: 'schema_not_ready',
    message: message || 'Trend Radar tabloları henüz bağlı değil. Kayıt yazılmadı.'
  });
}

async function readPoolState() {
  const empty = { schemaApplied: false, schemaState: 'not_ready', counts: null, poolCap: null };
  try {
    const { count, error } = await db()
      .from('social_accounts')
      .select('id', { count: 'exact', head: true });
    if (error) return { ...empty, schemaState: schemaState(error) };
    const settings = await db()
      .from('system_settings')
      .select('value')
      .eq('key', 'account_pool_cap_per_group')
      .maybeSingle();
    const capRaw = settings.data?.value?.cap;
    const poolCap = Number.isInteger(capRaw) && capRaw > 0 ? capRaw : DEFAULT_POOL_CAP;
    return {
      schemaApplied: true,
      schemaState: 'ok',
      counts: { accounts: count ?? 0 },
      poolCap
    };
  } catch {
    return { ...empty, schemaApplied: null, schemaState: 'unavailable' };
  }
}

async function removeAccount(id) {
  if (!id) return;
  await db().from('social_accounts').delete().eq('id', id);
}

function canManageRow(row, actor, access) {
  if (access.role === 'super_admin') return true;
  if (!access.canManageAccounts) return false;
  if (row?.institution_id == null || row?.institution_id === '') return true;
  return row.institution_id === actor.institution_id;
}

function asCount(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value);
  return null;
}

async function loadCatalog() {
  const [platforms, groups, branches] = await Promise.all([
    db().from('social_platforms').select('id, code, name'),
    db().from('branch_groups').select('id, code, name, sort_order').order('sort_order'),
    db().from('branches').select('id, slug, name, kind, exam_code, group_id, is_active, sort_order').order('sort_order')
  ]);
  const error = platforms.error || groups.error || branches.error;
  if (error) return { error };
  return {
    platforms: platforms.data || [],
    groups: groups.data || [],
    branches: (branches.data || []).filter((row) => row.is_active !== false)
  };
}

function shapeBranches(catalog) {
  const groups = new Map((catalog.groups || []).map((row) => [row.id, row]));
  return (catalog.branches || []).map((row) => {
    const group = groups.get(row.group_id);
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      kind: row.kind,
      examCode: row.exam_code,
      groupCode: group?.code || null,
      groupName: group?.name || null
    };
  });
}

async function linksForAccounts(accountIds) {
  if (!accountIds.length) return [];
  const { data, error } = await db()
    .from('social_account_branches')
    .select('account_id, branch_id')
    .in('account_id', accountIds);
  if (error) return { error };
  return data || [];
}

function shapeAccount(row, catalog, links) {
  const platform = (catalog.platforms || []).find((item) => item.id === row.platform_id);
  const branchRows = shapeBranches(catalog).filter((branch) =>
    (links || []).some((link) => link.account_id === row.id && link.branch_id === branch.id)
  );
  const followers = asCount(row.follower_count);
  return {
    id: row.id,
    name: row.name,
    platform: platform?.code || null,
    profileUrl: row.profile_url,
    username: row.username,
    followers,
    followerGroup: row.follower_group ?? null,
    subcategory: row.subcategory,
    country: row.country,
    language: row.language,
    lastPostAt: row.last_post_at,
    description: row.description,
    isActive: row.is_active === true,
    dataOrigin: row.data_origin,
    highPerforming: row.high_performing ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    branchSlugs: branchRows.map((branch) => branch.slug),
    branches: branchRows,
    isAd: isAdAccount(branchRows)
  };
}

async function countGroup(group) {
  let query = db()
    .from('social_accounts')
    .select('id', { count: 'exact', head: true })
    .eq('is_active', true)
    .neq('data_origin', 'demo');
  query = group ? query.eq('follower_group', group) : query.is('follower_group', null);
  const { count, error } = await query;
  if (error || count == null) return { error: error || { message: 'count missing' } };
  return { count };
}

async function groupCounts(cap) {
  const keys = ['A', 'B', 'C', null];
  const out = {};
  for (const key of keys) {
    const result = await countGroup(key);
    if (result.error) return { error: result.error };
    const name = key || 'ungrouped';
    out[name] = { active: result.count, cap: key ? cap : null };
  }
  return { groups: out };
}

async function removePoolMembership(accountId) {
  const { data: lists, error } = await db().from('account_lists').select('id').eq('kind', 'follower_pool');
  if (error) return { error };
  const ids = (lists || []).map((row) => row.id);
  if (!ids.length) return { ok: true };
  const { error: delError } = await db()
    .from('account_list_members')
    .delete()
    .eq('account_id', accountId)
    .in('list_id', ids);
  if (delError) return { error: delError };
  return { ok: true };
}

async function addPoolMembership(accountId, group) {
  const { data: list, error } = await db()
    .from('account_lists')
    .select('id')
    .eq('code', group)
    .eq('kind', 'follower_pool')
    .is('institution_id', null)
    .maybeSingle();
  if (error || !list?.id) return { error: error || { message: 'list missing' }, missing: !list?.id };
  const { error: memberError } = await db()
    .from('account_list_members')
    .insert({ list_id: list.id, account_id: accountId });
  if (memberError?.code === '23505') return { ok: true, already: true };
  if (memberError) {
    const capped = memberError.code === 'P0001' || /tavan/i.test(String(memberError.message || ''));
    return { error: memberError, capped };
  }
  return { ok: true };
}

async function resolveBranchIds(slugs) {
  if (!slugs.length) return { ids: [] };
  const { data, error } = await db().from('branches').select('id, slug').in('slug', slugs);
  if (error) return { error };
  const found = new Set((data || []).map((row) => row.slug));
  const missing = slugs.filter((slug) => !found.has(slug));
  if (missing.length) return { missing };
  return { ids: (data || []).map((row) => row.id) };
}

async function replaceAccountBranches(accountId, slugs) {
  const resolved = await resolveBranchIds(slugs);
  if (resolved.error || resolved.missing) return resolved;
  const previous = await db().from('social_account_branches').select('branch_id').eq('account_id', accountId);
  if (previous.error) return { error: previous.error };
  const { error: delError } = await db().from('social_account_branches').delete().eq('account_id', accountId);
  if (delError) return { error: delError };
  if (!resolved.ids.length) return { ok: true };
  const { error: insError } = await db()
    .from('social_account_branches')
    .insert(resolved.ids.map((branchId) => ({ account_id: accountId, branch_id: branchId })));
  if (insError) {
    const oldIds = (previous.data || []).map((row) => row.branch_id);
    if (oldIds.length) {
      await db()
        .from('social_account_branches')
        .insert(oldIds.map((branchId) => ({ account_id: accountId, branch_id: branchId })));
    }
    return { error: insError, restored: true };
  }
  return { ok: true };
}

async function ensureProfile(actor, access, { create }) {
  const userId = String(actor?.sub || '').trim();
  if (!userId) return { error: { message: 'missing user' } };
  const { data, error } = await db().from('profiles').select('id, user_id').eq('user_id', userId).maybeSingle();
  if (error) return { error };
  if (data) return { profile: data };
  if (!create) return { profile: null };
  const { data: created, error: insertError } = await db()
    .from('profiles')
    .insert({
      user_id: userId,
      display_name: null,
      institution_id: actor.institution_id || null
    })
    .select('id, user_id')
    .single();
  if (insertError) {
    const again = await db().from('profiles').select('id, user_id').eq('user_id', userId).maybeSingle();
    if (again.data) return { profile: again.data };
    return { error: insertError };
  }
  if (access?.role) {
    const role = await db().from('roles').select('id').eq('code', access.role).maybeSingle();
    if (role.data?.id) {
      await db().from('user_roles').insert({ profile_id: created.id, role_id: role.data.id });
    }
  }
  return { profile: created };
}

async function loadDashboardRows(branchIds) {
  if (!branchIds.length) return { accounts: [], posts: [], metrics: [] };
  const linkRes = await db().from('social_account_branches').select('account_id, branch_id').in('branch_id', branchIds);
  if (linkRes.error) return { error: linkRes.error };
  const accountIds = [...new Set((linkRes.data || []).map((row) => row.account_id))];
  if (!accountIds.length) return { accounts: [], posts: [], metrics: [], links: [] };
  const accounts = await db().from('social_accounts').select('*').in('id', accountIds).eq('is_active', true);
  if (accounts.error) return { error: accounts.error };
  const visibleIds = (accounts.data || []).map((row) => row.id);
  if (!visibleIds.length) return { accounts: [], posts: [], metrics: [], links: linkRes.data || [] };
  const posts = await db()
    .from('social_posts')
    .select('*')
    .in('account_id', visibleIds)
    .order('published_at', { ascending: false })
    .limit(200);
  if (posts.error) return { error: posts.error };
  const postIds = (posts.data || []).map((row) => row.id);
  let metrics = { data: [], error: null };
  if (postIds.length) {
    metrics = await db()
      .from('post_metrics')
      .select('post_id, measured_at, views, likes, comments, shares')
      .in('post_id', postIds)
      .order('measured_at', { ascending: false })
      .limit(800);
    if (metrics.error) return { error: metrics.error };
  }
  return {
    accounts: accounts.data || [],
    posts: posts.data || [],
    metrics: metrics.data || [],
    links: linkRes.data || []
  };
}

async function loadAdminBundle(actor, access) {
  const catalog = await loadCatalog();
  if (catalog.error) return { error: catalog.error };
  const accountsRes = await db().from('social_accounts').select('*').order('created_at', { ascending: false }).limit(300);
  if (accountsRes.error) return { error: accountsRes.error };
  const accountRows = (accountsRes.data || []).filter((row) => canManageRow(row, actor, access));
  const links = await linksForAccounts(accountRows.map((row) => row.id));
  if (links.error) return { error: links.error };
  const accounts = accountRows.map((row) => shapeAccount(row, catalog, links));
  const accountIds = accountRows.map((row) => row.id);
  let posts = [];
  let metrics = [];
  if (accountIds.length) {
    const postsRes = await db()
      .from('social_posts')
      .select('*')
      .in('account_id', accountIds)
      .order('published_at', { ascending: false })
      .limit(200);
    if (postsRes.error) return { error: postsRes.error };
    posts = postsRes.data || [];
    const postIds = posts.map((post) => post.id);
    if (postIds.length) {
      const metricsRes = await db()
        .from('post_metrics')
        .select('post_id, measured_at, views, likes, comments, shares')
        .in('post_id', postIds)
        .order('measured_at', { ascending: false })
        .limit(800);
      if (metricsRes.error) return { error: metricsRes.error };
      metrics = metricsRes.data || [];
    }
  }
  const profilesRes = await db().from('profiles').select('id, institution_id');
  if (profilesRes.error) return { error: profilesRes.error };
  const visibleProfiles = new Set(
    (profilesRes.data || [])
      .filter((profile) => access.role === 'super_admin' || profile.institution_id == null || profile.institution_id === '' || profile.institution_id === actor.institution_id)
      .map((profile) => profile.id)
  );
  const favoritesRes = await db().from('favorites').select('post_id, profile_id').limit(1000);
  if (favoritesRes.error) return { error: favoritesRes.error };
  const ideasRes = await db().from('content_ideas').select('title, profile_id').order('created_at', { ascending: false }).limit(200);
  if (ideasRes.error) return { error: ideasRes.error };
  const analysesRes = await db().from('content_analyses').select('output, profile_id').order('created_at', { ascending: false }).limit(100);
  if (analysesRes.error) return { error: analysesRes.error };
  const logsRes = await db()
    .from('data_collection_logs')
    .select('job_kind, status, error, finished_at, platform_id')
    .order('finished_at', { ascending: false })
    .limit(50);
  if (logsRes.error) return { error: logsRes.error };
  const platformById = new Map((catalog.platforms || []).map((row) => [row.id, row.code]));
  const postIds = new Set(posts.map((post) => post.id));
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const now = Date.now();
  const cards = posts.map((post) => {
    const account = accountById.get(post.account_id);
    return buildPostCard(
      {
        id: post.id,
        title: post.title,
        description: post.description,
        url: post.url,
        thumbnailUrl: post.thumbnail_url,
        publishedAt: post.published_at,
        contentType: post.content_type,
        dataOrigin: post.data_origin,
        branchFit: account?.branchSlugs?.length ? true : null
      },
      account || { id: post.account_id, name: null, platform: null, followers: null, branchSlugs: [], isAd: false },
      metrics
        .filter((metric) => metric.post_id === post.id)
        .map((metric) => ({
          measuredAt: metric.measured_at,
          views: metric.views,
          likes: metric.likes,
          comments: metric.comments,
          shares: metric.shares
        })),
      { now }
    );
  });
  return {
    accounts,
    cards,
    favorites: (favoritesRes.data || [])
      .filter((row) => visibleProfiles.has(row.profile_id) && postIds.has(row.post_id))
      .map((row) => ({ postId: row.post_id, profileId: row.profile_id })),
    ideas: (ideasRes.data || []).filter((row) => visibleProfiles.has(row.profile_id)),
    analyses: (analysesRes.data || [])
      .filter((row) => visibleProfiles.has(row.profile_id))
      .map((row) => ({
        topic: row.output?.topic || null,
        ideas: Array.isArray(row.output?.ideas) ? row.output.ideas : []
      })),
    logs: (logsRes.data || []).map((row) => ({
      jobKind: row.job_kind,
      status: row.status,
      error: row.error,
      finishedAt: row.finished_at,
      platform: platformById.get(row.platform_id) || null
    }))
  };
}

function emptySections() {
  return {
    followedAccounts: [],
    newAccounts: [],
    views100k: [],
    rising: [],
    mostViewed: [],
    weekly: [],
    favorites: [],
    ideas: []
  };
}

export default async function handler(req, res) {
  let actor;
  try {
    actor = requireAuthenticatedActor(req);
  } catch {
    return res.status(401).json({ error: 'Missing token' });
  }

  const roles = await actorRoleSet(actor);
  const access = trendRadarAccess(roles);
  if (!access.ok) return res.status(403).json({ error: 'forbidden' });

  const op = String(req.query?.op || 'status');

  if (req.method === 'GET' && op === 'status') {
    const pool = await readPoolState();
    const platforms = listPlatformStatus(process.env);
    const instagram = platforms.find((item) => item.platform === 'instagram');
    return res.status(200).json({
      module: 'trend-radar',
      phase: 6,
      cronArmed: CRON_ARMED,
      jobs: JOB_INTENT,
      role: access.role,
      canManageAccounts: access.canManageAccounts,
      schemaApplied: pool.schemaApplied,
      schemaState: pool.schemaState,
      counts: pool.counts,
      poolCapPerGroup: pool.poolCap ?? DEFAULT_POOL_CAP,
      poolCapFromDatabase: pool.schemaState === 'ok' ? pool.poolCap : null,
      platforms,
      instagramFetch: {
        mode: instagram?.fetchMode || 'pending',
        otherAccounts: 'manual',
        calledOnThisRequest: false
      },
      discovery: discoveryJobPlan(),
      viewsAloneAreNotViral: true,
      content: contentConnection(process.env)
    });
  }

  if (req.method === 'GET' && op === 'ai-status') {
    return res.status(200).json(contentConnection(process.env));
  }

  if (req.method === 'GET' && op === 'branches') {
    const pool = await readPoolState();
    if (pool.schemaState !== 'ok') {
      return res.status(200).json({ schemaState: pool.schemaState, branches: null });
    }
    const catalog = await loadCatalog();
    if (catalog.error) {
      return res.status(200).json({ schemaState: schemaState(catalog.error), branches: null });
    }
    return res.status(200).json({ schemaState: 'ok', branches: shapeBranches(catalog) });
  }

  if (req.method === 'GET' && op === 'accounts') {
    if (!access.canManageAccounts) return res.status(403).json({ error: 'forbidden' });
    const pool = await readPoolState();
    if (pool.schemaState !== 'ok') {
      return res.status(200).json({
        schemaState: pool.schemaState,
        accounts: null,
        groups: null,
        cap: null
      });
    }
    const catalog = await loadCatalog();
    if (catalog.error) {
      return res.status(200).json({ schemaState: schemaState(catalog.error), accounts: null, groups: null, cap: null });
    }
    const listed = await db().from('social_accounts').select('*').order('updated_at', { ascending: false }).limit(300);
    if (listed.error) {
      return res.status(200).json({ schemaState: schemaState(listed.error), accounts: null, groups: null, cap: null });
    }
    const rows = (listed.data || []).filter((row) => canManageRow(row, actor, access));
    const links = await linksForAccounts(rows.map((row) => row.id));
    if (links.error) {
      return res.status(200).json({ schemaState: schemaState(links.error), accounts: null, groups: null, cap: null });
    }
    const counts = await groupCounts(pool.poolCap);
    if (counts.error) {
      return res.status(200).json({
        schemaState: 'ok',
        accounts: rows.map((row) => shapeAccount(row, catalog, links)),
        groups: null,
        cap: pool.poolCap,
        groupsError: true
      });
    }
    return res.status(200).json({
      schemaState: 'ok',
      accounts: rows.map((row) => shapeAccount(row, catalog, links)),
      groups: counts.groups,
      cap: pool.poolCap,
      truncated: (listed.data || []).length >= 300
    });
  }

  if (req.method === 'GET' && op === 'teachers') {
    if (!access.canManageAccounts) return res.status(403).json({ error: 'forbidden' });
    let query = supabaseAdmin.from('users').select('id, name, role, institution_id').eq('role', 'teacher').limit(200);
    if (access.role !== 'super_admin' && actor.institution_id) {
      query = query.eq('institution_id', actor.institution_id);
    }
    const { data, error } = await query;
    if (error) return res.status(200).json({ teachers: null });
    return res.status(200).json({
      teachers: (data || []).map((row) => ({
        id: row.id,
        name: row.name || row.id
      }))
    });
  }

  if (req.method === 'GET' && op === 'dashboard') {
    const pool = await readPoolState();
    const branch = String(req.query?.branch || 'all');
    if (pool.schemaState !== 'ok') {
      return res.status(200).json({
        schemaState: pool.schemaState,
        reason: pool.schemaState === 'not_ready' ? 'schema_not_ready' : 'unavailable',
        branches: null,
        sections: null
      });
    }
    const profileRes = await ensureProfile(actor, access, { create: false });
    if (profileRes.error) {
      return res.status(200).json({
        schemaState: schemaState(profileRes.error),
        reason: 'unavailable',
        branches: null,
        sections: null
      });
    }
    if (!profileRes.profile) {
      return res.status(200).json({
        schemaState: 'ok',
        reason: 'no_branches',
        branch,
        branches: [],
        sections: emptySections()
      });
    }
    const assigned = await db()
      .from('profile_branches')
      .select('branch_id')
      .eq('profile_id', profileRes.profile.id);
    if (assigned.error) {
      return res.status(200).json({
        schemaState: schemaState(assigned.error),
        reason: 'unavailable',
        branches: null,
        sections: null
      });
    }
    const catalog = await loadCatalog();
    if (catalog.error) {
      return res.status(200).json({
        schemaState: schemaState(catalog.error),
        reason: 'unavailable',
        branches: null,
        sections: null
      });
    }
    const assignedIds = new Set((assigned.data || []).map((row) => row.branch_id));
    const myBranches = shapeBranches(catalog).filter((item) => assignedIds.has(item.id));
    if (!myBranches.length) {
      return res.status(200).json({
        schemaState: 'ok',
        reason: 'no_branches',
        branch,
        branches: [],
        sections: emptySections()
      });
    }
    const requested = branch !== 'all' && myBranches.some((item) => item.slug === branch) ? branch : 'all';
    const selected = requested === 'all' ? myBranches : myBranches.filter((item) => item.slug === requested);
    const rows = await loadDashboardRows(selected.map((item) => item.id));
    if (rows.error) {
      return res.status(200).json({
        schemaState: schemaState(rows.error),
        reason: 'unavailable',
        branches: myBranches,
        sections: null
      });
    }
    const allLinks = await linksForAccounts((rows.accounts || []).map((row) => row.id));
    if (allLinks.error) {
      return res.status(200).json({
        schemaState: schemaState(allLinks.error),
        reason: 'unavailable',
        branches: myBranches,
        sections: null
      });
    }
    const accounts = (rows.accounts || []).map((row) => shapeAccount(row, catalog, allLinks));
    const accountById = new Map(accounts.map((item) => [item.id, item]));
    const favoriteRes = await db().from('favorites').select('post_id').eq('profile_id', profileRes.profile.id);
    if (favoriteRes.error) {
      return res.status(200).json({
        schemaState: schemaState(favoriteRes.error),
        reason: 'unavailable',
        branches: myBranches,
        sections: null
      });
    }
    const favoriteIds = new Set((favoriteRes.data || []).map((row) => row.post_id));
    const now = Date.now();
    const cards = (rows.posts || []).map((post) => {
      const account = accountById.get(post.account_id);
      return buildPostCard(
        {
          id: post.id,
          title: post.title,
          description: post.description,
          url: post.url,
          thumbnailUrl: post.thumbnail_url,
          publishedAt: post.published_at,
          contentType: post.content_type,
          dataOrigin: post.data_origin,
          branchFit: account?.branchSlugs?.length ? true : null
        },
        account || { id: post.account_id, name: null, platform: null, followers: null, branchSlugs: [], isAd: false },
        (rows.metrics || [])
          .filter((metric) => metric.post_id === post.id)
          .map((metric) => ({
            measuredAt: metric.measured_at,
            views: metric.views,
            likes: metric.likes,
            comments: metric.comments,
            shares: metric.shares
          })),
        { now, favoriteIds }
      );
    });
    const ideaRes = await db()
      .from('content_ideas')
      .select('id, title, body, post_id, branch_id, created_at')
      .eq('profile_id', profileRes.profile.id)
      .order('created_at', { ascending: false })
      .limit(100);
    if (ideaRes.error) {
      return res.status(200).json({
        schemaState: schemaState(ideaRes.error),
        reason: 'unavailable',
        branches: myBranches,
        sections: null
      });
    }
    const ideas = (ideaRes.data || []).map((idea) => ({
      id: idea.id,
      title: idea.title,
      body: idea.body,
      postId: idea.post_id,
      branchSlug: myBranches.find((item) => item.id === idea.branch_id)?.slug || null,
      createdAt: idea.created_at
    }));
    const sections = buildDashboardSections({
      cards,
      accounts,
      ideas,
      now,
      branchSlug: requested
    });
    const analysisRes = await db()
      .from('content_analyses')
      .select('id, post_id, facts, assumptions, output, created_at')
      .eq('profile_id', profileRes.profile.id)
      .order('created_at', { ascending: false })
      .limit(20);
    return res.status(200).json({
      schemaState: 'ok',
      reason: null,
      branch: requested,
      branches: myBranches,
      sections,
      cards,
      analyses: analysisRes.error ? null : (analysisRes.data || []).map(shapeStoredAnalysis)
    });
  }

  if (req.method === 'GET' && (op === 'admin-summary' || op === 'weekly-report')) {
    if (!access.canManageAccounts) return res.status(403).json({ error: 'forbidden' });
    const pool = await readPoolState();
    const connections = listPlatformStatus(process.env);
    if (pool.schemaState !== 'ok') {
      const summary = shapeAdminSummary({ available: false, connections });
      if (req.query?.format === 'csv') {
        return res.status(200).json({ schemaState: pool.schemaState, csv: null, message: 'Rapor yok. Dosya üretilmedi.' });
      }
      return res.status(200).json({ schemaState: pool.schemaState, summary, report: null });
    }
    const bundle = await loadAdminBundle(actor, access);
    if (bundle.error) {
      return res.status(200).json({
        schemaState: schemaState(bundle.error),
        summary: shapeAdminSummary({ available: false, connections }),
        report: null
      });
    }
    const summary = shapeAdminSummary({ available: true, ...bundle, connections });
    const report = shapeWeeklyReport({ available: true, ...bundle, now: Date.now() });
    if (op === 'weekly-report' && req.query?.format === 'csv') {
      const csv = weeklyReportCsv(report);
      if (!csv) return res.status(200).json({ schemaState: 'ok', csv: null, message: 'Rapor yok. Dosya üretilmedi.' });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="trend-radar-haftalik.csv"');
      return res.status(200).send(`\uFEFF${csv}`);
    }
    if (op === 'weekly-report') return res.status(200).json({ schemaState: 'ok', report });
    return res.status(200).json({ schemaState: 'ok', summary, report });
  }

  if (req.method === 'POST' && op === 'manual-account') {
    if (!access.canManageAccounts) return res.status(403).json({ error: 'forbidden' });
    const parsed = parseManualAccount(parseBody(req));
    if (!parsed.ok) return res.status(400).json({ error: 'invalid', fields: parsed.errors });

    const pool = await readPoolState();
    if (pool.schemaState !== 'ok') return notReady(res);

    const { data: platform, error: platformError } = await db()
      .from('social_platforms')
      .select('id')
      .eq('code', parsed.value.platform)
      .maybeSingle();
    if (platformError || !platform?.id) return notReady(res, 'Platform listesi okunamadı. Kayıt yazılmadı.');

    const branchLookup = await resolveBranchIds(parsed.value.branches);
    if (branchLookup.error) return notReady(res, 'Branş listesi okunamadı. Kayıt yazılmadı.');
    if (branchLookup.missing) return res.status(400).json({ error: 'unknown_branch', slugs: branchLookup.missing });

    if (parsed.value.followerGroup) {
      const counted = await countGroup(parsed.value.followerGroup);
      if (counted.error || counted.count == null) {
        return res.status(503).json({
          error: 'count_unknown',
          message: 'Havuz sayısı okunamadı. Kayıt yazılmadı.'
        });
      }
      const decision = canAdmitToFollowerPool({
        activeCount: counted.count,
        cap: pool.poolCap,
        followerGroup: parsed.value.followerGroup,
        listCode: parsed.value.followerGroup
      });
      if (!decision.ok) {
        return res.status(409).json({
          error: decision.reason,
          message: 'Bu takipçi grubu başlangıç tavanında. Kayıt yazılmadı.',
          cap: decision.cap
        });
      }
    }

    const institutionId = actor.institution_id || null;
    const { data: created, error: insertError } = await db()
      .from('social_accounts')
      .insert({
        institution_id: institutionId,
        platform_id: platform.id,
        name: parsed.value.name,
        profile_url: parsed.value.profileUrl,
        username: parsed.value.username,
        follower_count: parsed.value.followers,
        subcategory: parsed.value.subcategory,
        country: parsed.value.country,
        language: parsed.value.language,
        last_post_at: parsed.value.lastPostAt,
        description: parsed.value.description,
        is_active: parsed.value.isActive,
        data_origin: 'manual',
        high_performing: parsed.value.highPerforming,
        created_by: actor.sub || null
      })
      .select('id, follower_group, data_origin')
      .single();

    if (insertError) {
      const duplicate = insertError.code === '23505';
      return res.status(duplicate ? 409 : 503).json({
        error: duplicate ? 'duplicate' : 'not_written',
        message: duplicate
          ? 'Bu profil zaten kayıtlı. İkinci satır yazılmadı.'
          : 'Hesap yazılamadı. Veri değiştirilmedi.'
      });
    }

    if (parsed.value.followerGroup && parsed.value.isActive) {
      const member = await addPoolMembership(created.id, parsed.value.followerGroup);
      if (!member.ok) {
        await removeAccount(created.id);
        return res.status(member.capped ? 409 : 503).json({
          error: member.capped ? 'cap_reached' : 'list_missing',
          message: member.capped ? 'Grup tavanı doldu. Hesap geri alındı.' : 'Grup listesi yok. Hesap geri alındı.'
        });
      }
    }

    if (branchLookup.ids.length) {
      const { error: linkError } = await db()
        .from('social_account_branches')
        .insert(branchLookup.ids.map((branchId) => ({ account_id: created.id, branch_id: branchId })));
      if (linkError) {
        await removeAccount(created.id);
        return res.status(400).json({
          error: 'branch_link_failed',
          message: 'Branş bağlanamadı. Hesap geri alındı.'
        });
      }
    }

    return res.status(201).json({
      id: created.id,
      followerGroup: created.follower_group,
      dataOrigin: created.data_origin
    });
  }

  if (req.method === 'PATCH' && op === 'account') {
    if (!access.canManageAccounts) return res.status(403).json({ error: 'forbidden' });
    const parsed = parseAccountPatch(parseBody(req));
    if (!parsed.ok) return res.status(400).json({ error: 'invalid', fields: parsed.errors });
    const pool = await readPoolState();
    if (pool.schemaState !== 'ok') return notReady(res);

    const { data: row, error: rowError } = await db().from('social_accounts').select('*').eq('id', parsed.value.id).maybeSingle();
    if (rowError) return notReady(res, 'Hesap okunamadı. Değişiklik yazılmadı.');
    if (!row) return res.status(404).json({ error: 'not_found', message: 'Hesap yok.' });
    if (!canManageRow(row, actor, access)) return res.status(403).json({ error: 'forbidden' });
    if (row.data_origin === 'demo') {
      return res.status(400).json({ error: 'demo', message: 'Demo hesap havuza alınmaz.' });
    }

    const catalog = await loadCatalog();
    if (catalog.error) return notReady(res, 'Platform listesi okunamadı. Değişiklik yazılmadı.');
    const currentPlatform = (catalog.platforms || []).find((item) => item.id === row.platform_id)?.code;
    const nextPlatform = parsed.value.platform || currentPlatform;
    const nextUrl = parsed.value.profileUrl || row.profile_url;
    if ((parsed.value.platform || parsed.value.profileUrl) && !profileHostMatches(nextPlatform, nextUrl)) {
      return res.status(400).json({ error: 'invalid', fields: ['profileUrl_host'] });
    }
    let nextPlatformId = null;
    if (parsed.value.platform && parsed.value.platform !== currentPlatform) {
      nextPlatformId = (catalog.platforms || []).find((item) => item.code === parsed.value.platform)?.id || null;
      if (!nextPlatformId) return notReady(res, 'Platform listesi okunamadı. Değişiklik yazılmadı.');
    }
    if ('branches' in parsed.value) {
      const branchLookup = await resolveBranchIds(parsed.value.branches);
      if (branchLookup.error) return notReady(res, 'Branş listesi okunamadı. Değişiklik yazılmadı.');
      if (branchLookup.missing) return res.status(400).json({ error: 'unknown_branch', slugs: branchLookup.missing });
    }

    const nextFollowers = 'followers' in parsed.value ? parsed.value.followers : asCount(row.follower_count);
    const nextGroup = followerGroup(nextFollowers);
    const nextActive = 'isActive' in parsed.value ? parsed.value.isActive : row.is_active === true;
    const slot = poolSlotChange({
      fromGroup: row.follower_group,
      fromActive: row.is_active === true,
      toGroup: nextGroup,
      toActive: nextActive
    });
    if (slot.needsSlot) {
      const counted = await countGroup(nextGroup);
      if (counted.error) {
        return res.status(503).json({ error: 'count_unknown', message: 'Havuz sayısı okunamadı. Değişiklik yazılmadı.' });
      }
      const decision = canAdmitToFollowerPool({
        activeCount: counted.count,
        cap: pool.poolCap,
        followerGroup: nextGroup,
        listCode: nextGroup
      });
      if (!decision.ok) {
        return res.status(409).json({
          error: decision.reason,
          message: 'Bu takipçi grubu başlangıç tavanında. Değişiklik yazılmadı.',
          cap: decision.cap
        });
      }
    }

    const groupChanged = nextGroup !== (row.follower_group ?? null);
    if (groupChanged) {
      const removed = await removePoolMembership(row.id);
      if (removed.error) return notReady(res, 'Grup üyeliği güncellenemedi. Hesap değiştirilmedi.');
    }

    const patch = { updated_at: new Date().toISOString() };
    if ('name' in parsed.value) patch.name = parsed.value.name;
    if ('profileUrl' in parsed.value) patch.profile_url = parsed.value.profileUrl;
    if ('username' in parsed.value) patch.username = parsed.value.username;
    if ('followers' in parsed.value) patch.follower_count = parsed.value.followers;
    if ('subcategory' in parsed.value) patch.subcategory = parsed.value.subcategory;
    if ('country' in parsed.value) patch.country = parsed.value.country;
    if ('language' in parsed.value) patch.language = parsed.value.language;
    if ('description' in parsed.value) patch.description = parsed.value.description;
    if ('isActive' in parsed.value) patch.is_active = parsed.value.isActive;
    if ('highPerforming' in parsed.value) patch.high_performing = parsed.value.highPerforming;
    if ('lastPostAt' in parsed.value) patch.last_post_at = parsed.value.lastPostAt;
    if (nextPlatformId) patch.platform_id = nextPlatformId;

    const { error: updateError } = await db().from('social_accounts').update(patch).eq('id', row.id);
    if (updateError) {
      if (groupChanged && row.follower_group && row.is_active) await addPoolMembership(row.id, row.follower_group);
      return res.status(503).json({ error: 'not_written', message: 'Hesap yazılamadı. Eski grup üyeliği korunmaya çalışıldı.' });
    }

    if (nextActive && nextGroup) {
      const member = await addPoolMembership(row.id, nextGroup);
      if (!member.ok && member.capped) {
        return res.status(409).json({
          error: 'cap_reached',
          message: 'Hesap güncellendi ama grup listesine giremedi. Tavan dolu.'
        });
      }
      if (!member.ok && !String(member.error?.code || '').includes('23505')) {
        return res.status(503).json({
          error: 'list_missing',
          message: 'Hesap güncellendi ama grup listesine yazılamadı.'
        });
      }
    } else if (!nextGroup) {
      await removePoolMembership(row.id);
    }

    if ('branches' in parsed.value) {
      const linked = await replaceAccountBranches(row.id, parsed.value.branches);
      if (linked.missing) return res.status(400).json({ error: 'unknown_branch', slugs: linked.missing });
      if (linked.error) {
        return res.status(400).json({
          error: 'branch_link_failed',
          message: 'Hesap güncellendi. Branş bağları eski haline alınmaya çalışıldı.'
        });
      }
    }

    return res.status(200).json({ id: row.id, followerGroup: nextGroup, isActive: nextActive });
  }

  if (req.method === 'POST' && op === 'manual-post') {
    if (!access.canManageAccounts) return res.status(403).json({ error: 'forbidden' });
    const parsed = parseManualPost(parseBody(req));
    if (!parsed.ok) return res.status(400).json({ error: 'invalid', fields: parsed.errors });
    const pool = await readPoolState();
    if (pool.schemaState !== 'ok') return notReady(res);
    const { data: account, error: accountError } = await db()
      .from('social_accounts')
      .select('*')
      .eq('id', parsed.value.accountId)
      .maybeSingle();
    if (accountError) return notReady(res, 'Hesap okunamadı. Video yazılmadı.');
    if (!account) return res.status(404).json({ error: 'not_found' });
    if (!canManageRow(account, actor, access)) return res.status(403).json({ error: 'forbidden' });
    const platform = await db().from('social_platforms').select('code').eq('id', account.platform_id).maybeSingle();
    if (platform.error) return notReady(res, 'Platform okunamadı. Video yazılmadı.');
    if (!profileHostMatches(platform.data?.code, parsed.value.url)) {
      return res.status(400).json({ error: 'invalid', fields: ['url_host'], message: 'Video adresi hesabın platformuyla eşleşmiyor.' });
    }

    const { data: post, error: postError } = await db()
      .from('social_posts')
      .insert({
        platform_id: account.platform_id,
        account_id: account.id,
        title: parsed.value.title,
        description: parsed.value.description,
        url: parsed.value.url,
        published_at: parsed.value.publishedAt,
        content_type: parsed.value.contentType,
        thumbnail_url: parsed.value.thumbnailUrl,
        is_short: parsed.value.contentType === 'short' || parsed.value.contentType === 'reel',
        data_origin: 'manual'
      })
      .select('id')
      .single();
    if (postError) {
      const duplicate = postError.code === '23505';
      return res.status(duplicate ? 409 : 503).json({
        error: duplicate ? 'duplicate' : 'not_written',
        message: duplicate ? 'Bu video adresi zaten kayıtlı.' : 'Video yazılamadı.'
      });
    }

    const measuredAt = new Date().toISOString();
    const { error: metricError } = await db().from('post_metrics').insert({
      post_id: post.id,
      measured_at: measuredAt,
      views: parsed.value.views,
      likes: parsed.value.likes,
      comments: parsed.value.comments,
      shares: parsed.value.shares,
      source: 'manual'
    });
    if (metricError) {
      await db().from('social_posts').delete().eq('id', post.id);
      return res.status(503).json({ error: 'not_written', message: 'Ölçüm yazılamadı. Video geri alındı.' });
    }

    const link = await db().from('social_account_branches').select('branch_id').eq('account_id', account.id).limit(1);
    const score = computeTrendScore({
      views: parsed.value.views,
      followers: asCount(account.follower_count),
      likes: parsed.value.likes,
      comments: parsed.value.comments,
      shares: parsed.value.shares,
      publishedAt: parsed.value.publishedAt,
      branchFit: link.data?.length ? true : null,
      now: measuredAt
    });
    await db().from('trend_scores').insert({
      post_id: post.id,
      score: score.score,
      reliability: score.reliability,
      is_viral: score.isViral,
      views_at_score: parsed.value.views,
      components: score.components
    });

    return res.status(201).json({
      id: post.id,
      dataOrigin: 'manual',
      trendScore: score.score,
      isViral: score.isViral
    });
  }

  if (req.method === 'POST' && op === 'favorite') {
    const postId = String(parseBody(req).postId || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(postId)) return res.status(400).json({ error: 'invalid', fields: ['postId'] });
    const pool = await readPoolState();
    if (pool.schemaState !== 'ok') return notReady(res);
    const visible = await assertPostVisible(postId, actor, access);
    if (!visible.ok) return res.status(visible.status).json({ error: visible.error, message: visible.message });
    const profileRes = visible.profile
      ? { profile: visible.profile }
      : await ensureProfile(actor, access, { create: true });
    if (profileRes.error || !profileRes.profile) return notReady(res, 'Profil açılamadı. Favori yazılmadı.');
    const existing = await db()
      .from('favorites')
      .select('post_id')
      .eq('profile_id', profileRes.profile.id)
      .eq('post_id', postId)
      .maybeSingle();
    if (existing.error) return notReady(res, 'Favori okunamadı.');
    if (existing.data) {
      const { error } = await db().from('favorites').delete().eq('profile_id', profileRes.profile.id).eq('post_id', postId);
      if (error) return notReady(res, 'Favori silinemedi.');
      return res.status(200).json({ favorited: false });
    }
    const { error } = await db().from('favorites').insert({ profile_id: profileRes.profile.id, post_id: postId });
    if (error) return notReady(res, 'Favori yazılamadı.');
    return res.status(200).json({ favorited: true });
  }

  if (req.method === 'POST' && op === 'idea') {
    const parsed = parseContentIdea(parseBody(req));
    if (!parsed.ok) return res.status(400).json({ error: 'invalid', fields: parsed.errors });
    const pool = await readPoolState();
    if (pool.schemaState !== 'ok') return notReady(res);
    const profileRes = await ensureProfile(actor, access, { create: true });
    if (profileRes.error || !profileRes.profile) return notReady(res, 'Profil açılamadı. Fikir yazılmadı.');
    let branchId = null;
    if (parsed.value.branchSlug) {
      const assigned = await db().from('profile_branches').select('branch_id').eq('profile_id', profileRes.profile.id);
      const catalog = await loadCatalog();
      const match = shapeBranches(catalog.error ? { branches: [], groups: [] } : catalog).find(
        (item) => item.slug === parsed.value.branchSlug
      );
      const allowed = (assigned.data || []).some((row) => row.branch_id === match?.id);
      if (!match || (!access.canManageAccounts && !allowed)) {
        return res.status(400).json({ error: 'unknown_branch' });
      }
      branchId = match.id;
    }
    if (parsed.value.postId) {
      const visible = await assertPostVisible(parsed.value.postId, actor, access);
      if (!visible.ok) return res.status(visible.status).json({ error: visible.error });
    }
    const { data, error } = await db()
      .from('content_ideas')
      .insert({
        profile_id: profileRes.profile.id,
        post_id: parsed.value.postId,
        branch_id: branchId,
        title: parsed.value.title,
        body: parsed.value.body,
        kind: 'idea'
      })
      .select('id')
      .single();
    if (error) return notReady(res, 'Fikir yazılamadı.');
    return res.status(201).json({ id: data.id });
  }

  if (req.method === 'POST' && op === 'teacher-branches') {
    if (!access.canManageAccounts) return res.status(403).json({ error: 'forbidden' });
    const body = parseBody(req);
    const userId = String(body.userId || '').trim();
    if (!userId || userId.length > 120) return res.status(400).json({ error: 'invalid', fields: ['userId'] });
    const slugs = Array.isArray(body.branchSlugs)
      ? [...new Set(body.branchSlugs.map((slug) => String(slug || '').trim()).filter(Boolean))]
      : null;
    if (!slugs || slugs.some((slug) => !/^[a-z0-9-]{1,80}$/.test(slug))) {
      return res.status(400).json({ error: 'invalid', fields: ['branchSlugs'] });
    }
    const pool = await readPoolState();
    if (pool.schemaState !== 'ok') return notReady(res);
    const userRes = await supabaseAdmin.from('users').select('id, name, institution_id').eq('id', userId).maybeSingle();
    if (userRes.error) return res.status(503).json({ error: 'unavailable', message: 'Öğretmen okunamadı. Branş yazılmadı.' });
    if (!userRes.data) return res.status(404).json({ error: 'not_found', message: 'Kullanıcı yok.' });
    if (
      access.role !== 'super_admin' &&
      actor.institution_id &&
      userRes.data.institution_id &&
      userRes.data.institution_id !== actor.institution_id
    ) {
      return res.status(403).json({ error: 'forbidden' });
    }
    const resolved = await resolveBranchIds(slugs);
    if (resolved.error) return notReady(res, 'Branş listesi okunamadı. Atama yazılmadı.');
    if (resolved.missing) return res.status(400).json({ error: 'unknown_branch', slugs: resolved.missing });

    let profileId;
    const existing = await db().from('profiles').select('id').eq('user_id', userId).maybeSingle();
    if (existing.error) return notReady(res, 'Profil okunamadı. Atama yazılmadı.');
    if (existing.data?.id) profileId = existing.data.id;
    else {
      const created = await db()
        .from('profiles')
        .insert({
          user_id: userId,
          display_name: userRes.data.name || null,
          institution_id: userRes.data.institution_id || null
        })
        .select('id')
        .single();
      if (created.error) return notReady(res, 'Profil açılamadı. Atama yazılmadı.');
      profileId = created.data.id;
      const role = await db().from('roles').select('id').eq('code', 'teacher').maybeSingle();
      if (role.data?.id) await db().from('user_roles').insert({ profile_id: profileId, role_id: role.data.id });
    }

    const previous = await db().from('profile_branches').select('branch_id').eq('profile_id', profileId);
    const { error: delError } = await db().from('profile_branches').delete().eq('profile_id', profileId);
    if (delError) return notReady(res, 'Eski branşlar silinemedi. Atama yazılmadı.');
    if (resolved.ids.length) {
      const { error: insError } = await db()
        .from('profile_branches')
        .insert(resolved.ids.map((branchId) => ({ profile_id: profileId, branch_id: branchId })));
      if (insError) {
        const oldIds = (previous.data || []).map((row) => row.branch_id);
        if (oldIds.length) {
          await db()
            .from('profile_branches')
            .insert(oldIds.map((branchId) => ({ profile_id: profileId, branch_id: branchId })));
        }
        return res.status(503).json({ error: 'not_written', message: 'Branş ataması yazılamadı. Eski bağlar korunmaya çalışıldı.' });
      }
    }
    return res.status(200).json({ profileId, branchSlugs: slugs });
  }

  if (req.method === 'POST' && op === 'analyze') {
    const apiKey = trendRadarOpenAIKey(process.env);
    if (decideContentRequest({ apiKey, schemaState: 'ok' }).action === 'pending') {
      return res.status(200).json({
        status: 'pending',
        label: 'bağlantı bekleniyor',
        stored: false,
        analysis: null,
        ideas: null
      });
    }
    const pool = await readPoolState();
    const decision = decideContentRequest({ apiKey, schemaState: pool.schemaState });
    if (decision.action !== 'generate') {
      return res.status(503).json({
        error: 'schema_not_ready',
        message: 'Trend Radar tabloları henüz bağlı değil. Fikir kaydedilmedi.',
        stored: false,
        analysis: null,
        ideas: null
      });
    }
    const postId = String(parseBody(req).postId || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(postId)) {
      return res.status(400).json({ error: 'invalid', fields: ['postId'], stored: false });
    }
    const visible = await assertPostVisible(postId, actor, access);
    if (!visible.ok) {
      return res.status(visible.status).json({ error: visible.error, message: visible.message, stored: false });
    }
    const postRes = await db().from('social_posts').select('*').eq('id', postId).maybeSingle();
    if (postRes.error || !postRes.data) {
      return res.status(503).json({ error: 'schema_not_ready', message: 'Video okunamadı. Fikir kaydedilmedi.', stored: false });
    }
    const post = postRes.data;
    const accountRes = await db().from('social_accounts').select('*').eq('id', post.account_id).maybeSingle();
    if (accountRes.error || !accountRes.data) {
      return res.status(503).json({ error: 'schema_not_ready', message: 'Hesap okunamadı. Fikir kaydedilmedi.', stored: false });
    }
    const [platformRes, metricRes, linkRes, catalog] = await Promise.all([
      db().from('social_platforms').select('code').eq('id', accountRes.data.platform_id).maybeSingle(),
      db()
        .from('post_metrics')
        .select('views, likes, comments, shares, measured_at')
        .eq('post_id', postId)
        .order('measured_at', { ascending: false })
        .limit(1),
      db().from('social_account_branches').select('branch_id').eq('account_id', accountRes.data.id),
      loadCatalog()
    ]);
    if (platformRes.error || metricRes.error || linkRes.error || catalog.error) {
      return res.status(503).json({ error: 'schema_not_ready', message: 'İçerik okunamadı. Fikir kaydedilmedi.', stored: false });
    }
    const branchRows = shapeBranches(catalog).filter((branch) =>
      (linkRes.data || []).some((link) => link.branch_id === branch.id)
    );
    const latest = metricRes.data?.[0];
    const messages = buildContentMessages({
      title: post.title,
      description: post.description,
      platform: platformRes.data?.code || null,
      branch: branchRows.map((branch) => (branch.kind === 'ad_creative' ? 'Reklam videosu' : branch.name)).join(', ') || null,
      contentType: post.content_type,
      publishedAt: post.published_at,
      views: asCount(latest?.views),
      likes: asCount(latest?.likes),
      comments: asCount(latest?.comments),
      shares: asCount(latest?.shares),
      isAd: isAdAccount(branchRows)
    });
    const completion = await requestContentCompletion({ apiKey, messages });
    if (!completion.ok) {
      return res.status(502).json({ error: 'upstream', message: 'İçerik üretilemedi. Kayıt yazılmadı.', stored: false });
    }
    const mapped = mapContentResult(completion.content, { title: post.title, description: post.description });
    if (!mapped.ok) {
      return res.status(422).json({
        error: mapped.reason,
        message: 'Yanıt kayda uygun değil. Hiçbir şey yazılmadı.',
        stored: false
      });
    }
    const profileRes = visible.profile
      ? { profile: visible.profile }
      : await ensureProfile(actor, access, { create: true });
    if (profileRes.error || !profileRes.profile) {
      return res.status(503).json({ error: 'not_written', message: 'Profil açılamadı. Fikir kaydedilmedi.', stored: false });
    }
    const branchId = post.branch_id || branchRows[0]?.id || null;
    const analysisInsert = await db()
      .from('content_analyses')
      .insert({
        post_id: postId,
        profile_id: profileRes.profile.id,
        model: completion.model,
        facts: mapped.value.facts,
        assumptions: mapped.value.assumptions,
        output: mapped.value
      })
      .select('id')
      .single();
    if (analysisInsert.error || !analysisInsert.data?.id) {
      return res.status(503).json({ error: 'not_written', message: 'Çözümleme kaydedilemedi. Fikir yazılmadı.', stored: false });
    }
    const ideaInsert = await db()
      .from('content_ideas')
      .insert(
        mapped.value.ideas.map((title) => ({
          profile_id: profileRes.profile.id,
          post_id: postId,
          branch_id: branchId,
          title,
          body: null,
          kind: 'idea'
        }))
      )
      .select('id, title');
    if (ideaInsert.error) {
      await db().from('content_analyses').delete().eq('id', analysisInsert.data.id);
      return res.status(503).json({ error: 'not_written', message: 'Fikirler kaydedilemedi. Kayıt geri alındı.', stored: false });
    }
    let notification = { notified: false, pushSent: false, emailsSent: 0 };
    try {
      notification = await notifyAiIdeas({
        profileId: profileRes.profile.id,
        analysisId: analysisInsert.data.id,
        count: (ideaInsert.data || []).length
      });
    } catch {
      notification = { notified: false, pushSent: false, emailsSent: 0, reason: 'notify_failed' };
    }
    return res.status(201).json({
      stored: true,
      status: 'saved',
      analysisId: analysisInsert.data.id,
      ideas: ideaInsert.data || [],
      analysis: mapped.value,
      notification
    });
  }

  if (req.method === 'GET' && (op === 'notifications' || op === 'notification-prefs')) {
    const pool = await readPoolState();
    if (pool.schemaState !== 'ok') {
      return res.status(200).json({
        schemaState: pool.schemaState,
        notifications: null,
        preferences: null,
        pushSent: false,
        cronArmed: CRON_ARMED
      });
    }
    const profileRes = await ensureProfile(actor, access, { create: false });
    if (profileRes.error) {
      return res.status(200).json({
        schemaState: 'unavailable',
        notifications: null,
        preferences: null,
        pushSent: false
      });
    }
    if (!profileRes.profile) {
      return res.status(200).json({
        schemaState: 'ok',
        notifications: [],
        preferences: op === 'notification-prefs' ? normalizePreferences([]) : null,
        pushSent: false
      });
    }
    if (op === 'notifications') {
      const listed = await readNotifications(profileRes.profile.id);
      if (listed.error) return res.status(200).json({ schemaState: 'unavailable', notifications: null, pushSent: false });
      return res.status(200).json({ schemaState: 'ok', notifications: listed.notifications, pushSent: false, cronArmed: CRON_ARMED });
    }
    const prefs = await readNotificationPreferences(profileRes.profile.id);
    if (prefs.error) return res.status(200).json({ schemaState: 'unavailable', preferences: null, pushSent: false });
    return res.status(200).json({ schemaState: 'ok', preferences: prefs.preferences, pushSent: false, cronArmed: CRON_ARMED });
  }

  if (req.method === 'POST' && op === 'notification-prefs') {
    const pool = await readPoolState();
    if (pool.schemaState !== 'ok') {
      return res.status(503).json({ error: 'schema_not_ready', message: 'Şema bağlı değil. Tercih kaydedilmedi.', stored: false });
    }
    const parsed = parsePreferencePatch(parseBody(req));
    if (!parsed.ok) return res.status(400).json({ error: parsed.reason, message: 'Tercih kaydedilmedi.', stored: false });
    const profileRes = await ensureProfile(actor, access, { create: true });
    if (profileRes.error || !profileRes.profile) {
      return res.status(503).json({ error: 'not_written', message: 'Tercih kaydedilemedi.', stored: false });
    }
    const saved = await writeNotificationPreferences(profileRes.profile.id, parsed.preferences);
    if (saved.error) return res.status(503).json({ error: 'not_written', message: 'Tercih kaydedilemedi.', stored: false });
    return res.status(200).json({ stored: true, preferences: saved.preferences, pushSent: false });
  }

  if (req.method === 'POST' && op === 'run-job') {
    if (access.role !== 'super_admin') return res.status(403).json({ error: 'forbidden' });
    const jobId = String(parseBody(req).job || '');
    if (!JOB_INTENT[jobId]) return res.status(400).json({ error: 'unknown_job', cronArmed: false });
    const ready = await trendRadarSchemaReady();
    let schemaReady = ready.ready;
    let accounts = null;
    if (schemaReady) {
      const pool = await instagramPoolForFetch();
      if (!pool.ok) schemaReady = false;
      else accounts = pool.accounts;
    }
    const result = await runTrendJob({
      jobId,
      env: process.env,
      schemaReady,
      accounts,
      deps: schemaReady ? createJobDeps() : null
    });
    return res.status(200).json(result);
  }

  return res.status(404).json({ error: 'unknown_op' });
}

function shapeStoredAnalysis(row) {
  const output = row?.output && typeof row.output === 'object' ? row.output : {};
  return {
    id: row.id,
    postId: row.post_id,
    createdAt: row.created_at,
    facts: Array.isArray(row.facts) ? row.facts : [],
    assumptions: Array.isArray(row.assumptions) ? row.assumptions : [],
    topic: output.topic || null,
    audience: output.audience || null,
    branch: output.branch || null,
    format: output.format || null,
    openingHook: output.openingHook || null,
    narrativeStyle: output.narrativeStyle || null,
    educationalValue: output.educationalValue || null,
    viewerBenefit: output.viewerBenefit || null,
    whatCanWork: Array.isArray(output.whatCanWork) ? output.whatCanWork : [],
    similarIdeas: Array.isArray(output.similarIdeas) ? output.similarIdeas : [],
    ideas: Array.isArray(output.ideas) ? output.ideas : [],
    openingLines: Array.isArray(output.openingLines) ? output.openingLines : [],
    script: output.script || null,
    reelsTitle: output.reelsTitle || null,
    caption: output.caption || null,
    studentQuestion: output.studentQuestion || null
  };
}

async function assertPostVisible(postId, actor, access) {
  const { data: post, error } = await db().from('social_posts').select('id, account_id').eq('id', postId).maybeSingle();
  if (error) return { ok: false, status: 503, error: 'schema_not_ready', message: 'Video okunamadı.' };
  if (!post) return { ok: false, status: 404, error: 'not_found' };
  const { data: account, error: accountError } = await db()
    .from('social_accounts')
    .select('id, institution_id')
    .eq('id', post.account_id)
    .maybeSingle();
  if (accountError || !account) return { ok: false, status: 404, error: 'not_found' };
  if (access.canManageAccounts) {
    if (!canManageRow(account, actor, access)) return { ok: false, status: 403, error: 'forbidden' };
    return { ok: true, post };
  }
  const profileRes = await db().from('profiles').select('id').eq('user_id', actor.sub).maybeSingle();
  if (profileRes.error || !profileRes.data) {
    return { ok: false, status: 403, error: 'forbidden', message: 'Branş atanmadığı için bu videoye erişilemez.' };
  }
  const assigned = await db().from('profile_branches').select('branch_id').eq('profile_id', profileRes.data.id);
  const branchIds = (assigned.data || []).map((row) => row.branch_id);
  if (!branchIds.length) return { ok: false, status: 403, error: 'forbidden' };
  const overlap = await db()
    .from('social_account_branches')
    .select('branch_id')
    .eq('account_id', account.id)
    .in('branch_id', branchIds)
    .limit(1);
  if (!overlap.data?.length) return { ok: false, status: 403, error: 'forbidden' };
  return { ok: true, post, profile: profileRes.data };
}
