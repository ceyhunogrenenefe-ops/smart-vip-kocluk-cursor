import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { commentIdsFromMessageRows, instagramSendBlockedMessage } from './crm-inbox.js';

describe('instagram: yalnız yorum yapan kişiye gönderim', () => {
  it('yorum satırlarından comment_id çıkarır, tekrarları atar, sırayı korur', () => {
    const rows = [
      { created_at: '2026-12-02T07:56:03Z', payload: { field: 'comments', value: { id: '180378' } } },
      { created_at: '2026-12-02T07:50:00Z', payload: { field: 'comments', value: { id: '180378' } } },
      { created_at: '2026-12-01T10:00:00Z', payload: { comment_id: '179160' } },
      { created_at: '2026-12-01T09:00:00Z', payload: {} },
      { created_at: '2026-12-01T08:00:00Z', payload: null }
    ];
    assert.deepEqual(
      commentIdsFromMessageRows(rows).map((c) => c.commentId),
      ['180378', '179160']
    );
    assert.deepEqual(commentIdsFromMessageRows(null), []);
  });

  it('başka uygulama konuşmayı yönetiyorsa pencere hatası demez', () => {
    const msg = instagramSendBlockedMessage({ error: { code: 10, error_subcode: 2018300 } }, { ok: false });
    assert.match(msg, /başka bir uygulama/);
  });

  it('özel yanıt hakkı kullanılmışsa bunu söyler', () => {
    const msg = instagramSendBlockedMessage(
      { error: { code: 10 } },
      { ok: false, reason: 'private_reply_rejected' }
    );
    assert.match(msg, /yalnızca yorum yaptı/);
  });

  it('yorum da yoksa gerçek pencere hatasıdır', () => {
    const msg = instagramSendBlockedMessage({ error: { code: 10 } }, { ok: false, reason: 'no_recent_comment' });
    assert.equal(msg, 'Instagram 24 saatlik yanıt penceresi kapalı.');
  });
});
