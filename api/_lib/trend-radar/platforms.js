/**
 * Resmi platform adaptörleri.
 * Anahtar yoksa bekleyen durum ve null metrik.
 * Instagram, token ve hazır şema varken yalnız bağlı hesabı okur.
 * TikTok ve YouTube bu turda ağ çağrısı yapmaz.
 * Keşif cron'u kapalıdır; vercel.json crons listesine eklenmez.
 */
import { fetchInstagramConnectedMedia } from './instagram.js';

export const PLATFORMS = ['instagram', 'tiktok', 'youtube'];

const REQUIREMENTS = {
  instagram: ['INSTAGRAM_GRAPH_ACCESS_TOKEN'],
  tiktok: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
  youtube: ['YOUTUBE_API_KEY']
};

export function inspectPlatform(platform, env = process.env) {
  const keys = REQUIREMENTS[platform];
  if (!keys) {
    return { platform, status: 'unknown', missingEnv: [], officialApiOnly: true };
  }
  const missingEnv = keys.filter((key) => !String(env?.[key] || '').trim());
  const configured = missingEnv.length === 0;
  return {
    platform,
    status: configured ? 'configured' : 'pending',
    missingEnv,
    officialApiOnly: true,
    fetchMode: platform === 'instagram'
      ? (configured ? 'connected_account' : 'pending')
      : (configured ? 'not_enabled' : 'pending'),
    otherAccounts: platform === 'instagram' ? 'manual' : null
  };
}

export function listPlatformStatus(env = process.env) {
  return PLATFORMS.map((platform) => inspectPlatform(platform, env));
}

function emptySnapshot(platform, status, missingEnv) {
  return {
    platform,
    status,
    account: null,
    posts: null,
    metrics: null,
    error: null,
    missingEnv,
    officialApiOnly: true
  };
}

/**
 * Kimlik bilgisi yoksa pending.
 * Instagram token'ı ve schemaReady varken bağlı hesabın medyasını okur.
 * Şema hazır değilse Instagram çağrılmaz. TikTok ve YouTube metrik uydurmaz.
 * options.username yok sayılır; başka hesap kullanıcı adıyla okunmaz.
 */
export async function fetchOfficialSnapshot(platform, env = process.env, options = {}) {
  const info = inspectPlatform(platform, env);
  if (info.status !== 'configured') {
    return emptySnapshot(platform, 'pending', info.missingEnv);
  }
  if (platform !== 'instagram') {
    return {
      ...emptySnapshot(platform, 'configured_fetch_not_enabled', []),
      discovery: { enabled: false, reason: 'discovery_job_later' }
    };
  }
  if (options.schemaReady !== true) {
    return {
      ...emptySnapshot(platform, 'schema_not_ready', []),
      error: 'schema_not_ready'
    };
  }
  return fetchInstagramConnectedMedia(env, options);
}

export function discoveryJobPlan() {
  return {
    id: 'trend-radar-discover',
    enabled: false,
    idempotent: true,
    logged: true,
    schedule: null,
    platforms: PLATFORMS.map((platform) => ({
      platform,
      mode: 'official_api_only',
      scope: platform === 'instagram' ? 'connected_account' : 'not_enabled',
      enabled: false
    }))
  };
}
