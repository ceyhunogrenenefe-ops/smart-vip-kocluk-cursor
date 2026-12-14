import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canSendGift,
  giftLineFromBody,
  giftOrderNotes,
  giftRecipientFromBody,
  giftStaffOpAllowed,
  giftStudentNameFromNotes,
  GIFT_SENDER_ROLES,
  isGiftOrder,
} from './commerce-gift.js';
import { staffCanManageStore } from './commerce-store-staff.js';

describe('commerce-gift', () => {
  it('admin, super_admin and CRM agent can send gifts', () => {
    assert.equal(canSendGift(new Set(['super_admin'])), true);
    assert.equal(canSendGift(new Set(['admin'])), true);
    assert.equal(canSendGift(new Set(['crm_agent'])), true);
    // Birden çok rolü olan temsilci (ör. koç + temsilci)
    assert.equal(canSendGift(new Set(['coach', 'crm_agent'])), true);
    assert.deepEqual([...GIFT_SENDER_ROLES], ['super_admin', 'admin', 'crm_agent']);
  });

  it('coach, teacher, student, parent and vendor cannot send gifts', () => {
    for (const r of ['coach', 'teacher', 'student', 'parent', 'vendor_admin', 'user_manager']) {
      assert.equal(canSendGift(new Set([r])), false, r);
    }
    assert.equal(canSendGift(null), false);
    assert.equal(canSendGift(undefined), false);
  });

  it('CRM agent reaches only the gift staff ops, not package/order management', () => {
    const agent = new Set(['crm_agent']);
    // Temsilci mağaza personeli değil: genel personel kapısı kapalı kalmalı.
    assert.equal(staffCanManageStore(agent), false);
    for (const op of ['staff.roster', 'staff.gift_order', 'staff.gift_cart']) {
      assert.equal(giftStaffOpAllowed(op, agent), true, op);
    }
    for (const op of [
      'staff.orders',
      'staff.orders_delete',
      'staff.assign',
      'staff.package_create',
      'staff.package_update',
      'staff.package_delete',
      'staff.package_items_set',
    ]) {
      assert.equal(giftStaffOpAllowed(op, agent), false, op);
    }
    // Hediye yetkisi olmayan rol hediye işlemine de giremez.
    assert.equal(giftStaffOpAllowed('staff.gift_cart', new Set(['student'])), false);
  });

  it('existing staff roles keep store access', () => {
    for (const r of ['super_admin', 'admin', 'coach', 'teacher']) {
      assert.equal(staffCanManageStore(new Set([r])), true, r);
    }
  });

  it('marks the seller note as a gift', () => {
    const notes = giftOrderNotes({ studentName: 'Ali Veli', note: 'Derece ödülü · teşekkürler' });
    assert.equal(notes, 'HEDİYE (ücretsiz — kurum gönderiyor) · Öğrenci: Ali Veli · Derece ödülü teşekkürler');
    assert.equal(isGiftOrder({ notes }), true);
    assert.equal(isGiftOrder({ coupon_code: 'HEDIYE' }), true);
    assert.equal(isGiftOrder({ notes: 'IBAN havale' }), false);
  });

  it('builds one gift line', () => {
    const a = giftLineFromBody({ vendor_offer_id: 'o1' });
    assert.equal(a.vendor_offer_id, 'o1');
    assert.equal(a.quantity, 1);
    const b = giftLineFromBody({ package_id: 'p1', quantity: 99 });
    assert.equal(b.package_id, 'p1');
    assert.equal(b.quantity, 20);
    assert.throws(() => giftLineFromBody({}));
  });

  it('accepts an unregistered student by typed name (no student_id)', () => {
    // Canlıda: «İbrahim Mirza Karayılan» listede çıkmadı, buton kilitli kaldı.
    assert.deepEqual(giftRecipientFromBody({ student_name: '  İbrahim  Mirza Karayılan ' }), {
      student_id: null,
      student_name: 'İbrahim Mirza Karayılan',
      unregistered: true,
    });
    const reg = giftRecipientFromBody({ student_id: 's1', student_name: 'Ali' });
    assert.equal(reg.student_id, 's1');
    assert.equal(reg.unregistered, false);
    assert.throws(() => giftRecipientFromBody({}), /adını yazın/);
    assert.throws(() => giftRecipientFromBody({ student_name: ' a ' }), /adını yazın/);
  });

  it('marks unregistered student in seller note and reads the name back', () => {
    const notes = giftOrderNotes({ studentName: 'İbrahim Mirza Karayılan', note: 'PTT ile', unregistered: true });
    assert.equal(notes, 'HEDİYE (ücretsiz — kurum gönderiyor) · Öğrenci: İbrahim Mirza Karayılan (kayıtsız) · PTT ile');
    assert.equal(giftStudentNameFromNotes(notes), 'İbrahim Mirza Karayılan');
    assert.equal(giftStudentNameFromNotes(giftOrderNotes({ studentName: 'Ali Veli' })), 'Ali Veli');
    assert.equal(giftStudentNameFromNotes('IBAN havale'), null);
  });
});
