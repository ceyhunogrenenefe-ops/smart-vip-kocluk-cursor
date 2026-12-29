import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'x';
const { canSeeExclusive, scopeExclusive, stripHidden } = await import('./crm-exclusive.js');
const { isHumanDm, isFollowGateMessage } = await import('./crm-human-dm.js');

test('öğretmene özel aday: yalnız öğretmen ve yönetici görür', () => {
  const row = { is_exclusive: true, assigned_user_id: 'merve' };
  assert.equal(canSeeExclusive(row, { userId: 'merve' }), true);
  assert.equal(canSeeExclusive(row, { userId: 'muzaffer' }), false);
  assert.equal(canSeeExclusive(row, {}), false);
  assert.equal(canSeeExclusive(row, { userId: 'gurbet', isAdmin: true }), true);
  assert.equal(canSeeExclusive({ is_exclusive: true, assigned_user_id: null }, { userId: 'x' }), true);
  assert.equal(canSeeExclusive({ is_exclusive: false, assigned_user_id: 'merve' }, { userId: 'x' }), true);
});

test('liste sorgusu temsilcide daralır, yöneticide daralmaz', () => {
  const calls = [];
  const q = { or: (s) => (calls.push(s), q) };
  scopeExclusive(q, { userId: 'a-1', isAdmin: true });
  assert.equal(calls.length, 0);
  scopeExclusive(q, { userId: 'a-1),x.eq.(1' });
  assert.equal(calls[0], 'is_exclusive.eq.false,assigned_user_id.is.null,assigned_user_id.eq.a-1xeq1');
});

test('yanıttan gizli adaylar (liste, görev, iç içe) çıkarılır', () => {
  const hidden = new Set(['L1']);
  const out = stripHidden({ data: { items: [{ id: 'L1' }, { id: 'L2' }], tasks: [{ id: 'T', lead_id: 'L1' }], total: 2, x: null } }, hidden);
  assert.deepEqual(out, { data: { items: [{ id: 'L2' }], tasks: [], total: 2, x: null } });
});

test('PDF sonrası kişinin kendi mesajı ayrılır', () => {
  for (const body of ['PDF ulaştı, teşekkürler. Çocuğumu kaydetmek istiyorum', 'Ücret ne kadar?', '8. Sınıf', '7', '0507 000 00 00', '[Fotoğraf]']) {
    assert.equal(isHumanDm({ body }), true, body);
  }
  for (const body of ['Teşekkürler', 'Çok teşekkür ederim 🙏', '🙏', 'Tmm sağolunn', '✅ Takip Ettim', 'Takip ediyorum zaten', '[Şablon]', '', null]) {
    assert.equal(isHumanDm({ body }), false, String(body));
  }
  assert.equal(isHumanDm({ body: 'pdf', messageType: 'comment' }), false);
  assert.equal(isHumanDm({ body: 'x', quickReplyPayload: 'ig_follow_gate:1:claim' }), false);
  assert.equal(isFollowGateMessage('🔄 Tekrar kontrol et'), true);
});
