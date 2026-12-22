/**
 * Instagram yorum yönetimi — listele, yaz, yanıtla, gizle / göster, sil.
 *
 * Instagram yorum METNİNİN değiştirilmesine izin vermez; tek güncelleme
 * gizlemedir (POST /{comment-id}?hide=true|false).
 *
 * `creds` her zaman çağıranın çözdüğü hesabın anahtarıdır; burada başka bir
 * hesaba (ana hesap / env) düşülmez.
 */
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
  return {
    items: (j.data || []).map((c) => ({ ...mapComment(c), replies: (c.replies?.data || []).map(mapComment) })),
    next: j.paging?.next ? j.paging?.cursors?.after || null : null
  };
}

export async function addMediaComment(creds, { mediaId, text }) {
  const j = await graph(creds, `${mediaId}/comments`, { method: 'POST', body: { message: text } });
  return { id: j.id || null };
}

export async function replyToComment(creds, { commentId, text }) {
  const j = await graph(creds, `${commentId}/replies`, { method: 'POST', body: { message: text } });
  return { id: j.id || null };
}

export async function setCommentHidden(creds, { commentId, hidden }) {
  await graph(creds, commentId, { method: 'POST', params: { hide: hidden ? 'true' : 'false' } });
  return { hidden };
}

export async function deleteComment(creds, { commentId }) {
  await graph(creds, commentId, { method: 'DELETE' });
  return { deleted: true };
}

/** Meta yetki hatası mı? (10 / 190 / 200–299: izin yok ya da anahtar geçersiz) */
export function isPermissionError(e) {
  const c = Number(e?.metaCode);
  return c === 10 || c === 190 || (c >= 200 && c < 300);
}
