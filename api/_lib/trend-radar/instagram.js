/**
 * Instagram Graph okuması.
 * Yalnız INSTAGRAM_GRAPH_ACCESS_TOKEN ve hazır şema varken çalışır.
 * Token'ın kendi gördüğü profesyonel hesabı okur.
 * Başka kullanıcı adı istenmez, kazıma ve oturum çerezi yoktur.
 * Alan dönmezse veya API reddederse metrik null kalır.
 */

const HOSTS = new Set(['graph.facebook.com', 'graph.instagram.com']);

export const INSTAGRAM_MEDIA_FIELDS = [
  'id',
  'caption',
  'permalink',
  'timestamp',
  'username',
  'like_count',
  'comments_count',
  'media_type',
  'media_product_type',
  'total_views_count',
  'view_count',
  'video_views',
  'plays',
  'play_count'
];

const REQUIRED_FIELDS = ['id', 'permalink'];
const VIEW_FIELDS = ['total_views_count', 'view_count', 'video_views', 'plays', 'play_count'];

export function graphVersion(env = process.env) {
  const version = String(env?.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
  return /^v\d+\.\d+$/.test(version) ? version : 'v21.0';
}

function finiteOrNull(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value);
  return null;
}

function firstFinite(item, keys) {
  for (const key of keys) {
    if (!item || !Object.prototype.hasOwnProperty.call(item, key)) continue;
    const value = finiteOrNull(item[key]);
    if (value != null) return value;
  }
  return null;
}

export function normalizeUsername(value) {
  const name = String(value || '').trim().replace(/^@/, '').toLowerCase();
  return name || null;
}

function instagramPathUsername(url) {
  try {
    const parsed = new URL(String(url || ''));
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host !== 'instagram.com') return null;
    const segment = decodeURIComponent(parsed.pathname.split('/').filter(Boolean)[0] || '');
    return normalizeUsername(segment);
  } catch {
    return null;
  }
}

export function matchConnectedAccount(connected, accounts) {
  const username = normalizeUsername(connected?.username);
  const igId = String(connected?.id || '');
  return (Array.isArray(accounts) ? accounts : []).find((account) => {
    const name = normalizeUsername(account?.username);
    if (username && name && name === username) return true;
    if (username && instagramPathUsername(account?.profileUrl || account?.profile_url) === username) return true;
    const external = String(account?.externalId || account?.igUserId || '');
    return Boolean(igId && external && external === igId);
  }) || null;
}

function contentType(item) {
  const product = String(item?.media_product_type || '').toUpperCase();
  const type = String(item?.media_type || '').toUpperCase();
  if (product === 'REELS') return 'reel';
  if (product === 'AD') return 'ad';
  if (product === 'STORY') return type === 'IMAGE' ? 'image' : 'video';
  if (type === 'VIDEO') return 'video';
  if (type === 'IMAGE' || type === 'CAROUSEL_ALBUM') return 'image';
  return 'unknown';
}

function publishedAt(value) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function mapInstagramMediaItem(item, accountId) {
  if (!item || typeof item !== 'object') return null;
  const externalId = String(item.id || '').trim();
  const url = String(item.permalink || '').trim();
  if (!externalId || !url || !accountId) return null;
  if (!/^https:\/\/(www\.)?instagram\.com\//i.test(url)) return null;
  const caption = item.caption == null || item.caption === '' ? null : String(item.caption);
  return {
    platform: 'instagram',
    externalId,
    url,
    accountId,
    title: caption,
    publishedAt: publishedAt(item.timestamp),
    contentType: contentType(item),
    metrics: {
      views: firstFinite(item, VIEW_FIELDS),
      likes: Object.prototype.hasOwnProperty.call(item, 'like_count') ? finiteOrNull(item.like_count) : null,
      comments: Object.prototype.hasOwnProperty.call(item, 'comments_count') ? finiteOrNull(item.comments_count) : null,
      shares: null
    }
  };
}

function fieldNamedInError(message, fields) {
  const text = String(message || '');
  const hits = fields.filter((field) => text.includes(field));
  hits.sort((a, b) => b.length - a.length);
  return hits[0] || null;
}

function emptyRead(status, error) {
  return {
    platform: 'instagram',
    status,
    account: null,
    posts: null,
    metrics: null,
    error,
    missingEnv: [],
    officialApiOnly: true,
    skips: [],
    capability: null
  };
}

async function graphGet(host, path, token, fetchImpl, version) {
  if (!HOSTS.has(host)) return { ok: false, status: 0, json: {} };
  if (/access_token|cookie|sessionid/i.test(path)) return { ok: false, status: 0, json: {} };
  const url = `https://${host}/${version}/${path}`;
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json'
      },
      credentials: 'omit'
    });
  } catch {
    return { ok: false, status: 0, json: { error: { message: 'network_error' } } };
  }
  const json = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, json: json && typeof json === 'object' ? json : {} };
}

function professionalFromInstagramMe(json) {
  if (!json?.id) return null;
  const accountType = String(json.account_type || '').toUpperCase();
  if (accountType === 'PERSONAL') return null;
  return {
    id: String(json.user_id || json.id),
    username: json.username ? String(json.username) : null,
    accountType: accountType || null,
    host: 'graph.instagram.com',
    mediaPath: 'me/media'
  };
}

function professionalFromBusiness(node, host) {
  if (!node?.id) return null;
  return {
    id: String(node.id),
    username: node.username ? String(node.username) : null,
    accountType: 'BUSINESS',
    host,
    mediaPath: `${encodeURIComponent(node.id)}/media`
  };
}

async function resolveConnectedAccount(token, fetchImpl, version) {
  const instagramMe = await graphGet(
    'graph.instagram.com',
    'me?fields=id,user_id,username,account_type',
    token,
    fetchImpl,
    version
  );
  const fromInstagram = professionalFromInstagramMe(instagramMe.json);
  if (instagramMe.ok && fromInstagram) return { account: fromInstagram, attempts: ['graph.instagram.com'] };
  if (instagramMe.ok && instagramMe.json?.id && String(instagramMe.json.account_type || '').toUpperCase() === 'PERSONAL') {
    return { account: null, attempts: ['graph.instagram.com'] };
  }

  const attempts = ['graph.instagram.com'];
  const facebookMe = await graphGet(
    'graph.facebook.com',
    'me?fields=id,instagram_business_account{id,username}',
    token,
    fetchImpl,
    version
  );
  attempts.push('graph.facebook.com');
  const direct = professionalFromBusiness(facebookMe.json?.instagram_business_account, 'graph.facebook.com');
  if (facebookMe.ok && direct) return { account: direct, attempts };

  const pages = await graphGet(
    'graph.facebook.com',
    'me/accounts?fields=instagram_business_account{id,username}&limit=25',
    token,
    fetchImpl,
    version
  );
  const linked = (Array.isArray(pages.json?.data) ? pages.json.data : [])
    .map((page) => page?.instagram_business_account)
    .find((node) => node?.id);
  const fromPage = professionalFromBusiness(linked, 'graph.facebook.com');
  if (pages.ok && fromPage) return { account: fromPage, attempts };
  return { account: null, attempts };
}

async function readMedia(account, token, fetchImpl, version) {
  let fields = [...INSTAGRAM_MEDIA_FIELDS];
  const rejected = [];
  const items = [];
  let after = null;
  for (let page = 0; page < 4; page += 1) {
    let payload = null;
    let guard = 0;
    while (guard <= INSTAGRAM_MEDIA_FIELDS.length) {
      guard += 1;
      const params = new URLSearchParams({ fields: fields.join(','), limit: '25' });
      if (after) params.set('after', after);
      const result = await graphGet(account.host, `${account.mediaPath}?${params}`, token, fetchImpl, version);
      if (result.ok) {
        payload = result.json;
        break;
      }
      const bad = fieldNamedInError(result.json?.error?.message, fields);
      if (!bad || REQUIRED_FIELDS.includes(bad)) {
        return { ok: false, items, fields, rejected, graphCode: result.json?.error?.code || null };
      }
      fields = fields.filter((field) => field !== bad);
      rejected.push(bad);
    }
    if (!payload) return { ok: false, items, fields, rejected, graphCode: null };
    const batch = Array.isArray(payload.data) ? payload.data : [];
    items.push(...batch);
    after = payload?.paging?.cursors?.after || null;
    if (!after || !batch.length) break;
  }
  return { ok: true, items, fields, rejected, graphCode: null };
}

function capabilityFrom(account, media, attempts) {
  const present = new Set();
  for (const item of media.items) {
    for (const field of media.fields) {
      if (item?.[field] != null) present.add(field);
    }
  }
  const viewField = VIEW_FIELDS.find((field) => present.has(field)) || null;
  return {
    host: account?.host || null,
    accountType: account?.accountType || null,
    username: account?.username || null,
    attempts,
    mediaCount: media.items.length,
    fieldsReturned: [...present],
    fieldsAbsent: media.fields.filter((field) => !present.has(field)),
    fieldsRejected: media.rejected,
    viewField,
    likesPresent: present.has('like_count'),
    commentsPresent: present.has('comments_count'),
    graphCode: media.graphCode || null
  };
}

function ownedByConnected(item, account) {
  const owner = normalizeUsername(item?.username);
  const connected = normalizeUsername(account?.username);
  if (!owner || !connected) return true;
  return owner === connected;
}

export async function fetchInstagramConnectedMedia(env = process.env, options = {}) {
  const token = String(env?.INSTAGRAM_GRAPH_ACCESS_TOKEN || '').trim();
  if (!token) return { ...emptyRead('pending', null), missingEnv: ['INSTAGRAM_GRAPH_ACCESS_TOKEN'] };
  if (options.schemaReady !== true) return emptyRead('schema_not_ready', 'schema_not_ready');
  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') return emptyRead('skipped', 'token_cannot_see_account');

  const version = graphVersion(env);
  const resolved = await resolveConnectedAccount(token, fetchImpl, version);
  if (!resolved.account) {
    return {
      ...emptyRead('skipped', 'token_cannot_see_account'),
      capability: {
        host: null,
        accountType: null,
        username: null,
        attempts: resolved.attempts,
        mediaCount: 0,
        fieldsReturned: [],
        fieldsAbsent: [],
        fieldsRejected: [],
        viewField: null,
        likesPresent: false,
        commentsPresent: false,
        graphCode: null
      }
    };
  }

  const media = await readMedia(resolved.account, token, fetchImpl, version);
  const capability = capabilityFrom(resolved.account, media, resolved.attempts);
  const pool = Array.isArray(options.accounts) ? options.accounts : [];
  const matched = matchConnectedAccount(resolved.account, pool);
  const skips = pool
    .filter((account) => account?.id && account.id !== matched?.id)
    .map((account) => ({ accountId: account.id, reason: 'token_cannot_see_account' }));

  if (!media.ok || !matched?.id) {
    return {
      ...emptyRead('skipped', !media.ok ? 'token_cannot_see_account' : 'connected_account_not_in_pool'),
      account: {
        id: matched?.id || null,
        igUserId: resolved.account.id,
        username: resolved.account.username,
        source: 'token_connected_account'
      },
      skips,
      capability
    };
  }

  const posts = media.items
    .filter((item) => ownedByConnected(item, resolved.account))
    .map((item) => mapInstagramMediaItem(item, matched.id))
    .filter(Boolean);

  return {
    platform: 'instagram',
    status: 'configured',
    account: {
      id: matched.id,
      igUserId: resolved.account.id,
      username: resolved.account.username,
      source: 'token_connected_account'
    },
    posts,
    metrics: null,
    error: null,
    missingEnv: [],
    officialApiOnly: true,
    skips,
    capability
  };
}
