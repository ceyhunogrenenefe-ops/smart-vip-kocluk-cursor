import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFaturaNo, parseFaturaGirdisi } from './sozlesme-fatura.js';

test('fatura no boşluksuz ve büyük harf; boşsa null', () => {
  assert.equal(normalizeFaturaNo(' gib2026 000000012 '), 'GIB2026000000012');
  assert.equal(normalizeFaturaNo('  '), null);
});

test('geçerli fatura girdisi', () => {
  const r = parseFaturaGirdisi({ tutar: '50000.005', fatura_tarihi: '2026-12-31', fatura_no: '' });
  assert.equal(r.ok, true);
  assert.equal(r.value.tutar, 50000.01);
  assert.equal(r.value.fatura_no, null);
  assert.equal(r.value.tamami, false);
});

test('geçersiz tutar ve tarih reddedilir', () => {
  for (const tutar of [0, -5, 'abc', undefined, Infinity]) {
    assert.equal(parseFaturaGirdisi({ tutar, fatura_tarihi: '2026-12-31' }).ok, false);
  }
  for (const fatura_tarihi of ['', '31.12.2026', '2026-02-31']) {
    assert.equal(parseFaturaGirdisi({ tutar: 10, fatura_tarihi }).ok, false);
  }
});
