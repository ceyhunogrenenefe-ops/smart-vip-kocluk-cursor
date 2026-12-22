import { requireAuthenticatedActor } from '../api/_lib/auth.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import { normalizedUserRolesFromDb } from '../api/_lib/user-roles-fetch.js';
import { isSuperAdmin, resolveCrmInstitution } from '../api/_lib/crm-scope.js';
import { assertCrmModule } from '../api/_lib/crm-module.js';
import {
  addMediaComment,
  deleteComment,
  graphId,
  isPermissionError,
  listMediaComments,
  MAX_COMMENT_LENGTH,
  replyToComment,
  setCommentHidden
} from '../api/_lib/crm-instagram-comments.js';

/**
 * İşlem yapılacak Instagram hesabının anahtarı. Boş / ana hesap → kurumun
 * kendi Instagram'ı; ek hesap → o hesap. Bulunamayan hesap ana hesaba düşmez.
 */
async function resolveCreds(institutionId, requestedIg) {
  const acc = await import('../api/_lib/crm-instagram-accounts.js');
  const { resolveInstagramSendCreds } = await import('../api/_lib/crm-inbox.js');
  const ig = String(requestedIg || '').trim();
  if (ig && ig !== (await acc.primaryInstagramIgUserId(institutionId))) {
    const row = await acc.getInstagramAccountRow(ig);
    if (!row || !acc.sameInstitution(row.institution_id, institutionId)) return null;
    const override = acc.sendOverrideFor(await acc.resolveInstagramAccount({ institutionId, igUserId: ig }));
    return override?.token ? override : null;
  }
  const creds = await resolveInstagramSendCreds(await acc.institutionInstagramOverride(institutionId));
  return creds?.token && creds?.igUserId ? creds : null;
}

/** Instagram yorumları — /api/crm-instagram-comments (yalnız kurum yöneticisi) */
export default async function handler(req, res) {
  let actor;
  try {
    actor = requireAuthenticatedActor(req);
  } catch {
    return res.status(401).json({ error: 'Missing token' });
  }

  try {
    const tags = await normalizedUserRolesFromDb(actor.sub).catch(() => []);
    const roles = new Set([...(tags || []), actor.role].map((t) => String(t || '').toLowerCase()));
    if (!roles.has('admin') && !isSuperAdmin(roles)) return res.status(403).json({ error: 'forbidden' });

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const input = req.method === 'POST' ? body : req.query || {};
    const institutionId = await resolveCrmInstitution(actor, roles, input.institution_id);
    if (!institutionId && !isSuperAdmin(roles)) return res.status(403).json({ error: 'institution_required' });
    if (!(await assertCrmModule(res, { institutionId, isSuperAdmin: isSuperAdmin(roles) }))) return;

    const op = String(req.query?.op || '').trim();
    const mediaId = graphId(input.media_id);
    const commentId = graphId(input.comment_id);
    const text = String(input.text || '').trim();
    const isWrite = ['add', 'reply', 'hide', 'delete'].includes(op);
    if (isWrite ? req.method !== 'POST' : req.method !== 'GET') {
      return res.status(405).json({ error: 'method_not_allowed' });
    }
    if (['comments', 'add'].includes(op) && !mediaId) return res.status(400).json({ error: 'media_required' });
    if (['reply', 'hide', 'delete'].includes(op) && !commentId) return res.status(400).json({ error: 'comment_required' });
    if (['add', 'reply'].includes(op) && (!text || text.length > MAX_COMMENT_LENGTH)) {
      return res.status(400).json({ error: 'text_invalid' });
    }
    if (op === 'hide' && typeof input.hidden !== 'boolean') return res.status(400).json({ error: 'hidden_required' });

    const creds = await resolveCreds(institutionId, input.ig_user_id);
    if (!creds) return res.status(409).json({ error: 'instagram_not_connected' });

    let data;
    if (op === 'media') {
      const { listInstagramMedia } = await import('../api/_lib/crm-inbox.js');
      data = await listInstagramMedia({ limit: 25, override: creds });
    } else if (op === 'comments') data = await listMediaComments(creds, { mediaId, after: input.after });
    else if (op === 'add') data = await addMediaComment(creds, { mediaId, text });
    else if (op === 'reply') data = await replyToComment(creds, { commentId, text });
    else if (op === 'hide') data = await setCommentHidden(creds, { commentId, mediaId, hidden: input.hidden });
    else if (op === 'delete') data = await deleteComment(creds, { commentId });
    else return res.status(400).json({ error: 'unknown_op' });

    if (isWrite) {
      console.info('[crm-instagram-comments]', op, { institutionId, actor: actor.sub, mediaId, commentId });
    }
    return res.status(200).json({ ok: true, data });
  } catch (e) {
    if (e?.code === 'META') {
      return res
        .status(502)
        .json({ error: isPermissionError(e) ? 'permission_missing' : 'instagram_error', message: errorMessage(e) });
    }
    return res.status(500).json({ error: errorMessage(e) });
  }
}
