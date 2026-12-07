import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  INACTIVE_ENROLLMENT_STATUSES,
  buildMutedPhoneKeys,
  phoneKey,
  studentRowIsInactive
} from './student-messaging-mute.js';
import { studentAllowsWhatsappAutomation } from './whatsapp-automation-eligibility.js';

describe('pasif öğrenci tespiti', () => {
  it('withdrawn pasiftir', () => {
    assert.equal(studentRowIsInactive({ enrollment_status: 'withdrawn' }), true);
    assert.equal(studentRowIsInactive({ enrollment_status: 'WITHDRAWN' }), true);
  });

  it('deleted_at doluysa pasiftir', () => {
    assert.equal(studentRowIsInactive({ enrollment_status: 'confirmed', deleted_at: '2026-09-01' }), true);
  });

  it('confirmed ve trial aktiftir', () => {
    assert.equal(studentRowIsInactive({ enrollment_status: 'confirmed' }), false);
    assert.equal(studentRowIsInactive({ enrollment_status: 'trial' }), false);
    assert.equal(studentRowIsInactive({ enrollment_status: 'confirmed', deleted_at: null }), false);
  });

  it('diğer pasif adlandırmaları da sayılır', () => {
    for (const st of ['cancelled', 'inactive', 'passive', 'archived', 'frozen']) {
      assert.equal(studentRowIsInactive({ enrollment_status: st }), true, st);
      assert.equal(INACTIVE_ENROLLMENT_STATUSES.has(st), true, st);
    }
  });

  it('boş satır aktif sayılmaz da pasif de sayılmaz', () => {
    assert.equal(studentRowIsInactive(null), false);
    assert.equal(studentRowIsInactive({}), false);
  });
});

describe('numara anahtarı', () => {
  it('aynı numaranın farklı yazımları aynı anahtara düşer', () => {
    const a = phoneKey('0506 187 74 94');
    const b = phoneKey('+905061877494');
    const c = phoneKey('905061877494');
    assert.ok(a);
    assert.equal(a, b);
    assert.equal(b, c);
  });

  it('geçersiz / kısa numara anahtar üretmez', () => {
    assert.equal(phoneKey(''), '');
    assert.equal(phoneKey('123'), '');
    assert.equal(phoneKey(null), '');
  });

  it('farklı numaralar farklı anahtar', () => {
    assert.notEqual(phoneKey('05061877494'), phoneKey('05061877495'));
  });
});

describe('susturulan numaralar', () => {
  const silinen = { id: 's1', enrollment_status: 'withdrawn', deleted_at: '2026-12-03T17:47:33Z', phone: '05301111250', parent_phone: '05301111250' };
  const pasif = { id: 's2', enrollment_status: 'withdrawn', deleted_at: null, phone: '05302222222', parent_phone: '05303333333' };
  const aktif = { id: 's3', enrollment_status: 'confirmed', deleted_at: null, phone: '05304444444', parent_phone: '05305555555' };

  it('silinen ve pasif öğrencinin numaraları susar, aktifinki susmaz', () => {
    const muted = buildMutedPhoneKeys([silinen, pasif, aktif]);
    assert.ok(muted.has(phoneKey('05301111250')));
    assert.ok(muted.has(phoneKey('05302222222')));
    assert.ok(muted.has(phoneKey('05303333333')));
    assert.ok(!muted.has(phoneKey('05304444444')));
    assert.ok(!muted.has(phoneKey('05305555555')));
  });

  it('aktif kardeşle ortak veli numarası susmaz', () => {
    const kardes = { id: 's4', enrollment_status: 'confirmed', phone: '05306666666', parent_phone: '05303333333' };
    const muted = buildMutedPhoneKeys([pasif, kardes]);
    assert.ok(!muted.has(phoneKey('05303333333')));
    assert.ok(muted.has(phoneKey('05302222222')));
  });

  it('aktif öğretmenin numarası, pasif öğrenci kaydında geçse de susmaz', () => {
    const ogretmen = { id: 'u1', role: 'teacher', is_active: true, phone: '+905302222222' };
    const muted = buildMutedPhoneKeys([pasif], [ogretmen]);
    assert.ok(!muted.has(phoneKey('05302222222')));
  });

  it('pasif personel numarası istisna sağlamaz', () => {
    const eski = { id: 'u2', role: 'teacher', is_active: false, phone: '05302222222' };
    const muted = buildMutedPhoneKeys([pasif], [eski]);
    assert.ok(muted.has(phoneKey('05302222222')));
  });
});

describe('otomasyon uygunluğu', () => {
  it('silinen / pasif öğrenci otomasyon almaz', () => {
    assert.equal(studentAllowsWhatsappAutomation({ enrollment_status: 'withdrawn' }, new Map()), false);
    assert.equal(studentAllowsWhatsappAutomation({ enrollment_status: 'confirmed', deleted_at: '2026-12-03' }, new Map()), false);
  });

  it('aktif öğrenci otomasyon alır', () => {
    assert.equal(studentAllowsWhatsappAutomation({ enrollment_status: 'confirmed', deleted_at: null }, new Map()), true);
  });
});

it('WhatsApp otomasyonu kapalı aktif öğrencinin numarası susar; kardeşi açıksa susmaz', async () => {
  const { buildMutedPhoneKeys, studentRowIsMessagingMuted } = await import('./student-messaging-mute.js');
  assert.equal(studentRowIsMessagingMuted({ whatsapp_automation_enabled: false }), true);
  assert.equal(studentRowIsMessagingMuted({ whatsapp_automation_enabled: true }), false);
  assert.equal(studentRowIsMessagingMuted({ whatsapp_automation_enabled: null }), false);
  const muted = buildMutedPhoneKeys([
    { id: 'a', whatsapp_automation_enabled: false, phone: '05551112233', parent_phone: '05559998877' },
    { id: 'b', whatsapp_automation_enabled: true, parent_phone: '05559998877' }
  ]);
  assert.equal(muted.has('+905551112233'), true);
  assert.equal(muted.has('+905559998877'), false);
});
