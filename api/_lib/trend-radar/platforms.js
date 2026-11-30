/**
 * Resmi platform adaptörleri.
 * Anahtar yoksa bekleyen durum ve null metrik. Bu faz ağ çağrısı yapmaz.
 * Keşif işi sonraya bırakılır; vercel cron'a eklenmez.
 */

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
  return {
    platform,
    status: missingEnv.length ? 'pending' : 'configured',
    missingEnv,
    officialApiOnly: true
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
 * Kimlik bilgisi yoksa pending. Varsa bile faz 1 toplama yapmaz; metrik uydurmaz.
 * İleride resmi istemci bu fonksiyonun içine, yalnız `configured` iken takılır.
 */
export async function fetchOfficialSnapshot(platform, env = process.env) {
  const info = inspectPlatform(platform, env);
  if (info.status !== 'configured') {
    return emptySnapshot(platform, 'pending', info.missingEnv);
  }
  return {
    ...emptySnapshot(platform, 'configured_fetch_not_enabled', []),
    discovery: { enabled: false, reason: 'discovery_job_later' }
  };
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
      enabled: false
    }))
  };
}
