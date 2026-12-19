import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArchiveInvoice,
  billingFromOrder,
  eArsivConfig,
  invoiceEligibility,
  invoiceUuidFor,
  isEInvoiceUser,
  normalizeTaxId,
  parseKdvMap,
  sendArchiveInvoice,
  splitKdv,
} from './e-arsiv.js';

const ENV = {
  NILVERA_API_KEY: 'test-key',
  EARSIV_KDV: 'egitim:20, ozel_ders:20, deneme:20',
  EARSIV_BASLANGIC: '2026-12-19T00:00:00+03:00',
};

function order(over = {}) {
  return {
    id: 'o1',
    source_system: 'ozel_ders',
    source_id: 'abc',
    order_number: 'OVDZ1797607102370IQQCZ544',
    customer_name: 'Serap Zeyrek',
    customer_phone: '+90 532 111 22 33',
    customer_email: 'veli@example.com',
    product_summary: 'LGS Deneme Paketi',
    product_category: 'deneme',
    amount_kurus: 500000,
    payment_status: 'paid',
    payment_provider: 'ziraat',
    order_placed_at: '2026-12-19T09:00:00Z',
    paid_at: '2026-12-19T09:05:00Z',
    metadata: {},
    invoice_status: null,
    invoice_attempts: 0,
    ...over,
  };
}

test('özellik: anahtar, KDV ve başlangıç tarihi yoksa kapalı', () => {
  assert.equal(eArsivConfig({}).enabled, false);
  assert.equal(eArsivConfig({ ...ENV, NILVERA_API_KEY: '' }).enabled, false);
  assert.equal(eArsivConfig({ ...ENV, EARSIV_KDV: '' }).enabled, false);
  assert.equal(eArsivConfig({ ...ENV, EARSIV_BASLANGIC: '' }).enabled, false);
  const cfg = eArsivConfig(ENV);
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.live, false);
  assert.equal(cfg.baseUrl, 'https://apitest.nilvera.com');
  assert.equal(eArsivConfig({ ...ENV, NILVERA_ENV: 'live' }).baseUrl, 'https://api.nilvera.com');
});

test('KDV haritası: 0 ve geçersiz oranlar alınmaz', () => {
  assert.deepEqual(parseKdvMap('egitim:20,kitap:0,x:abc, ozel_ders : 10'), { egitim: 20, ozel_ders: 10 });
});

test('TC kimlik / vergi no doğrulama', () => {
  assert.equal(normalizeTaxId('10000000146'), '10000000146'); // geçerli örnek TCKN
  assert.equal(normalizeTaxId('12345678901'), null); // algoritmaya uymuyor
  assert.equal(normalizeTaxId('643 085 2095'), '6430852095'); // VKN
  assert.equal(normalizeTaxId(''), null);
});

test('5.000 TL %20 KDV: matrah + KDV tutara kuruşu kuruşuna eşit', () => {
  const r = splitKdv(5000, 20);
  assert.deepEqual(r, { total: 5000, net: 4166.67, kdv: 833.33 });
  for (const t of [3500, 1999.9, 0.01, 12345.67]) {
    const s = splitKdv(t, 20);
    assert.equal(Math.round((s.net + s.kdv) * 100), Math.round(t * 100));
  }
});

test('uygunluk: ödenmemiş, eski, ayarsız kategori, kesilmiş faturalanmaz', () => {
  const cfg = eArsivConfig(ENV);
  assert.equal(invoiceEligibility(order(), cfg).ok, true);
  assert.equal(invoiceEligibility(order({ payment_status: 'pending' }), cfg).reason, 'not_paid');
  assert.equal(invoiceEligibility(order({ paid_at: '2026-12-18T15:28:02Z' }), cfg).reason, 'before_start');
  assert.equal(invoiceEligibility(order({ product_category: 'kitap' }), cfg).reason, 'category_not_configured');
  assert.equal(invoiceEligibility(order({ invoice_status: 'issued' }), cfg).reason, 'done');
  assert.equal(invoiceEligibility(order({ invoice_status: 'manual' }), cfg).reason, 'done');
  assert.equal(invoiceEligibility(order({ amount_kurus: 0 }), cfg).reason, 'no_amount');
  assert.equal(invoiceEligibility(order({ customer_name: '' }), cfg).reason, 'no_customer_name');
  assert.equal(invoiceEligibility(order(), eArsivConfig({})).reason, 'disabled');
});

test('alıcı: TC yoksa 11111111111, fatura bilgisi teslimat adresinden önce gelir', () => {
  const b = billingFromOrder(order({ city: 'Ankara', district: 'Çankaya' }));
  assert.equal(b.taxId, '11111111111');
  assert.equal(b.taxIdGiven, false);
  assert.equal(b.city, 'Ankara');
  assert.equal(b.phone, '5321112233');
  const b2 = billingFromOrder(order({ city: 'Ankara', metadata: { billing: { tax_id: '10000000146', city: 'Batman', district: 'Merkez' } } }));
  assert.equal(b2.taxId, '10000000146');
  assert.equal(b2.city, 'Batman');
  assert.equal(b2.isCompany, false);
  assert.equal(billingFromOrder(order({ metadata: { billing: { tax_id: '6430852095' } } })).isCompany, true);
});

test('Nilvera modeli: internet satışı, KDV toplamları, sipariş referansı', () => {
  const cfg = eArsivConfig({ ...ENV, EARSIV_SERI: 'OVD' });
  const uuid = invoiceUuidFor(order());
  const m = buildArchiveInvoice(order(), cfg, { uuid, rate: 20, now: new Date('2026-12-19T10:00:00Z') });
  const info = m.ArchiveInvoice.InvoiceInfo;
  assert.equal(info.UUID, uuid);
  assert.equal(info.InvoiceType, 'SATIS');
  assert.equal(info.SalesPlatform, 'INTERNET');
  assert.equal(info.SendType, 'ELEKTRONIK');
  assert.equal(info.InvoiceSerieOrNumber, 'OVD');
  assert.equal(info.PayableAmount, 5000);
  assert.equal(info.LineExtensionAmount, 4166.67);
  assert.equal(info.KdvTotal, 833.33);
  assert.equal(info.GeneralKDV20Total, 833.33);
  assert.equal(info.InternetInfo.PaymentAgentName, 'Ziraat Bankası Sanal POS');
  assert.equal(info.OrderReference.Value, 'OVDZ1797607102370IQQCZ544');
  assert.equal(info.IssueDate, '2026-12-19T13:00:00.000+03:00');
  const line = m.ArchiveInvoice.InvoiceLines[0];
  assert.equal(line.Price, 4166.67);
  assert.equal(line.KDVPercent, 20);
  assert.equal(line.Quantity, 1);
  assert.equal(m.ArchiveInvoice.CustomerInfo.TaxNumber, '11111111111');
  assert.equal(m.ArchiveInvoice.CompanyInfo.TaxNumber, '6430852095');
});

test('aynı sipariş hep aynı UUID → tekrar denemede mükerrer fatura yok', () => {
  const a = invoiceUuidFor(order());
  assert.equal(a, invoiceUuidFor(order()));
  assert.notEqual(a, invoiceUuidFor(order({ source_id: 'other' })));
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(invoiceUuidFor(order({ invoice_uuid: 'kept' })), 'kept');
});

function fakeFetch(status, body) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  impl.calls = calls;
  return impl;
}

test('gönderim: başarı, mükerrer (409) ve veri hatası', async () => {
  const cfg = eArsivConfig(ENV);
  const model = buildArchiveInvoice(order(), cfg, { uuid: invoiceUuidFor(order()), rate: 20 });

  const ok = fakeFetch(200, { UUID: 'u-1', InvoiceNumber: 'OVD2026000000001' });
  const r1 = await sendArchiveInvoice(cfg, model, { fetchImpl: ok });
  assert.deepEqual(r1, { ok: true, uuid: 'u-1', number: 'OVD2026000000001' });
  assert.equal(ok.calls[0].url, 'https://apitest.nilvera.com/earchive/Send/Model');
  assert.equal(ok.calls[0].init.headers.Authorization, 'Bearer test-key');

  const dup = await sendArchiveInvoice(cfg, model, { fetchImpl: fakeFetch(409, { Message: 'exists' }) });
  assert.equal(dup.ok, true);
  assert.equal(dup.duplicate, true);

  const bad = await sendArchiveInvoice(cfg, model, { fetchImpl: fakeFetch(422, { Message: 'Alıcı adı zorunlu' }) });
  assert.equal(bad.ok, false);
  assert.equal(bad.retryable, false);
  assert.match(bad.error, /422.*Alıcı adı zorunlu/);

  const down = await sendArchiveInvoice(cfg, model, { fetchImpl: fakeFetch(503, 'down') });
  assert.equal(down.retryable, true);
});

test('e-Fatura mükellef sorgusu: 404=değil, dolu liste=mükellef, hata=bilinmiyor', async () => {
  const cfg = eArsivConfig(ENV);
  assert.equal(await isEInvoiceUser(cfg, '6430852095', { fetchImpl: fakeFetch(404, '') }), false);
  assert.equal(await isEInvoiceUser(cfg, '6430852095', { fetchImpl: fakeFetch(200, [{ TaxNumber: '6430852095' }]) }), true);
  assert.equal(await isEInvoiceUser(cfg, '6430852095', { fetchImpl: fakeFetch(200, []) }), false);
  assert.equal(await isEInvoiceUser(cfg, '6430852095', { fetchImpl: fakeFetch(500, 'x') }), null);
});
