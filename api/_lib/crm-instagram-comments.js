/**
 * Instagram yorum yönetimi — listele, yaz, yanıtla, gizle / göster, sil.
 *
 * Instagram yorum METNİNİN değiştirilmesine izin vermez; tek güncelleme
 * gizlemedir (POST /{comment-id}?hide=true|false).
 *
 * `creds` her zaman çağıranın çözdüğü hesabın anahtarıdır; burada başka bir
 * hesaba (ana hesap / env) düşülmez.
 */
import { supabaseAdmin } from './supabase-admin.js';

const HIDDEN_TABLE = 'crm_ig_hidden_comments';
const COMMENT_FIELDS = 'id,text,username,timestamp,like_count,hidden';

export const MAX_COMMENT_LENGTH = 2200;

/** Graph kimlikleri yalnız rakamdır; adres yoluna başka bir şey girmesin. */
export function graphId(raw) {
  const id = String(raw ?? '').trim();
  return /^\d{5,40}$/.test(id) ? id : '';
}

function graphBase() {
  const ver = String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
  return `https://graph.facebook.com/${ver}`;
}

async function graph(creds, path, { method = 'GET', params, body } = {}) {
  const token = String(creds?.token || '').trim();
  if (!token) {
    const err = new Error('instagram_not_configured');
    err.code = 'ENV';
    throw err;
  }
  const qs = params ? `?${new URLSearchParams(params)}` : '';
  const res = await fetch(`${graphBase()}/${path}${qs}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.error) {
    const err = new Error(json?.error?.message || `instagram_http_${res.status}`);
    err.code = 'META';
    err.metaCode = json?.error?.code ?? null;
    err.metaSubcode = json?.error?.error_subcode ?? null;
    throw err;
  }
  return json;
}

function mapComment(c) {
  return {
    id: String(c.id),
    text: String(c.text || ''),
    username: c.username || null,
    timestamp: c.timestamp || null,
    like_count: Number(c.like_count) || 0,
    hidden: c.hidden === true
  };
}

export async function listMediaComments(creds, { mediaId, after, limit = 50 }) {
  const params = {
    fields: `${COMMENT_FIELDS},replies.limit(50){${COMMENT_FIELDS}}`,
    limit: String(Math.min(50, Math.max(1, Number(limit) || 50)))
  };
  if (after) params.after = String(after);
  const j = await graph(creds, `${mediaId}/comments`, { params });
  const items = (j.data || []).map((c) => ({ ...mapComment(c), replies: (c.replies?.data || []).map(mapComment) }));
  return {
    items: after ? items : await withHiddenComments(creds, mediaId, items),
    next: j.paging?.next ? j.paging?.cursors?.after || null : null
  };
}

/**
 * Instagram gizli yorumları listeden çıkarır; ekrandan gizlenenler kendi
 * kaydımızdan eklenir ki yeniden gösterilebilsin.
 */
async function withHiddenComments(creds, mediaId, items) {
  const { data, error } = await supabaseAdmin
    .from(HIDDEN_TABLE)
    .select('*')
    .eq('ig_user_id', creds.igUserId)
    .eq('media_id', mediaId)
    .order('hidden_at', { ascending: false })
    .limit(200);
  if (error) {
    console.warn('[crm-instagram-comments] gizli yorumlar okunamadı:', error.message);
    return items;
  }
  const visible = new Set(items.flatMap((c) => [c.id, ...c.replies.map((r) => r.id)]));
  const out = [...items];
  for (const row of data || []) {
    if (visible.has(row.comment_id)) continue; // Instagram'da yeniden gösterilmiş
    const c = mapComment({
      id: row.comment_id,
      text: row.comment_text,
      username: row.username,
      timestamp: row.commented_at,
      hidden: true
    });
    const parent = row.parent_id && out.find((x) => x.id === row.parent_id);
    if (parent) parent.replies.push(c);
    else out.push({ ...c, replies: [] });
  }
  return out.sort((a, b) => Date.parse(b.timestamp || 0) - Date.parse(a.timestamp || 0));
}

async function forgetHidden(creds, commentId) {
  const { error } = await supabaseAdmin
    .from(HIDDEN_TABLE)
    .delete()
    .eq('comment_id', commentId)
    .eq('ig_user_id', creds.igUserId);
  if (error) console.warn('[crm-instagram-comments] gizli kayıt silinemedi:', error.message);
}

export async function addMediaComment(creds, { mediaId, text }) {
  const j = await graph(creds, `${mediaId}/comments`, { method: 'POST', body: { message: text } });
  return { id: j.id || null };
}

export async function replyToComment(creds, { commentId, text }) {
  const j = await graph(creds, `${commentId}/replies`, { method: 'POST', body: { message: text } });
  return { id: j.id || null };
}

export async function setCommentHidden(creds, { commentId, mediaId, hidden }) {
  // Kayıt gizlemeden ÖNCE yazılır: yazılamazsa yorum gizlenip kaybolmasın
  if (hidden) {
    const c = await graph(creds, commentId, { params: { fields: 'id,text,username,timestamp,media,parent_id' } });
    const media = String(c.media?.id || mediaId || '');
    if (!media) throw new Error('hidden_record_failed: media');
    const { error } = await supabaseAdmin.from(HIDDEN_TABLE).upsert(
      {
        comment_id: commentId,
        ig_user_id: creds.igUserId,
        media_id: media,
        parent_id: c.parent_id || null,
        comment_text: c.text || null,
        username: c.username || null,
        commented_at: c.timestamp || null
      },
      { onConflict: 'comment_id' }
    );
    if (error) throw new Error(`hidden_record_failed: ${error.message}`);
  }
  try {
    await graph(creds, commentId, { method: 'POST', params: { hide: hidden ? 'true' : 'false' } });
  } catch (e) {
    if (hidden || isMissingObject(e)) await forgetHidden(creds, commentId);
    throw e;
  }
  if (!hidden) await forgetHidden(creds, commentId);
  return { hidden };
}

export async function deleteComment(creds, { commentId }) {
  try {
    await graph(creds, commentId, { method: 'DELETE' });
  } catch (e) {
    if (isMissingObject(e)) await forgetHidden(creds, commentId);
    throw e;
  }
  await forgetHidden(creds, commentId);
  return { deleted: true };
}

/** Yorum Instagram'da artık yok (kod 100, alt kod 33) */
function isMissingObject(e) {
  return Number(e?.metaCode) === 100 && Number(e?.metaSubcode) === 33;
}

/** Meta yetki hatası mı? (10 / 190 / 200–299: izin yok ya da anahtar geçersiz) */
export function isPermissionError(e) {
  const c = Number(e?.metaCode);
  return c === 10 || c === 190 || (c >= 200 && c < 300);
}
