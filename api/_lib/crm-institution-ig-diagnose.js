/**
 * Kurum Instagram'ı için Meta tarafı tanılama. Anahtarlar sunucuda kalır;
 * yalnız durum bilgisi döner (izinler, abonelik, mesaj erişimi).
 */
import { resolveMetaConnection } from './crm-meta-connection.js';
import { graphVersion } from './crm-instagram-accounts.js';

async function graph(path, token) {
  const sep = path.includes('?') ? '&' : '?';
  const url = `https://graph.facebook.com/${graphVersion()}/${path}${sep}access_token=${encodeURIComponent(token)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.error) {
      return { ok: false, error: json?.error?.message || `HTTP ${res.status}`, code: json?.error?.code ?? null };
    }
    return { ok: true, json };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function diagnoseInstitutionInstagram(institutionId) {
  const conn = await resolveMetaConnection(institutionId);
  const ig = conn?.instagram || {};
  const out = {
    connected: Boolean(ig.token && ig.pageId && ig.igUserId),
    page_id: ig.pageId || null,
    ig_user_id: ig.igUserId || null,
    ig_username: ig.username || null
  };
  if (!out.connected) return out;

  const appId = String(process.env.META_APP_ID || process.env.FACEBOOK_APP_ID || '1290015412657616').trim();
  const secret = String(process.env.META_APP_SECRET || process.env.FACEBOOK_APP_SECRET || '').trim();
  if (appId && secret) {
    const d = await graph(`debug_token?input_token=${encodeURIComponent(ig.token)}`, `${appId}|${secret}`);
    out.token = d.ok
      ? {
          is_valid: Boolean(d.json?.data?.is_valid),
          type: d.json?.data?.type || null,
          expires_at: d.json?.data?.expires_at ?? null,
          scopes: d.json?.data?.scopes || [],
          granular: (d.json?.data?.granular_scopes || []).map((g) => ({ scope: g.scope, targets: g.target_ids || null }))
        }
      : { error: d.error };
  }

  const subs = await graph(`${encodeURIComponent(ig.pageId)}/subscribed_apps`, ig.token);
  out.page_subscribed_apps = subs.ok
    ? (subs.json?.data || []).map((a) => ({ id: a.id, name: a.name, fields: a.subscribed_fields || [] }))
    : { error: subs.error };

  const page = await graph(
    `${encodeURIComponent(ig.pageId)}?fields=name,instagram_business_account{id,username},connected_instagram_account{id,username}`,
    ig.token
  );
  out.page = page.ok ? page.json : { error: page.error };

  const conv = await graph(`${encodeURIComponent(ig.pageId)}/conversations?platform=instagram&limit=3&fields=updated_time`, ig.token);
  out.ig_conversations = conv.ok
    ? { ok: true, count: (conv.json?.data || []).length, latest: conv.json?.data?.[0]?.updated_time || null }
    : { ok: false, error: conv.error, code: conv.code };
  return out;
}
