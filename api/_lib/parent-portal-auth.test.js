import test from 'node:test';
import assert from 'node:assert/strict';

process.env.APP_JWT_SECRET = process.env.APP_JWT_SECRET || 'test-secret-parent-portal';
const {
  signAuthToken,
  requireAuth,
  requireAuthenticatedActor,
  requireParentActor,
  PARENT_TOKEN_FORBIDDEN
} = await import('./auth.js');

const reqWith = (payload) => ({ headers: { authorization: `Bearer ${signAuthToken(payload)}` } });

test('veli token: diğer uçlar reddeder (öğrenci/koç verisine ulaşamaz)', () => {
  const req = reqWith({ sub: 'parent-5321234567', role: 'parent', roles: ['parent'], student_id: 's1' });
  assert.throws(() => requireAuth(req), new RegExp(PARENT_TOKEN_FORBIDDEN));
  assert.throws(() => requireAuthenticatedActor(req), new RegExp(PARENT_TOKEN_FORBIDDEN));
  // garanti-pos ikinci argüman olarak res geçiyor: bu veliye izin vermemeli
  assert.throws(() => requireAuthenticatedActor(req, { status() {} }), new RegExp(PARENT_TOKEN_FORBIDDEN));
});

test('veli token: yalnız açıkça izin verilen uçlar (mağaza, veli paneli)', () => {
  const req = reqWith({ sub: 'parent-5321234567', role: 'parent', student_id: 's1' });
  assert.equal(requireAuth(req, { allowParent: true }).student_id, 's1');
  assert.equal(requireParentActor(req).sub, 'parent-5321234567');
});

test('diğer roller etkilenmez; veli paneli personel token kabul etmez', () => {
  for (const role of ['student', 'coach', 'teacher', 'admin', 'super_admin', 'crm_agent', 'vendor_admin']) {
    const req = reqWith({ sub: `u-${role}`, role });
    assert.equal(requireAuth(req).role, role);
    assert.equal(requireAuthenticatedActor(req).role, role);
    assert.throws(() => requireParentActor(req), /parent_only/);
  }
});
