/**
 * Trend Radar temel ucu.
 * GET  /api/trend-radar?op=status
 * POST /api/trend-radar?op=manual-account
 *
 * Şema yoksa sayı uydurulmaz, kayıt yazılmaz.
 * Resmi platform çağrısı bu fazda yok.
 */
import { requireAuthenticatedActor } from '../api/_lib/auth.js';
import { actorRoleSet } from '../api/_lib/actor-roles.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { trendRadarAccess } from '../api/_lib/trend-radar/access.js';
import { discoveryJobPlan, listPlatformStatus } from '../api/_lib/trend-radar/platforms.js';
import { parseManualAccount } from '../api/_lib/trend-radar/manual.js';
import { canAdmitToFollowerPool, DEFAULT_POOL_CAP } from '../api/_lib/trend-radar/groups.js';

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
    return res.status(200).json({
      module: 'trend-radar',
      phase: 1,
      role: access.role,
      canManageAccounts: access.canManageAccounts,
      schemaApplied: pool.schemaApplied,
      schemaState: pool.schemaState,
      counts: pool.counts,
      poolCapPerGroup: pool.poolCap ?? DEFAULT_POOL_CAP,
      poolCapFromDatabase: pool.schemaState === 'ok' ? pool.poolCap : null,
      platforms: listPlatformStatus(process.env),
      discovery: discoveryJobPlan(),
      viewsAloneAreNotViral: true
    });
  }

  if (req.method === 'POST' && op === 'manual-account') {
    if (!access.canManageAccounts) return res.status(403).json({ error: 'forbidden' });
    const parsed = parseManualAccount(parseBody(req));
    if (!parsed.ok) return res.status(400).json({ error: 'invalid', fields: parsed.errors });

    const pool = await readPoolState();
    if (pool.schemaState !== 'ok') {
      return res.status(503).json({
        error: 'schema_not_ready',
        message: 'Trend Radar tabloları henüz bağlı değil. Kayıt yazılmadı.'
      });
    }

    const { data: platform, error: platformError } = await db()
      .from('social_platforms')
      .select('id')
      .eq('code', parsed.value.platform)
      .maybeSingle();
    if (platformError || !platform?.id) {
      return res.status(503).json({
        error: 'schema_not_ready',
        message: 'Platform listesi okunamadı. Kayıt yazılmadı.'
      });
    }

    let branchIds = [];
    if (parsed.value.branches.length) {
      const { data: branches, error: branchError } = await db()
        .from('branches')
        .select('id, slug')
        .in('slug', parsed.value.branches);
      if (branchError) {
        return res.status(503).json({
          error: 'schema_not_ready',
          message: 'Branş listesi okunamadı. Kayıt yazılmadı.'
        });
      }
      const found = new Set((branches || []).map((row) => row.slug));
      const missing = parsed.value.branches.filter((slug) => !found.has(slug));
      if (missing.length) {
        return res.status(400).json({ error: 'unknown_branch', slugs: missing });
      }
      branchIds = (branches || []).map((row) => row.id);
    }

    if (parsed.value.followerGroup) {
      const { count, error: countError } = await db()
        .from('social_accounts')
        .select('id', { count: 'exact', head: true })
        .eq('follower_group', parsed.value.followerGroup)
        .eq('is_active', true)
        .neq('data_origin', 'demo');
      if (countError || count == null) {
        return res.status(503).json({
          error: 'count_unknown',
          message: 'Havuz sayısı okunamadı. Kayıt yazılmadı.'
        });
      }
      const decision = canAdmitToFollowerPool({
        activeCount: count,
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

    const institutionId =
      access.role === 'super_admin' ? actor.institution_id || null : actor.institution_id || null;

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

    if (parsed.value.followerGroup) {
      const { data: list, error: listError } = await db()
        .from('account_lists')
        .select('id')
        .eq('code', parsed.value.followerGroup)
        .eq('kind', 'follower_pool')
        .is('institution_id', null)
        .maybeSingle();
      if (listError || !list?.id) {
        await removeAccount(created.id);
        return res.status(503).json({
          error: 'list_missing',
          message: 'Grup listesi yok. Hesap geri alındı.'
        });
      }
      const { error: memberError } = await db()
        .from('account_list_members')
        .insert({ list_id: list.id, account_id: created.id });
      if (memberError) {
        await removeAccount(created.id);
        return res.status(409).json({
          error: 'cap_reached',
          message: 'Grup tavanı doldu. Hesap geri alındı.'
        });
      }
    }

    if (branchIds.length) {
      const { error: linkError } = await db()
        .from('social_account_branches')
        .insert(branchIds.map((branchId) => ({ account_id: created.id, branch_id: branchId })));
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

  return res.status(404).json({ error: 'unknown_op' });
}
