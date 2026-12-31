import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ayAraligi,
  ayOzeti,
  faturaSatirlari,
  fazlaKalemler,
  parseAylikFatura,
  sozlesmeIdNottan,
  sozlesmePaylari
} from './aylik-fatura.js';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const odeme = (n, x = {}) => ({
  kaynak: 'odeme', kaynak_id: id(n), ad: `Veli ${n}`, tarih: '2026-12-10', gelen: 1000,
  para_birimi: 'TRY', contract_id: null, odeme_turu: 'donem_kayit', ...x
});
const bag = (n, tutar, x = {}) => ({ kaynak: 'odeme', kaynak_id: id(n), tutar, ...x });

test('ay aralığı yıl sonunu doğru geçer, bozuk ayı reddeder', () => {
  assert.deepEqual(ayAraligi('2026-12'), { from: '2026-12-01', next: '2027-01-01' });
  assert.deepEqual(ayAraligi('2026-08'), { from: '2026-08-01', next: '2026-09-01' });
  for (const x of ['2026-13', '2026-1', '', null]) assert.equal(ayAraligi(x), null);
});

test('bölünen ödeme önce kısmen, tamamlanınca kesildi olur', () => {
  const o = odeme(1, { gelen: 15750 });
  assert.equal(faturaSatirlari([o], [])[0].durum, 'kesilmedi');
  const k = faturaSatirlari([o], [bag(1, 5000)])[0];
  assert.deepEqual([k.durum, k.faturalanan, k.kalan], ['kismen', 5000, 10750]);
  const t = faturaSatirlari([o], [bag(1, 5000), bag(1, '10750.00')])[0];
  assert.deepEqual([t.durum, t.kalan], ['kesildi', 0]);
});

test('dövizli ödeme toplama girmez, faturası girilince kesildi sayılır', () => {
  const o = odeme(1, { gelen: 200, para_birimi: 'EUR' });
  const s = faturaSatirlari([o, odeme(2)], [bag(1, 9000)]);
  assert.deepEqual([s[0].durum, s[0].kalan], ['kesildi', null]);
  assert.deepEqual(ayOzeti(s), { gelen: 1000, faturalanan: 0, kalan: 1000, dovizli: 1 });
});

test('aynı kaynaktaki farklı tablo kimlikleri karışmaz', () => {
  const s = faturaSatirlari([odeme(1), odeme(1, { kaynak: 'siparis' })], [bag(1, 1000)]);
  assert.deepEqual(s.map((x) => x.durum), ['kesildi', 'kesilmedi']);
});

test('sözleşmeye girilmiş ama aya bağlanmamış fatura satırda görünür', () => {
  const s = faturaSatirlari([odeme(1, { contract_id: id(9) })], [], new Map([[id(9), 28000]]));
  assert.equal(s[0].sozlesme_bagsiz, 28000);
});

test('elle girilen kitap ödemesi ile aynı tutarlı site siparişi uyarılır, taksit uyarılmaz', () => {
  const s = faturaSatirlari(
    [
      odeme(1, { kaynak: 'siparis', odeme_turu: 'site', tarih: '2026-12-29' }),
      odeme(2, { odeme_turu: 'yazili', tarih: '2026-12-30' }),
      odeme(3, { tarih: '2026-12-29' }),
      odeme(4, { odeme_turu: 'kitap', tarih: '2026-12-20' })
    ],
    []
  );
  assert.deepEqual(s.map((x) => x.olasi_cift), ['Veli 2', 'Veli 1', null, null]);
});

test('kalanı aşan kalem yakalanır, kalan kadar olan geçer', () => {
  const s = faturaSatirlari([odeme(1), odeme(2)], [bag(1, 400)]);
  assert.deepEqual(fazlaKalemler([bag(1, 600), bag(2, 1000)], s), []);
  assert.deepEqual(fazlaKalemler([bag(1, 600.01)], s), [{ ad: 'Veli 1', kalan: 600, tutar: 600.01 }]);
});

test('fatura girdisi: tutar kalemlerin toplamıdır', () => {
  const temel = { fatura_no: 'gib2026 1', fatura_tarihi: '2026-12-31', tur: 'kitap', kalemler: [bag(1, 0.1), bag(2, 0.2)] };
  const r = parseAylikFatura(temel);
  assert.equal(r.ok, true);
  assert.deepEqual([r.value.fatura.tutar, r.value.fatura.fatura_no, r.value.fazlaOnay], [0.3, 'GIB20261', false]);
  for (const x of [
    { kalemler: [] }, { kalemler: [bag(1, 5), bag(1, 5)] }, { kalemler: [bag(1, 0)] },
    { kalemler: [{ ...bag(1, 5), kaynak: 'users' }] }, { kalemler: [{ ...bag(1, 5), kaynak_id: 'x' }] },
    { tur: '' }, { fatura_no: ' ' }, { fatura_tarihi: '31.12.2026' }
  ]) {
    assert.equal(parseAylikFatura({ ...temel, ...x }).ok, false);
  }
});

test('taksit notundan sözleşme bulunur', () => {
  assert.equal(sozlesmeIdNottan(`parent_sign_taksit:${id(7)}:0`), id(7));
  assert.equal(sozlesmeIdNottan('elle girildi'), null);
});

test('iki sözleşmeli fatura her sözleşmeye kendi payını yazar', () => {
  const f = { id: 'f1', contract_id: null, tutar: 15000 };
  const p = sozlesmePaylari([
    { fatura: f, contract_id: 'a', tutar: 10000 },
    { fatura: f, contract_id: 'b', tutar: 3000 },
    { fatura: f, contract_id: 'b', tutar: 2000 },
    { fatura: { id: 'f2', contract_id: 'c' }, contract_id: 'c', tutar: 1 },
    { fatura: f, contract_id: null, tutar: 5 }
  ]);
  assert.deepEqual(p.map((x) => [x.contract_id, x.tutar]), [['a', 10000], ['b', 5000]]);
});
