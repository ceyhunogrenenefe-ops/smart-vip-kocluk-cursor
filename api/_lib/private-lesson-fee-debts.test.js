import test from 'node:test';
import assert from 'node:assert/strict';
import { collectPastDebts, pastDebtTotal, resolveFeeAmounts, shiftYm } from './private-lesson-fee-debts.js';

const fee = (o) => ({
  student_id: 's1',
  institution_id: 'i1',
  hours_override: null,
  unit_price_tl: 500,
  amount_collected_tl: 0,
  collection_status: null,
  extra_items: [],
  ...o
});

test('tutar: ders kaydı > beyan, ek kalem toplama eklenir', () => {
  const a = resolveFeeAmounts({
    fee: fee({ extra_items: [{ kind: 'grup_dersi', quantity: 2, unit_price_tl: 300 }] }),
    systemUnits: 4,
    declaredUnits: 6
  });
  assert.equal(a.hours, 4);
  assert.equal(a.lessonTotal, 2000);
  assert.equal(a.extrasTotal, 600);
  assert.equal(a.total, 2600);
  assert.equal(a.remaining, 2600);
});

test('geçmiş borç: yalnız önceki aylar, bu ay sayılmaz', () => {
  const m = collectPastDebts({
    feeRows: [
      fee({ period_ym: '2026-10', amount_collected_tl: 1000, collection_status: 'partial' }),
      fee({ period_ym: '2026-11', amount_collected_tl: 0 }),
      fee({ period_ym: '2026-12', amount_collected_tl: 0 })
    ],
    currentYm: '2026-12',
    systemUnits: new Map([['s1|2026-10', 4], ['s1|2026-11', 2], ['s1|2026-12', 8]])
  });
  const list = m.get('s:s1');
  assert.deepEqual(list.map((d) => d.period_ym), ['2026-10', '2026-11']);
  assert.equal(list[0].remaining_tl, 1000);
  assert.equal(list[1].remaining_tl, 1000);
  assert.equal(pastDebtTotal(list), 2000);
});

test('geçmiş borç: aynı ay iki kayıt mükerrer sayılmaz, kurum satırı öncelikli', () => {
  const m = collectPastDebts({
    feeRows: [
      fee({ period_ym: '2026-10', institution_id: null, amount_collected_tl: 0 }),
      fee({ period_ym: '2026-10', institution_id: 'i1', amount_collected_tl: 1500 })
    ],
    currentYm: '2026-11',
    institutionId: 'i1',
    systemUnits: new Map([['s1|2026-10', 4]])
  });
  const list = m.get('s:s1');
  assert.equal(list.length, 1);
  assert.equal(list[0].remaining_tl, 500);
});

test('geçmiş borç: tam ödenen ve elle "tahsil edildi" işaretlenen ay borç değildir', () => {
  const m = collectPastDebts({
    feeRows: [
      fee({ period_ym: '2026-09', amount_collected_tl: 2000 }),
      fee({ period_ym: '2026-10', amount_collected_tl: 1500, collection_status: 'paid' })
    ],
    currentYm: '2026-11',
    systemUnits: new Map([['s1|2026-09', 4], ['s1|2026-10', 4]])
  });
  assert.equal(m.size, 0);
});

test('geçmiş borç: beyandan gelen ders adedi ve elle girilen adet kullanılır', () => {
  const m = collectPastDebts({
    feeRows: [
      fee({ period_ym: '2026-09' }),
      fee({ period_ym: '2026-10', hours_override: 3 }),
      fee({ student_id: null, external_student_name: 'Dış Öğrenci', period_ym: '2026-10', hours_override: 2 })
    ],
    currentYm: '2026-11',
    declaredUnits: new Map([['s1|2026-09', 2]])
  });
  assert.deepEqual(m.get('s:s1').map((d) => d.remaining_tl), [1000, 1500]);
  assert.equal(m.get('e:dış öğrenci')[0].remaining_tl, 1000);
});

test('ay kaydırma yıl dönümünü geçer', () => {
  assert.equal(shiftYm('2026-02', 3), '2025-11');
});
