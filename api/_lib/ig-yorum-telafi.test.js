import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { telafiZamaniMi, webhookYorumlari } from './ig-yorum-telafi.js';
import { pickAutomation } from './crm-comment-automation-core.js';

const satir = (value, ek = {}) => ({
  payload_json: { object: 'instagram', entry: [{ id: 'hesap', changes: [{ field: 'comments', value }] }], ...ek }
});
const yorum = (ek = {}) => ({ id: 'c1', text: 'Paragraf', from: { id: 'u1' }, media: { id: 'm1' }, ...ek });

describe('ig-yorum-telafi', () => {
  it('aynı yorumu bir kez alır; kendi yorumumuzu, yanıtları ve Facebook\'u almaz', () => {
    const l = webhookYorumlari([
      satir(yorum()),
      satir(yorum()),
      satir(yorum({ id: 'c2', from: { id: 'hesap' } })),
      satir(yorum({ id: 'c3', parent_id: 'c1' })),
      satir(yorum({ id: 'c4' }), { object: 'page' })
    ]);
    assert.deepEqual(l.map((x) => x.comment.commentId), ['c1']);
  });
  it('yalnız saatin ilk 4 dakikasında çalışır', () => {
    assert.equal(telafiZamaniMi(Date.parse('2026-12-29T06:02:00Z')), true);
    assert.equal(telafiZamaniMi(Date.parse('2026-12-29T06:04:00Z')), false);
  });
  it('reklam kopyasına yazılan yorum asıl gönderinin otomasyonunu bulur', () => {
    const oto = [{ id: 'a', media_id: 'asil', keywords: ['paragraf'], is_active: true }];
    assert.equal(pickAutomation(oto, { mediaId: 'reklam', originalMediaId: 'asil', text: 'Paragraf' })?.automation.id, 'a');
    assert.equal(pickAutomation(oto, { mediaId: 'reklam', text: 'Paragraf' }), null);
  });
});
