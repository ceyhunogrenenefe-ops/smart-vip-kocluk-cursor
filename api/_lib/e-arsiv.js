/**
 * Otomatik e-Arşiv fatura (Nilvera özel entegratör).
 *
 * «Web Sitesinden Gelen Siparişler» (crm_website_orders) tablosunda ödemesi alınmış
 * siparişler için Nilvera üzerinden e-Arşiv fatura keser; sonucu aynı satıra yazar.
 *
 * Güvenli varsayılanlar:
 *  - NILVERA_API_KEY veya EARSIV_KDV tanımlı değilse hiçbir şey yapmaz (özellik kapalı).
 *  - Yalnız EARSIV_BASLANGIC tarihinden sonra ödenen siparişler faturalanır
 *    (eski, elle kesilmiş siparişlere ikinci fatura kesilmez).
 *  - Yalnız EARSIV_KDV'de oranı yazılı kategoriler faturalanır (ör. "egitim:20,ozel_ders:20").
 *  - Her siparişin UUID'si ilk denemede sabitlenir; tekrar denemede aynı UUID gider,
 *    Nilvera aynı faturayı ikinci kez kesmez (409 → «kesildi» sayılır).
 *  - Alıcı 10 haneli vergi no verdiyse ve e-Fatura mükellefiyse e-Arşiv kesilmez,
 *    «manual» olarak işaretlenir (muhasebe e-Fatura keser).
 *  - Hata fırlatmaz; ödeme / sipariş akışını asla bozmaz.
 */
import crypto from 'node:crypto';
import { supabaseAdmin } from './supabase-admin.js';

export const ORDERS_TABLE = 'crm_website_orders';
export const MAX_ATTEMPTS = 6;
const STUCK_SENDING_MS = 10 * 60 * 1000;
const HTTP_TIMEOUT_MS = 15000;
const DEFAULT_TCKN = '11111111111';

export const E_ARSIV_SETUP_SQL = `
ALTER TABLE public.crm_website_orders
  ADD COLUMN IF NOT EXISTS invoice_status text NULL,
  ADD COLUMN IF NOT EXISTS invoice_uuid uuid NULL,
  ADD COLUMN IF NOT EXISTS invoice_number text NULL,
  ADD COLUMN IF NOT EXISTS invoice_error text NULL,
  ADD COLUMN IF NOT EXISTS invoice_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS invoice_issued_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS invoice_updated_at timestamptz NULL;
CREATE INDEX IF NOT EXISTS crm_website_orders_invoice_queue_idx
  ON public.crm_website_orders (payment_status, invoice_status, paid_at);
ALTER TABLE public.ozel_ders_talepleri
  ADD COLUMN IF NOT EXISTS billing jsonb NULL;
`.trim();

const PROVIDER_LABELS = {
  paytr: 'PayTR',
  garanti: 'Garanti BBVA Sanal POS',
  ziraat: 'Ziraat Bankası Sanal POS',
  stripe: 'Stripe',
};

// ───────────────────────── yapılandırma ─────────────────────────

/** "egitim:20, ozel_ders:20" → { egitim: 20, ozel_ders: 20 }. 0 ve geçersiz oranlar alınmaz. */
export function parseKdvMap(raw) {
  const out = {};
  for (const part of String(raw || '').split(',')) {
    const [k, v] = part.split(':').map((s) => String(s || '').trim());
    const rate = Number(String(v || '').replace(',', '.'));
    if (k && Number.isFinite(rate) && rate > 0 && rate < 100) out[k.toLowerCase()] = rate;
  }
  return out;
}

export function eArsivConfig(env = process.env) {
  const apiKey = String(env.NILVERA_API_KEY || '').trim();
  const kdv = parseKdvMap(env.EARSIV_KDV);
  const startRaw = String(env.EARSIV_BASLANGIC || '').trim();
  const start = startRaw ? new Date(startRaw) : null;
  const enabled = Boolean(apiKey && Object.keys(kdv).length > 0 && start && !Number.isNaN(start.getTime()));
  const live = String(env.NILVERA_ENV || 'test').trim().toLowerCase() === 'live';
  return {
    enabled,
    apiKey,
    live,
    baseUrl: live ? 'https://api.nilvera.com' : 'https://apitest.nilvera.com',
    kdv,
    start: enabled ? start : null,
    serie: String(env.EARSIV_SERI || '').trim() || null,
    lineName: String(env.EARSIV_HIZMET_ADI || '').trim() || null,
    company: {
      TaxNumber: String(env.EARSIV_SATICI_VKN || '6430852095').trim(),
      Name: String(env.EARSIV_SATICI_UNVAN || 'ONLİNE VIP DERSHANECİLİK EĞİTİM VE DANIŞMANLIK HİZMETLERİ LİMİTED ŞİRKETİ').trim(),
      TaxOffice: String(env.EARSIV_SATICI_VD || 'BATMAN').trim(),
      Address: String(env.EARSIV_SATICI_ADRES || 'GÜLTEPE MAH. 5400 SK. BEYAZ KENT SİTESİ A BLOK NO: 8 A İÇ KAPI NO: 26').trim(),
      District: String(env.EARSIV_SATICI_ILCE || 'MERKEZ').trim(),
      City: String(env.EARSIV_SATICI_IL || 'BATMAN').trim(),
      Country: 'Türkiye',
      Phone: String(env.EARSIV_SATICI_TEL || '08503034014').trim(),
      Mail: String(env.EARSIV_SATICI_EPOSTA || 'info@onlinevipdershane.com').trim(),
      WebSite: 'https://onlinevipdershane.com',
    },
  };
}

// ───────────────────────── yardımcılar ─────────────────────────

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/** TCKN (11 hane, algoritma) ya da VKN (10 hane) ise temiz hali; değilse null. */
export function normalizeTaxId(raw) {
  const s = String(raw || '').replace(/\D/g, '');
  if (s.length === 10) return s;
  if (s.length === 11 && s[0] !== '0') {
    const d = s.split('').map(Number);
    const c10 = ((d[0] + d[2] + d[4] + d[6] + d[8]) * 7 - (d[1] + d[3] + d[5] + d[7])) % 10;
    const c11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
    if ((c10 + 10) % 10 === d[9] && c11 === d[10]) return s;
  }
  return null;
}

/** KDV dahil tutardan matrah ve KDV (kuruşa yuvarlı, toplamı tutara tam eşit). */
export function splitKdv(totalTl, rate) {
  const total = round2(totalTl);
  const kdv = round2(total - total / (1 + rate / 100));
  return { total, net: round2(total - kdv), kdv };
}

/** Siparişten alıcı fatura bilgileri (metadata.billing öncelikli, sonra teslimat adresi). */
export function billingFromOrder(order) {
  const b = (order && order.metadata && order.metadata.billing) || {};
  const pick = (...vals) => vals.map((v) => String(v || '').trim()).find(Boolean) || '';
  const taxId = normalizeTaxId(b.tax_id);
  const name = pick(b.name, order.customer_name).slice(0, 200);
  const city = pick(b.city, order.city);
  const district = pick(b.district, order.district);
  const address = pick(b.address, order.address_line1, [district, city].filter(Boolean).join(' / '));
  return {
    taxId: taxId || DEFAULT_TCKN,
    taxIdGiven: !!taxId,
    isCompany: !!taxId && taxId.length === 10,
    name,
    taxOffice: pick(b.tax_office),
    address: address || 'Türkiye',
    district: district || 'Merkez',
    city: city || 'Türkiye',
    phone: String(order.customer_phone || '').replace(/\D/g, '').slice(-10),
    mail: pick(b.email, order.customer_email),
  };
}

/** Faturaya uygun mu? { ok, reason } */
export function invoiceEligibility(order, cfg) {
  if (!cfg.enabled) return { ok: false, reason: 'disabled' };
  if (!order || order.payment_status !== 'paid') return { ok: false, reason: 'not_paid' };
  if (['issued', 'manual', 'skipped'].includes(order.invoice_status)) return { ok: false, reason: 'done' };
  const amount = Number(order.amount_kurus) || 0;
  if (amount <= 0) return { ok: false, reason: 'no_amount' };
  const paidAt = order.paid_at ? new Date(order.paid_at) : null;
  if (!paidAt || Number.isNaN(paidAt.getTime()) || paidAt < cfg.start) return { ok: false, reason: 'before_start' };
  const rate = cfg.kdv[String(order.product_category || '').toLowerCase()];
  if (!rate) return { ok: false, reason: 'category_not_configured' };
  if (!String(order.customer_name || '').trim() && !(order.metadata && order.metadata.billing && order.metadata.billing.name)) {
    return { ok: false, reason: 'no_customer_name' };
  }
  return { ok: true, rate };
}

function turkeyIso(date = new Date()) {
  // Nilvera IssueDate: Türkiye saatiyle (UTC+3) ISO
  const t = new Date(date.getTime() + 3 * 3600 * 1000);
  return t.toISOString().replace('Z', '+03:00');
}

/** Nilvera /earchive/Send/Model gövdesi (saf fonksiyon, test edilir). */
export function buildArchiveInvoice(order, cfg, { uuid, rate, now = new Date() }) {
  const buyer = billingFromOrder(order);
  const { total, net, kdv } = splitKdv((Number(order.amount_kurus) || 0) / 100, rate);
  const provider = PROVIDER_LABELS[String(order.payment_provider || '').toLowerCase()] || 'Sanal POS';
  const paidAt = order.paid_at ? new Date(order.paid_at) : now;
  const lineName = (cfg.lineName ? `${cfg.lineName} – ${order.product_summary || ''}` : order.product_summary || 'Online eğitim hizmeti')
    .replace(/\s+–\s*$/, '')
    .slice(0, 250);

  const info = {
    UUID: uuid,
    InvoiceType: 'SATIS',
    IssueDate: turkeyIso(now),
    CurrencyCode: 'TRY',
    SalesPlatform: 'INTERNET',
    SendType: 'ELEKTRONIK',
    InternetInfo: {
      WebSite: 'https://onlinevipdershane.com',
      PaymentMethod: 'KREDIKARTI/BANKAKARTI',
      PaymentAgentName: provider,
      PaymentDate: turkeyIso(paidAt),
    },
    OrderReference: order.order_number ? { Value: String(order.order_number), IssueDate: turkeyIso(new Date(order.order_placed_at || paidAt)) } : undefined,
    LineExtensionAmount: net,
    KdvTotal: kdv,
    PayableAmount: total,
  };
  const kdvKey = { 1: 'GeneralKDV1Total', 8: 'GeneralKDV8Total', 10: 'GeneralKDV10Total', 18: 'GeneralKDV18Total', 20: 'GeneralKDV20Total' }[rate];
  if (kdvKey) info[kdvKey] = kdv;
  if (cfg.serie) info.InvoiceSerieOrNumber = cfg.serie;
  if (!info.OrderReference) delete info.OrderReference;

  const customer = {
    TaxNumber: buyer.taxId,
    Name: buyer.name,
    Address: buyer.address,
    District: buyer.district,
    City: buyer.city,
    Country: 'Türkiye',
  };
  if (buyer.taxOffice) customer.TaxOffice = buyer.taxOffice;
  if (buyer.phone) customer.Phone = buyer.phone;
  if (buyer.mail) customer.Mail = buyer.mail;

  return {
    ArchiveInvoice: {
      InvoiceInfo: info,
      CompanyInfo: cfg.company,
      CustomerInfo: customer,
      InvoiceLines: [
        {
          Index: '1',
          SellerCode: String(order.order_number || '').slice(0, 60) || undefined,
          Name: lineName,
          Quantity: 1,
          UnitType: 'C62',
          Price: net,
          KDVPercent: rate,
          KDVTotal: kdv,
        },
      ],
      Notes: [
        `Sipariş No: ${order.order_number || order.id}`,
        `Ödeme: ${provider} ile kredi/banka kartı`,
        'Yalnız ' + total.toLocaleString('tr-TR', { minimumFractionDigits: 2 }) + ' TL',
      ],
    },
  };
}

/** Sipariş için sabit UUID (aynı sipariş → hep aynı UUID; Nilvera mükerrer kesmez). */
export function invoiceUuidFor(order) {
  if (order.invoice_uuid) return order.invoice_uuid;
  const h = crypto.createHash('sha256').update(`onlinevipdershane:e-arsiv:${order.source_system}:${order.source_id}`).digest('hex');
  // RFC 4122 v4 biçimi (rastgele değil, deterministik)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// ───────────────────────── Nilvera HTTP ─────────────────────────

async function nilveraFetch(cfg, path, { method = 'GET', body, fetchImpl = fetch } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), HTTP_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${cfg.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function readError(res) {
  const text = await res.text().catch(() => '');
  try {
    const j = JSON.parse(text);
    const parts = [j.Message, j.message, j.title, j.detail]
      .concat(Array.isArray(j.Errors) ? j.Errors.map((e) => e.Description || e.Message || JSON.stringify(e)) : [])
      .concat(j.errors && typeof j.errors === 'object' ? Object.values(j.errors).flat() : []);
    const msg = parts.filter(Boolean).join(' · ');
    if (msg) return `HTTP ${res.status}: ${msg}`.slice(0, 900);
  } catch {
    /* düz metin */
  }
  return `HTTP ${res.status}: ${text.slice(0, 800)}`;
}

/** 10 haneli VKN e-Fatura mükellefi mi? (true / false / null=bilinmiyor) */
export async function isEInvoiceUser(cfg, taxId, opts = {}) {
  const res = await nilveraFetch(cfg, `/general/GlobalCompany/Check/TaxNumber/${encodeURIComponent(taxId)}?globalUserType=Invoice`, opts);
  if (res.status === 404) return false;
  if (!res.ok) return null;
  const j = await res.json().catch(() => null);
  return Array.isArray(j) ? j.length > 0 : null;
}

export async function sendArchiveInvoice(cfg, model, opts = {}) {
  const res = await nilveraFetch(cfg, '/earchive/Send/Model', { method: 'POST', body: model, ...opts });
  if (res.ok) {
    const j = await res.json().catch(() => ({}));
    return { ok: true, uuid: j.UUID || model.ArchiveInvoice.InvoiceInfo.UUID, number: j.InvoiceNumber || null };
  }
  if (res.status === 409) return { ok: true, duplicate: true, uuid: model.ArchiveInvoice.InvoiceInfo.UUID, number: null };
  return { ok: false, status: res.status, error: await readError(res), retryable: res.status >= 500 || res.status === 429 };
}

export async function fetchInvoicePdf(cfg, uuid, opts = {}) {
  const res = await nilveraFetch(cfg, `/earchive/Invoices/${encodeURIComponent(uuid)}/pdf`, opts);
  if (!res.ok) throw new Error(await readError(res));
  const type = res.headers.get('content-type') || '';
  const buf = Buffer.from(await res.arrayBuffer());
  if (type.includes('pdf') || buf.slice(0, 4).toString() === '%PDF') return buf;
  // Bazı sürümler PDF'i base64 metin (JSON string) olarak döndürür
  const txt = buf.toString('utf8').trim().replace(/^"|"$/g, '');
  return Buffer.from(txt, 'base64');
}

// ───────────────────────── iş akışı ─────────────────────────

const ORDER_COLUMNS =
  'id, source_system, source_id, order_number, customer_name, customer_phone, customer_email, address_line1, district, city, product_summary, product_category, amount_kurus, payment_status, payment_provider, order_placed_at, paid_at, metadata, invoice_status, invoice_uuid, invoice_number, invoice_attempts, invoice_updated_at';

async function patchOrder(id, patch) {
  const { error } = await supabaseAdmin
    .from(ORDERS_TABLE)
    .update({ ...patch, invoice_updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) console.warn('[e-arsiv] durum yazılamadı', id, error.message);
}

/**
 * Tek bir siparişi faturalar. Hiç hata fırlatmaz.
 * @returns {Promise<{status:string, number?:string, error?:string, reason?:string}>}
 */
export async function issueInvoiceForOrder(orderId, { cfg = eArsivConfig(), fetchImpl } = {}) {
  try {
    if (!cfg.enabled) return { status: 'disabled' };
    const { data: order, error } = await supabaseAdmin.from(ORDERS_TABLE).select(ORDER_COLUMNS).eq('id', orderId).maybeSingle();
    if (error) throw error;
    if (!order) return { status: 'not_found' };

    const elig = invoiceEligibility(order, cfg);
    if (!elig.ok) {
      // Veri eksikliği kendiliğinden düzelmez: kuyrukta dönüp durmasın, elle kesilsin
      const manualMsg = {
        no_amount: 'Sipariş tutarı yok; fatura elle kesilmeli.',
        no_customer_name: 'Alıcı adı yok; fatura elle kesilmeli.',
      }[elig.reason];
      if (manualMsg) await patchOrder(order.id, { invoice_status: 'manual', invoice_error: manualMsg });
      return { status: manualMsg ? 'manual' : 'skipped', reason: elig.reason };
    }
    if (order.invoice_status === 'sending') {
      const since = Date.now() - new Date(order.invoice_updated_at || 0).getTime();
      if (since < STUCK_SENDING_MS) return { status: 'skipped', reason: 'in_progress' };
    }
    const attempts = Number(order.invoice_attempts) || 0;
    if (attempts >= MAX_ATTEMPTS) return { status: 'skipped', reason: 'max_attempts' };

    // Sahiplen: aynı anda iki işlem aynı siparişi kesmesin (iyimser kilit)
    const uuid = invoiceUuidFor(order);
    const { data: claimed, error: cErr } = await supabaseAdmin
      .from(ORDERS_TABLE)
      .update({
        invoice_status: 'sending',
        invoice_uuid: uuid,
        invoice_attempts: attempts + 1,
        invoice_updated_at: new Date().toISOString(),
      })
      .eq('id', order.id)
      .eq('invoice_attempts', attempts)
      .select('id');
    if (cErr) throw cErr;
    if (!claimed || !claimed.length) return { status: 'skipped', reason: 'claimed_elsewhere' };

    const buyer = billingFromOrder(order);
    if (buyer.isCompany) {
      const eInv = await isEInvoiceUser(cfg, buyer.taxId, { fetchImpl });
      if (eInv === true) {
        const msg = 'Alıcı e-Fatura mükellefi: e-Arşiv değil e-Fatura kesilmeli (muhasebeden elle).';
        await patchOrder(order.id, { invoice_status: 'manual', invoice_error: msg });
        return { status: 'manual', error: msg };
      }
      if (eInv === null) {
        await patchOrder(order.id, { invoice_status: 'failed', invoice_error: 'e-Fatura mükellef sorgusu yapılamadı; tekrar denenecek.' });
        return { status: 'failed', error: 'taxpayer_check_failed' };
      }
    }

    const model = buildArchiveInvoice(order, cfg, { uuid, rate: elig.rate });
    const out = await sendArchiveInvoice(cfg, model, { fetchImpl });
    if (out.ok) {
      await patchOrder(order.id, {
        invoice_status: 'issued',
        invoice_uuid: out.uuid,
        invoice_number: out.number || order.invoice_number || null,
        invoice_error: out.duplicate ? 'Nilvera bu faturanın daha önce kesildiğini bildirdi.' : null,
        invoice_issued_at: new Date().toISOString(),
      });
      return { status: 'issued', number: out.number };
    }
    const final = !out.retryable && attempts + 1 >= 2; // veri hatası: bir kez daha dene, sonra elle
    await patchOrder(order.id, { invoice_status: final ? 'manual' : 'failed', invoice_error: out.error });
    console.warn('[e-arsiv] fatura kesilemedi', order.order_number, out.error);
    return { status: final ? 'manual' : 'failed', error: out.error };
  } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 900);
    console.warn('[e-arsiv] beklenmeyen hata', orderId, msg);
    if (/column .*invoice_|invoice_status/.test(msg)) return { status: 'schema_missing', error: msg };
    await patchOrder(orderId, { invoice_status: 'failed', invoice_error: msg }).catch(() => {});
    return { status: 'failed', error: msg };
  }
}

/** Kaynak kaydı (ör. ozel_ders + id) üzerinden faturala. */
export async function issueInvoiceForSource(sourceSystem, sourceId, opts = {}) {
  const cfg = opts.cfg || eArsivConfig();
  if (!cfg.enabled) return { status: 'disabled' };
  try {
    const { data, error } = await supabaseAdmin
      .from(ORDERS_TABLE)
      .select('id')
      .eq('source_system', sourceSystem)
      .eq('source_id', String(sourceId))
      .maybeSingle();
    if (error) throw error;
    if (!data) return { status: 'not_found' };
    return issueInvoiceForOrder(data.id, { ...opts, cfg });
  } catch (e) {
    console.warn('[e-arsiv] kaynak bulunamadı', sourceSystem, sourceId, e && e.message);
    return { status: 'failed', error: String((e && e.message) || e) };
  }
}

/** Cron: faturası kesilmemiş ödenmiş siparişleri sırayla dener. */
export async function processPendingInvoices({ limit = 15, cfg = eArsivConfig(), fetchImpl } = {}) {
  if (!cfg.enabled) return { enabled: false, processed: 0 };
  const { data, error } = await supabaseAdmin
    .from(ORDERS_TABLE)
    .select('id, invoice_status')
    .eq('payment_status', 'paid')
    .in('product_category', Object.keys(cfg.kdv))
    .gte('paid_at', cfg.start.toISOString())
    .or('invoice_status.is.null,invoice_status.eq.failed,invoice_status.eq.sending')
    .lt('invoice_attempts', MAX_ATTEMPTS)
    .order('paid_at', { ascending: true })
    .limit(limit);
  if (error) throw error;
  const summary = { enabled: true, live: cfg.live, processed: 0, issued: 0, failed: 0, manual: 0, skipped: 0 };
  for (const row of data || []) {
    const r = await issueInvoiceForOrder(row.id, { cfg, fetchImpl });
    summary.processed += 1;
    if (r.status === 'issued') summary.issued += 1;
    else if (r.status === 'failed') summary.failed += 1;
    else if (r.status === 'manual') summary.manual += 1;
    else summary.skipped += 1;
  }
  return summary;
}
