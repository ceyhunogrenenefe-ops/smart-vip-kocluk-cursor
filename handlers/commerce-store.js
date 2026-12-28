/**
 * /api/commerce-store — Öğrenci/veli kitap mağazası (public katalog + kişisel sepet/atamalar)
 *
 * Kimlik doğrulama: çoğu GET operasyonu için opsiyonel (public katalog),
 * sepet ve atamalar için requireAuth zorunlu.
 *
 * Operasyonlar:
 *  catalog.list          — onaylı teklifleri sayfa bazlı listele
 *  catalog.get           — kitap slug/id ile detay + teklifler
 *  catalog.packages      — aktif paketleri listele
 *  catalog.package       — paket slug/id detay (public, veli linki)
 *  catalog.buy_now       — girişsiz tek paket/kitap → odeme/kitap token
 *  catalog.collections   — 8. sınıf VIP / Paraf / Deneme grupları (geriye dönük)
 *  catalog.browse        — sınıf → kategori → kitap (süper admin store_browse)
 *  catalog.assigned      — öğrenciye atanmış kitaplar
 *  catalog.settings      — genel mağaza ayarları (kargo eşiği vs)
 *  staff.roster          — sınıf/öğrenci listesi (öğretmen/koç/admin)
 *  staff.assign          — sınıfa veya kişiye kitap öner/ata
 *  staff.gift_order      — öğrenciye HEDİYE tek kitap/paket (admin / CRM temsilcisi; ödemesiz, satıcıya düşer)
 *  staff.gift_cart       — sepetteki TÜM ürünleri tek hediye siparişi olarak gönderir (aynı yetki)
 *  staff.orders          — koç/öğretmen kapsamındaki öğrenci mağaza siparişleri
 *  staff.orders_delete   — kapsam içi siparişleri tek/toplu sil
 *  staff.package_create  — sınıf paketi oluştur
 *  staff.package_update  — paket adı / kademe / fiyat
 *  staff.package_delete  — paketi sil (soft)
 *  staff.package_items_set — paket kitaplarını değiştir
 *  deployMarker: coach-kitap-orders-2026-09-10
 *  cart.get              — mevcut sepeti getir
 *  cart.add              — sepete ürün ekle
 *  cart.update           — adet güncelle
 *  cart.remove           — sepetten çıkar
 *  cart.clear            — sepeti boşalt
 *  cart.apply_coupon     — kupon uygula
 *  cart.checkout_prepare — pending sipariş + odeme/kitap token
 *  cart.checkout_iban    — IBAN havale + dekont; ödemeyi tamamla
 *  checkout.resolve      — token ile sipariş özeti (site)
 *  checkout.update_customer — veli/adres (site, token)
 *  checkout.apply_coupon — ödeme sayfasında kupon (token, giriş yok)
 *  checkout.pay          — PayTR/Garanti başlat (odeme/kitap)
 *  order.paid            — ödeme callback webhook (site)
 *  assignment.own        — "Bu kitap bende var" (purchase yapmadan atama)
 *
 */

import { requireAuth } from '../api/_lib/auth.js';
import {
  iletisimKumeleri,
  misafirSiparisleriSuz,
  siparisleriBirlestir
} from '../api/_lib/magaza-misafir-siparis.js';
import { actorRoleSet } from '../api/_lib/actor-roles.js';
import { buildCatalogListRows, filterCatalogListRows } from '../api/_lib/commerce-store-catalog.js';
import {
  assignmentSourceFromRoles,
  buildAssignmentInserts,
  buildPackageUpdatePatch,
  normalizeAssignmentType,
  resolvePackagePriceKurus,
  sumUniqueBookOfferPrices,
  slugifyPackageName,
  staffCanManageStore,
  staffStudentScopeFilter,
  uniqueIds
} from '../api/_lib/commerce-store-staff.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import {
  assertWebhookSecret,
  isCommercePaymentRef,
  orderIdFromPaymentRef,
  paymentRefFromOrderId,
  signCheckoutToken,
  verifyCheckoutToken,
} from '../api/_lib/commerce-checkout-token.js';
import {
  customerFieldsFromCheckoutBody,
  decorateOrderNumberForCouponWidget,
  normalizeCommerceCheckoutOp,
  wantsCheckoutPayment,
} from '../api/_lib/commerce-checkout-op.js';
import { startCommerceProviderPayment } from '../api/_lib/commerce-checkout-pay.js';
import { COMMERCE_DEFAULT_SETTINGS } from '../api/_lib/commerce-constants.js';
import {
  decorateOrderWithIbanReceipt,
  formatIbanDisplay,
  parseIbanReceipt,
  resolveIbanAccount,
} from '../api/_lib/commerce-iban.js';
import { listLgs8Collections } from '../api/_lib/commerce-lgs8-seed.js';
import { assignedCatalogIfNoStudent, commerceStoreHttpStatus } from '../api/_lib/commerce-store-http.js';
import {
  packageContentsFromRows,
  snapshotPackageTitle
} from '../api/_lib/commerce-package-contents.js';
import {
  checkoutRequiresShipping,
  parseShippingFromBody,
  resolveCheckoutShipping,
  shippingInsertRow,
  shippingIsComplete
} from '../api/_lib/commerce-shipping-address.js';
import { canonicalBookSeries, classKeyMatchesLevels, listStoreBrowse, publicStoreBrowseNav } from '../api/_lib/commerce-store-browse.js';
import { notifyVendorWhatsAppForPaidOrder } from '../api/_lib/commerce-vendor-order-notify.js';
import {
  extractSinifFromNotes,
  isMultiClassBook,
  normalizeOrderSinif,
  withSinifTag,
} from '../api/_lib/commerce-order-sinif.js';
import { queueCrmWebsiteOrderSync, syncCommerceOrderById } from '../api/_lib/crm-website-orders.js';
import {
  canSendGift,
  giftStaffOpAllowed,
  giftRecipientFromBody,
  giftStudentNameFromNotes,
  isGiftOrder,
  GIFT_COUPON_CODE,
  GIFT_PROVIDER,
  giftLineFromBody,
  giftOrderNotes,
} from '../api/_lib/commerce-gift.js';
import {
  isSiteClubOrder,
  SITE_CLUB_COUPON_CODE,
  SITE_CLUB_PROVIDER,
  siteClubOrderNotes,
  siteClubRef,
} from '../api/_lib/commerce-site-deneme.js';
import { computeCouponDiscount } from '../api/_lib/commerce-coupon-discount.js';
import { applyCors, handleCorsPreflight } from '../api/_lib/cors-mobile.js';

function err(res, status, message) {
  return res.status(status).json({ error: message });
}

function sanitizeInt(v, fallback = 0) {
  const n = parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function parseBody(req) {
  const raw = req.body;
  if (raw == null) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return raw;
}

function bookMatchesSearch(book, search) {
  if (!search) return true;
  const q = String(search).trim().toLowerCase();
  if (!q) return true;
  const hay = [book.title, book.author, book.publisher].filter(Boolean).join(' ').toLowerCase();
  return hay.includes(q);
}

async function fetchBooksByIds(bookIds) {
  const ids = [...new Set((bookIds ?? []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin
    .from('commerce_books')
    .select('id, slug, title, author, publisher, subject, class_levels, exam_types, cover_image_url, page_count, is_catalog_active, metadata')
    .in('id', ids)
    .is('deleted_at', null);
  if (error) throw error;
  return new Map((data ?? []).map((b) => [b.id, b]));
}

async function fetchVendorsByIds(vendorIds) {
  const ids = [...new Set((vendorIds ?? []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin
    .from('commerce_vendors')
    .select('id, name')
    .in('id', ids);
  if (error) throw error;
  return new Map((data ?? []).map((v) => [v.id, v]));
}

function mergeOfferRows(offers, bookMap, vendorMap) {
  return (offers ?? [])
    .map((offer) => {
      const commerce_books = bookMap.get(offer.book_id) ?? null;
      if (!commerce_books) return null;
      const commerce_vendors = vendorMap.get(offer.vendor_id) ?? { id: offer.vendor_id, name: 'Satıcı' };
      const { book_id, vendor_id, ...rest } = offer;
      return { ...rest, commerce_books, commerce_vendors };
    })
    .filter(Boolean);
}

// ─────────────────────────────────────────────
// Katalog
// ─────────────────────────────────────────────
async function handleCatalog(op, body, actor) {
  if (op === 'catalog.settings') {
    const { data, error } = await supabaseAdmin
      .from('commerce_settings')
      .select('free_shipping_threshold_kurus, default_shipping_kurus, commerce_mode, student_store_enabled, meta')
      .is('institution_id', null)
      .maybeSingle();
    if (error) throw error;
    const store_browse = publicStoreBrowseNav(data?.meta?.store_browse);
    const iban_payment = resolveIbanAccount(data);
    const settings = {
      free_shipping_threshold_kurus: data?.free_shipping_threshold_kurus ?? COMMERCE_DEFAULT_SETTINGS.free_shipping_threshold_kurus,
      default_shipping_kurus: data?.default_shipping_kurus ?? COMMERCE_DEFAULT_SETTINGS.default_shipping_kurus,
      commerce_mode: data?.commerce_mode ?? COMMERCE_DEFAULT_SETTINGS.commerce_mode,
      student_store_enabled: data?.student_store_enabled ?? COMMERCE_DEFAULT_SETTINGS.student_store_enabled,
      iban_payment,
    };
    return {
      ok: true,
      settings,
      store_browse,
      deployMarker: 'kitap-iban-teslimat-2026-09-01',
    };
  }

  if (op === 'catalog.list') {
    const limit = Math.min(sanitizeInt(body.limit, 48), 200);
    const offset = sanitizeInt(body.offset, 0);
    const { data: books, error } = await supabaseAdmin
      .from('commerce_books')
      .select(`
        id, slug, title, author, publisher, subject, class_levels, exam_types,
        cover_image_url, page_count, metadata, is_catalog_active, created_at, deleted_at
      `)
      .eq('is_catalog_active', true)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .range(0, 499);
    if (error) throw error;
    const bookIds = (books ?? []).map((b) => b.id);
    let rawOffers = [];
    if (bookIds.length) {
      const { data: offerRows, error: offerErr } = await supabaseAdmin
        .from('commerce_vendor_offers')
        .select(`
          id, book_id, vendor_id, price_kurus, compare_at_price_kurus, stock_quantity, shipping_days,
          is_featured, is_bestseller, is_new_arrival, teacher_recommended, required_for_classes,
          status, deleted_at
        `)
        .in('book_id', bookIds)
        .is('deleted_at', null);
      if (offerErr) throw offerErr;
      rawOffers = offerRows ?? [];
    }
    const vendorMap = await fetchVendorsByIds(rawOffers.map((o) => o.vendor_id));
    const offersByBook = new Map();
    for (const offer of rawOffers) {
      const list = offersByBook.get(offer.book_id) || [];
      list.push({
        ...offer,
        commerce_vendors: vendorMap.get(offer.vendor_id) || { id: offer.vendor_id, name: 'Satıcı' }
      });
      offersByBook.set(offer.book_id, list);
    }
    const decorated = (books ?? []).map((b) => ({
      ...b,
      commerce_vendor_offers: offersByBook.get(b.id) || []
    }));
    const filtered = filterCatalogListRows(buildCatalogListRows(decorated), {
      search: body.search,
      subject: body.subject,
      publisher: body.publisher,
      class_level: body.class_level,
      series: body.series,
      teacher_recommended: body.teacher_recommended,
      is_featured: body.is_featured,
      is_bestseller: body.is_bestseller,
      is_new_arrival: body.is_new_arrival,
      price_min: body.price_min,
      price_max: body.price_max,
      sort: body.sort
    });
    return {
      ok: true,
      offers: filtered.slice(offset, offset + limit),
      total: filtered.length,
      deployMarker: 'kitap-package-autosum-2026-08-29'
    };
  }

  if (op === 'catalog.get') {
    const { id, slug } = body;
    if (!id && !slug) throw new Error('id veya slug gerekli');

    let bookQuery = supabaseAdmin
      .from('commerce_books')
      .select('*')
      .is('deleted_at', null);
    if (slug) bookQuery = bookQuery.eq('slug', slug);
    else bookQuery = bookQuery.eq('id', id);

    const { data: book, error: bookErr } = await bookQuery.single();
    if (bookErr) throw bookErr;

    const { data: rawOffers, error: offerErr } = await supabaseAdmin
      .from('commerce_vendor_offers')
      .select(`
        id, price_kurus, compare_at_price_kurus, stock_quantity, shipping_days,
        is_featured, teacher_recommended, status, vendor_id
      `)
      .eq('book_id', book.id)
      .eq('status', 'approved')
      .is('deleted_at', null)
      .gt('stock_quantity', 0);
    if (offerErr) throw offerErr;

    const vendorMap = await fetchVendorsByIds((rawOffers ?? []).map((o) => o.vendor_id));
    const commerce_vendor_offers = (rawOffers ?? [])
      .map((o) => {
        const commerce_vendors = vendorMap.get(o.vendor_id);
        if (!commerce_vendors) return null;
        const { vendor_id, ...rest } = o;
        return { ...rest, commerce_vendors };
      })
      .filter(Boolean);

    return { ok: true, book: { ...book, commerce_vendor_offers } };
  }

  if (op === 'catalog.packages') {
    const { data: packages, error } = await supabaseAdmin
      .from('commerce_book_packages')
      .select(`
        id, name, slug, description, class_level, program,
        price_kurus, compare_at_price_kurus, cover_image_url, sort_order
      `)
      .eq('is_active', true)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true });
    if (error) throw error;

    const pkgList = packages ?? [];
    if (!pkgList.length) return { ok: true, packages: [] };

    const pkgIds = pkgList.map((p) => p.id);
    const { data: items, error: itemsErr } = await supabaseAdmin
      .from('commerce_book_package_items')
      .select('id, package_id, quantity, is_required, sort_order, book_id, vendor_offer_id')
      .in('package_id', pkgIds)
      .order('sort_order', { ascending: true });
    if (itemsErr) throw itemsErr;

    const bookMap = await fetchBooksByIds((items ?? []).map((i) => i.book_id));
    const offerIds = (items ?? []).map((i) => i.vendor_offer_id).filter(Boolean);
    let offerMap = new Map();
    if (offerIds.length) {
      const { data: offerRows, error: offerErr } = await supabaseAdmin
        .from('commerce_vendor_offers')
        .select('id, price_kurus, stock_quantity, status')
        .in('id', offerIds);
      if (offerErr) throw offerErr;
      offerMap = new Map((offerRows ?? []).map((o) => [o.id, o]));
    }

    const itemsByPackage = new Map();
    for (const item of items ?? []) {
      const list = itemsByPackage.get(item.package_id) ?? [];
      list.push({
        ...item,
        commerce_books: bookMap.get(item.book_id) ?? null,
        commerce_vendor_offers: item.vendor_offer_id ? (offerMap.get(item.vendor_offer_id) ?? null) : null,
      });
      itemsByPackage.set(item.package_id, list);
    }

    let result = pkgList.map((pkg) => ({
      ...pkg,
      commerce_book_package_items: itemsByPackage.get(pkg.id) ?? [],
    }));

    if (body.class_level) {
      result = result.filter((p) => !p.class_level || classKeyMatchesLevels(body.class_level, [p.class_level]));
    }

    return { ok: true, packages: result };
  }

  if (op === 'catalog.package') {
    const slug = String(body.slug || '').trim();
    const id = String(body.id || '').trim();
    if (!slug && !id) throw new Error('slug veya id gerekli');
    let q = supabaseAdmin
      .from('commerce_book_packages')
      .select(`
        id, name, slug, description, class_level, program,
        price_kurus, compare_at_price_kurus, cover_image_url, sort_order
      `)
      .eq('is_active', true)
      .is('deleted_at', null)
      .limit(1);
    q = slug ? q.eq('slug', slug) : q.eq('id', id);
    const { data: pkg, error } = await q.maybeSingle();
    if (error) throw error;
    if (!pkg) throw new Error('Paket bulunamadı');

    const { data: items, error: itemsErr } = await supabaseAdmin
      .from('commerce_book_package_items')
      .select('id, package_id, quantity, is_required, sort_order, book_id, vendor_offer_id')
      .eq('package_id', pkg.id)
      .order('sort_order', { ascending: true });
    if (itemsErr) throw itemsErr;

    const bookMap = await fetchBooksByIds((items ?? []).map((i) => i.book_id));
    const offerIds = (items ?? []).map((i) => i.vendor_offer_id).filter(Boolean);
    let offerMap = new Map();
    if (offerIds.length) {
      const { data: offerRows, error: offerErr } = await supabaseAdmin
        .from('commerce_vendor_offers')
        .select('id, price_kurus, stock_quantity, status')
        .in('id', offerIds);
      if (offerErr) throw offerErr;
      offerMap = new Map((offerRows ?? []).map((o) => [o.id, o]));
    }

    const commerce_book_package_items = (items ?? []).map((item) => ({
      ...item,
      commerce_books: bookMap.get(item.book_id) ?? null,
      commerce_vendor_offers: item.vendor_offer_id ? (offerMap.get(item.vendor_offer_id) ?? null) : null,
    }));

    return { ok: true, package: { ...pkg, commerce_book_package_items } };
  }

  if (op === 'catalog.buy_now') {
    const settings = await loadCommerceSettings();
    if (settings.student_store_enabled === false) throw new Error('Kitap mağazası şu an kapalı');

    const packageId = String(body.package_id || '').trim();
    const offerId = String(body.vendor_offer_id || '').trim();
    const quantity = Math.max(1, Math.min(20, Math.round(Number(body.quantity) || 1)));
    if (!packageId && !offerId) throw new Error('package_id veya vendor_offer_id gerekli');

    const guestItems = packageId
      ? [{ vendor_offer_id: null, package_id: packageId, quantity, title_snapshot: 'Paket' }]
      : [{ vendor_offer_id: offerId, package_id: null, quantity, title_snapshot: 'Kitap' }];

    return prepareCheckout(body, actor, { guestItems });
  }

  if (op === 'catalog.collections') {
    const collections = await listLgs8Collections();
    return { ok: true, collections };
  }

  if (op === 'catalog.browse') {
    const browse = await listStoreBrowse();
    return { ok: true, ...browse, deployMarker: 'kitap-iban-teslimat-2026-09-01' };
  }

  if (op === 'catalog.assigned') {
    if (!actor?.sub || actor.sub === 'anonymous') throw new Error('Giriş gerekli');
    const studentId = actor.student_id ?? body.student_id;
    const empty = assignedCatalogIfNoStudent(studentId);
    if (empty) return empty;

    const { data: rows, error } = await supabaseAdmin
      .from('commerce_student_book_assignments')
      .select('id, assignment_type, source, status, due_date, notes, book_id, vendor_offer_id, created_at')
      .eq('student_id', studentId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false });
    if (error) throw error;

    const bookMap = await fetchBooksByIds((rows ?? []).map((r) => r.book_id));
    const offerIds = (rows ?? []).map((r) => r.vendor_offer_id).filter(Boolean);
    let offerMap = new Map();
    if (offerIds.length) {
      const { data: offerRows, error: offerErr } = await supabaseAdmin
        .from('commerce_vendor_offers')
        .select('id, price_kurus, stock_quantity, status')
        .in('id', offerIds);
      if (offerErr) throw offerErr;
      offerMap = new Map((offerRows ?? []).map((o) => [o.id, o]));
    }

    const assignments = (rows ?? []).map((row) => {
      const { book_id, vendor_offer_id, ...rest } = row;
      return {
        ...rest,
        commerce_books: bookMap.get(book_id) ?? null,
        commerce_vendor_offers: vendor_offer_id ? (offerMap.get(vendor_offer_id) ?? null) : null,
      };
    });

    return { ok: true, assignments };
  }

  throw new Error(`Bilinmeyen operasyon: ${op}`);
}

// ─────────────────────────────────────────────
// Sepet
// ─────────────────────────────────────────────
async function getOrCreateCart(userId) {
  const { data: existing } = await supabaseAdmin
    .from('commerce_carts')
    .select('id')
    .eq('user_id', userId)
    .maybeSingle();
  if (existing) return existing.id;
  const { data, error } = await supabaseAdmin
    .from('commerce_carts')
    .insert({ user_id: userId })
    .select('id')
    .single();
  if (error) throw error;
  return data.id;
}

async function enrichCart(cartId) {
  const { data: rows, error } = await supabaseAdmin
    .from('commerce_cart_items')
    .select('id, quantity, price_kurus_snapshot, title_snapshot, vendor_offer_id, package_id')
    .eq('cart_id', cartId);
  if (error) throw error;
  if (!rows?.length) return [];

  const offerIds = rows.map((r) => r.vendor_offer_id).filter(Boolean);
  const packageIds = rows.map((r) => r.package_id).filter(Boolean);

  let offerMap = new Map();
  if (offerIds.length) {
    const { data: offers, error: offerErr } = await supabaseAdmin
      .from('commerce_vendor_offers')
      .select('id, price_kurus, stock_quantity, status, book_id, vendor_id')
      .in('id', offerIds);
    if (offerErr) throw offerErr;

    const bookMap = await fetchBooksByIds((offers ?? []).map((o) => o.book_id));
    const vendorMap = await fetchVendorsByIds((offers ?? []).map((o) => o.vendor_id));

    for (const offer of offers ?? []) {
      const commerce_books = bookMap.get(offer.book_id) ?? null;
      const commerce_vendors = vendorMap.get(offer.vendor_id) ?? null;
      if (!commerce_books || !commerce_vendors) continue;
      const { book_id, vendor_id, ...rest } = offer;
      offerMap.set(offer.id, { ...rest, commerce_books, commerce_vendors });
    }
  }

  let packageMap = new Map();
  if (packageIds.length) {
    const { data: pkgs, error: pkgErr } = await supabaseAdmin
      .from('commerce_book_packages')
      .select('id, name, slug, price_kurus, cover_image_url')
      .in('id', packageIds);
    if (pkgErr) throw pkgErr;
    packageMap = new Map((pkgs ?? []).map((p) => [p.id, p]));
  }

  return rows.map((row) => ({
    ...row,
    commerce_vendor_offers: row.vendor_offer_id ? (offerMap.get(row.vendor_offer_id) ?? null) : null,
    commerce_book_packages: row.package_id ? (packageMap.get(row.package_id) ?? null) : null,
  }));
}

async function lookupActiveCoupon(code) {
  const now = new Date().toISOString();
  const { data: coupon } = await supabaseAdmin
    .from('commerce_coupons')
    .select('*')
    .eq('code', String(code || '').toUpperCase().trim())
    .eq('is_active', true)
    .is('deleted_at', null)
    .maybeSingle();
  if (!coupon) return { ok: false, error: 'Kupon bulunamadı veya geçersiz' };
  if (coupon.ends_at && coupon.ends_at < now) return { ok: false, error: 'Kuponun süresi dolmuş' };
  if (coupon.starts_at && coupon.starts_at > now) return { ok: false, error: 'Kupon henüz aktif değil' };
  if (coupon.usage_limit && coupon.usage_count >= coupon.usage_limit) return { ok: false, error: 'Kupon kullanım limiti dolmuş' };
  return {
    ok: true,
    coupon: {
      id: coupon.id,
      code: coupon.code,
      discount_type: coupon.discount_type,
      discount_value: coupon.discount_value,
      max_discount_kurus: coupon.max_discount_kurus,
      min_order_kurus: coupon.min_order_kurus,
    },
  };
}

async function handleCart(op, body, actor) {
  if (!actor?.sub || actor.sub === 'anonymous') throw new Error('Sepet için giriş gerekli');
  const userId = actor.sub;

  if (op === 'cart.get') {
    const cartId = await getOrCreateCart(userId);
    const items = await enrichCart(cartId);
    const enriched = items.map((item) => {
      const offer = item.commerce_vendor_offers;
      const priceChanged = offer && offer.price_kurus !== item.price_kurus_snapshot;
      const outOfStock = offer && (offer.status !== 'approved' || offer.stock_quantity < item.quantity);
      return { ...item, price_changed: priceChanged, out_of_stock: outOfStock };
    });
    const subtotal = enriched.reduce(
      (s, i) => s + (i.commerce_vendor_offers?.price_kurus ?? i.price_kurus_snapshot) * i.quantity,
      0
    );
    return { ok: true, cart_id: cartId, items: enriched, subtotal_kurus: subtotal };
  }

  if (op === 'cart.add') {
    const { vendor_offer_id, package_id, quantity = 1 } = body;
    if (!vendor_offer_id && !package_id) throw new Error('vendor_offer_id veya package_id gerekli');
    const qty = Math.max(1, sanitizeInt(quantity, 1));
    const cartId = await getOrCreateCart(userId);

    if (vendor_offer_id) {
      const { data: offer, error: offerErr } = await supabaseAdmin
        .from('commerce_vendor_offers')
        .select('price_kurus, status, stock_quantity, book_id')
        .eq('id', vendor_offer_id)
        .single();
      if (offerErr) throw offerErr;
      if (!offer || offer.status !== 'approved') throw new Error('Bu teklif artık mevcut değil');
      if (offer.stock_quantity < qty) throw new Error('Yeterli stok yok');

      const { data: book, error: bookErr } = await supabaseAdmin
        .from('commerce_books')
        .select('title, is_catalog_active')
        .eq('id', offer.book_id)
        .is('deleted_at', null)
        .maybeSingle();
      if (bookErr) throw bookErr;
      const priceSnapshot = offer.price_kurus;
      const titleSnapshot = book?.title ?? '';

      const { data: existing } = await supabaseAdmin
        .from('commerce_cart_items')
        .select('id')
        .eq('cart_id', cartId)
        .eq('vendor_offer_id', vendor_offer_id)
        .maybeSingle();
      if (existing) {
        const { error } = await supabaseAdmin
          .from('commerce_cart_items')
          .update({
            quantity: qty,
            price_kurus_snapshot: priceSnapshot,
            title_snapshot: titleSnapshot,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existing.id);
        if (error) throw error;
      } else {
        const { error } = await supabaseAdmin
          .from('commerce_cart_items')
          .insert({
            cart_id: cartId,
            vendor_offer_id,
            quantity: qty,
            price_kurus_snapshot: priceSnapshot,
            title_snapshot: titleSnapshot,
          });
        if (error) throw error;
      }
    }

    if (package_id) {
      const { data: pkg, error: pkgErr } = await supabaseAdmin
        .from('commerce_book_packages')
        .select('price_kurus, name, is_active')
        .eq('id', package_id)
        .single();
      if (pkgErr) throw pkgErr;
      if (!pkg || !pkg.is_active) throw new Error('Bu paket artık mevcut değil');

      const { data: existingPkg } = await supabaseAdmin
        .from('commerce_cart_items')
        .select('id')
        .eq('cart_id', cartId)
        .eq('package_id', package_id)
        .maybeSingle();
      if (existingPkg) {
        const { error } = await supabaseAdmin
          .from('commerce_cart_items')
          .update({
            quantity: 1,
            price_kurus_snapshot: pkg.price_kurus,
            title_snapshot: pkg.name,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingPkg.id);
        if (error) throw error;
      } else {
        const { error } = await supabaseAdmin
          .from('commerce_cart_items')
          .insert({
            cart_id: cartId,
            package_id,
            quantity: 1,
            price_kurus_snapshot: pkg.price_kurus,
            title_snapshot: pkg.name,
          });
        if (error) throw error;
      }
    }

    await supabaseAdmin.from('commerce_carts').update({ updated_at: new Date().toISOString() }).eq('id', cartId);
    const items = await enrichCart(cartId);
    return { ok: true, items };
  }

  if (op === 'cart.update') {
    const { item_id, quantity } = body;
    if (!item_id) throw new Error('item_id gerekli');
    const qty = Math.max(1, sanitizeInt(quantity, 1));
    const cartId = await getOrCreateCart(userId);
    const { error } = await supabaseAdmin
      .from('commerce_cart_items')
      .update({ quantity: qty, updated_at: new Date().toISOString() })
      .eq('id', item_id)
      .eq('cart_id', cartId);
    if (error) throw error;
    const items = await enrichCart(cartId);
    return { ok: true, items };
  }

  if (op === 'cart.remove') {
    const { item_id } = body;
    if (!item_id) throw new Error('item_id gerekli');
    const cartId = await getOrCreateCart(userId);
    const { error } = await supabaseAdmin
      .from('commerce_cart_items')
      .delete()
      .eq('id', item_id)
      .eq('cart_id', cartId);
    if (error) throw error;
    const items = await enrichCart(cartId);
    return { ok: true, items };
  }

  if (op === 'cart.clear') {
    const cartId = await getOrCreateCart(userId);
    await supabaseAdmin.from('commerce_cart_items').delete().eq('cart_id', cartId);
    return { ok: true, items: [] };
  }

  if (op === 'cart.apply_coupon') {
    const { code } = body;
    if (!code) throw new Error('Kupon kodu gerekli');
    return lookupActiveCoupon(code);
  }

  if (op === 'cart.checkout_prepare') {
    return prepareCheckout(body, actor);
  }

  if (op === 'cart.checkout_iban') {
    return checkoutIban(body, actor);
  }

  throw new Error(`Bilinmeyen operasyon: ${op}`);
}

async function loadCommerceSettings() {
  const { data } = await supabaseAdmin
    .from('commerce_settings')
    .select('*')
    .is('institution_id', null)
    .maybeSingle();
  return { ...COMMERCE_DEFAULT_SETTINGS, ...(data || {}) };
}

async function nextOrderNumber(prefix) {
  const p = String(prefix || 'VIP-KTP').toUpperCase();
  const { data, error } = await supabaseAdmin.rpc('commerce_next_order_number', { p_prefix: p });
  if (!error && data) return String(data);
  // Fallback: sayaç RPC yoksa
  const year = new Date().getFullYear();
  const { count } = await supabaseAdmin
    .from('commerce_orders')
    .select('id', { count: 'exact', head: true })
    .like('order_number', `${p}-${year}-%`);
  const seq = String((count || 0) + 1).padStart(6, '0');
  return `${p}-${year}-${seq}`;
}

async function upsertShippingAddress(orderId, ship) {
  await supabaseAdmin.from('commerce_order_addresses').delete().eq('order_id', orderId).eq('address_type', 'shipping');
  const { error } = await supabaseAdmin.from('commerce_order_addresses').insert(shippingInsertRow(orderId, ship));
  if (error) throw error;
}

async function loadShippingAddress(orderId) {
  const { data } = await supabaseAdmin
    .from('commerce_order_addresses')
    .select('*')
    .eq('order_id', orderId)
    .eq('address_type', 'shipping')
    .maybeSingle();
  return data || null;
}

async function prepareCheckout(body, actor, opts = {}) {
  const guestItems = Array.isArray(opts.guestItems) ? opts.guestItems : null;
  const userId = actor?.sub && actor.sub !== 'anonymous' ? actor.sub : null;
  if (!userId && !guestItems?.length) throw new Error('Ödeme için giriş gerekli');

  let items;
  if (guestItems?.length) {
    items = guestItems;
  } else {
    const cartId = await getOrCreateCart(userId);
    items = await enrichCart(cartId);
  }
  if (!items.length) throw new Error('Sepet boş');

  const settings = await loadCommerceSettings();
  if (settings.student_store_enabled === false) throw new Error('Kitap mağazası şu an kapalı');
  // Kart: teslimat /odeme/kitap'ta. IBAN: sepetten biter, adres zorunlu.
  const ship = resolveCheckoutShipping(body, {
    required: checkoutRequiresShipping(opts),
    requireEmail: opts.requireEmail !== false
  });

  const lines = [];
  const multiClassTitles = [];
  for (const item of items) {
    if (item.vendor_offer_id) {
      const { data: offer, error } = await supabaseAdmin
        .from('commerce_vendor_offers')
        .select(`
          id, vendor_id, book_id, price_kurus, compare_at_price_kurus, stock_quantity, status,
          commerce_books(id, title, isbn, class_levels),
          commerce_vendors(id, name, commission_rate)
        `)
        .eq('id', item.vendor_offer_id)
        .single();
      if (error || !offer || offer.status !== 'approved') {
        throw new Error(`"${item.title_snapshot || 'Ürün'}" artık satışta değil`);
      }
      if (offer.stock_quantity < item.quantity) {
        throw new Error(`"${offer.commerce_books?.title || item.title_snapshot}" için yeterli stok yok`);
      }
      if (isMultiClassBook(offer.commerce_books?.class_levels)) {
        multiClassTitles.push(offer.commerce_books?.title || item.title_snapshot || 'Ürün');
      }
      lines.push({
        vendor_offer_id: offer.id,
        book_id: offer.book_id,
        package_id: null,
        vendor_id: offer.vendor_id,
        title_snapshot: offer.commerce_books?.title || item.title_snapshot || 'Kitap',
        isbn_snapshot: offer.commerce_books?.isbn || null,
        quantity: item.quantity,
        unit_price_kurus: offer.price_kurus,
        compare_at_price_kurus: offer.compare_at_price_kurus,
        line_total_kurus: offer.price_kurus * item.quantity,
        commission_rate: Number(offer.commerce_vendors?.commission_rate ?? settings.default_commission_rate),
      });
      continue;
    }

    if (item.package_id) {
      const { data: pkg, error } = await supabaseAdmin
        .from('commerce_book_packages')
        .select(`
          id, name, price_kurus, is_active,
          commerce_book_package_items(
            quantity, sort_order, book_id, vendor_offer_id,
            commerce_books(id, title, isbn, author),
            commerce_vendor_offers(id, vendor_id, price_kurus, stock_quantity, status, commerce_vendors(commission_rate))
          )
        `)
        .eq('id', item.package_id)
        .single();
      if (error || !pkg || !pkg.is_active) throw new Error(`"${item.title_snapshot || 'Paket'}" artık mevcut değil`);
      const pkgItems = pkg.commerce_book_package_items || [];
      const cartQty = Math.max(1, Number(item.quantity) || 1);
      const contents = packageContentsFromRows(pkgItems, cartQty);
      if (!contents.length) throw new Error('Paket içeriği eksik');
      const first = pkgItems.find((pi) => {
        const off = Array.isArray(pi.commerce_vendor_offers) ? pi.commerce_vendor_offers[0] : pi.commerce_vendor_offers;
        return off?.status === 'approved';
      }) || pkgItems[0];
      if (!first?.commerce_books?.id && !first?.book_id) throw new Error('Paket içeriği eksik');
      for (const pi of pkgItems) {
        const off = Array.isArray(pi.commerce_vendor_offers) ? pi.commerce_vendor_offers[0] : pi.commerce_vendor_offers;
        const need = Math.max(1, Number(pi.quantity) || 1) * cartQty;
        const bookTitle = pi.commerce_books?.title || 'kitap';
        if (off && off.status !== 'approved') {
          throw new Error(`"${pkg.name}" paketinde "${bookTitle}" satışta değil`);
        }
        if (off && Number(off.stock_quantity) < need) {
          throw new Error(`"${pkg.name}" paketinde stok yetersiz: ${bookTitle}`);
        }
      }
      const offer = Array.isArray(first.commerce_vendor_offers)
        ? first.commerce_vendor_offers[0]
        : first.commerce_vendor_offers;
      const firstBook = Array.isArray(first.commerce_books) ? first.commerce_books[0] : first.commerce_books;
      lines.push({
        vendor_offer_id: offer?.id || first.vendor_offer_id || null,
        book_id: firstBook?.id || first.book_id,
        package_id: pkg.id,
        vendor_id: offer?.vendor_id,
        title_snapshot: snapshotPackageTitle(pkg.name, contents),
        isbn_snapshot: contents.map((c) => c.isbn).filter(Boolean).join(', ') || firstBook?.isbn || null,
        quantity: cartQty,
        unit_price_kurus: pkg.price_kurus,
        compare_at_price_kurus: null,
        line_total_kurus: pkg.price_kurus * cartQty,
        commission_rate: Number(offer?.commerce_vendors?.commission_rate ?? settings.default_commission_rate),
      });
      if (!lines[lines.length - 1].vendor_id) throw new Error('Paket satıcı bilgisi eksik');
    }
  }

  if (!lines.length) throw new Error('Sepette ödenebilir ürün yok');

  const subtotal = lines.reduce((s, l) => s + l.line_total_kurus, 0);
  let couponId = null;
  let couponCode = null;
  let discount = 0;
  const code = String(body.coupon_code || '').trim().toUpperCase();
  if (code) {
    const couponRes = await lookupActiveCoupon(code);
    if (!couponRes.ok || !couponRes.coupon) throw new Error(couponRes.error || 'Geçersiz kupon');
    const c = couponRes.coupon;
    if (subtotal < c.min_order_kurus) {
      throw new Error(`Bu kupon için minimum sipariş tutarı yetersiz`);
    }
    discount = computeCouponDiscount(c, subtotal);
    couponId = c.id;
    couponCode = c.code;
  }

  let shipping = settings.default_shipping_kurus || 0;
  if (settings.free_shipping_threshold_kurus > 0 && subtotal >= settings.free_shipping_threshold_kurus) {
    shipping = 0;
  }
  const total = Math.max(0, subtotal + shipping - discount);
  if (total < 100) throw new Error('Ödeme tutarı geçersiz');

  const orderNumber = await nextOrderNumber(settings.order_number_prefix);
  const studentId = actor?.student_id || body.student_id || null;
  let institutionId = actor?.institution_id || null;
  let studentClassLevel = '';
  if (studentId) {
    const { data: st } = await supabaseAdmin
      .from('students')
      .select('institution_id, class_level')
      .eq('id', studentId)
      .maybeSingle();
    if (!institutionId) institutionId = st?.institution_id || null;
    studentClassLevel = String(st?.class_level || '').trim();
  }
  // Satıcıya hangi sınıfın gönderileceği: alıcının seçimi, yoksa öğrenci kartı.
  // Çok sınıflı üründe (5-6-7 deneme, 9-10 paketi) sınıf seçilmeden sipariş açılmaz.
  const chosenSinif = normalizeOrderSinif(body.student_class ?? body.class_level ?? body.sinif)
    || normalizeOrderSinif(studentClassLevel);
  if (!chosenSinif && multiClassTitles.length) {
    throw new Error(
      `"${multiClassTitles[0]}" birden fazla sınıf içeriyor. Satıcıya doğru sınıfın gitmesi için öğrencinin sınıfını seçin.`
    );
  }

  const { data: order, error: orderErr } = await supabaseAdmin
    .from('commerce_orders')
    .insert({
      order_number: orderNumber,
      institution_id: institutionId,
      user_id: userId,
      student_id: studentId,
      status: 'pending_payment',
      commerce_mode: settings.commerce_mode || 'reseller',
      subtotal_kurus: subtotal,
      discount_kurus: discount,
      shipping_kurus: shipping,
      total_kurus: total,
      currency: 'TRY',
      coupon_id: couponId,
      coupon_code: couponCode,
      payment_status: 'pending',
      ...(opts.orderPatch || {}),
      customer_name: ship?.full_name || null,
      customer_email: ship?.email || null,
      customer_phone: ship?.phone || null,
      notes: withSinifTag((opts.orderPatch && opts.orderPatch.notes) || ship?.notes || null, chosenSinif),
    })
    .select('id, order_number, total_kurus, subtotal_kurus, shipping_kurus, discount_kurus')
    .single();
  if (orderErr) throw orderErr;
  if (ship) await upsertShippingAddress(order.id, ship);

  const byVendor = new Map();
  for (const line of lines) {
    if (!byVendor.has(line.vendor_id)) byVendor.set(line.vendor_id, []);
    byVendor.get(line.vendor_id).push(line);
  }

  const vendorOrderIds = new Map();
  for (const [vendorId, vLines] of byVendor.entries()) {
    const vSub = vLines.reduce((s, l) => s + l.line_total_kurus, 0);
    const rate = vLines[0].commission_rate || settings.default_commission_rate || 15;
    const commission = Math.round((vSub * rate) / 100);
    const { data: vo, error: voErr } = await supabaseAdmin
      .from('commerce_vendor_orders')
      .insert({
        order_id: order.id,
        vendor_id: vendorId,
        status: 'pending',
        subtotal_kurus: vSub,
        commission_kurus: commission,
        vendor_net_kurus: Math.max(0, vSub - commission),
        shipping_kurus: 0,
      })
      .select('id')
      .single();
    if (voErr) throw voErr;
    vendorOrderIds.set(vendorId, vo.id);
  }

  const itemRows = lines.map((l) => ({
    order_id: order.id,
    vendor_order_id: vendorOrderIds.get(l.vendor_id) || null,
    vendor_offer_id: l.vendor_offer_id,
    book_id: l.book_id,
    package_id: l.package_id,
    vendor_id: l.vendor_id,
    title_snapshot: l.title_snapshot,
    isbn_snapshot: l.isbn_snapshot,
    quantity: l.quantity,
    unit_price_kurus: l.unit_price_kurus,
    compare_at_price_kurus: l.compare_at_price_kurus,
    line_total_kurus: l.line_total_kurus,
  }));
  const { error: itemsErr } = await supabaseAdmin.from('commerce_order_items').insert(itemRows);
  if (itemsErr) throw itemsErr;

  const paymentRef = paymentRefFromOrderId(order.id);
  const provider = String(opts.provider || 'paytr').toLowerCase();
  await supabaseAdmin.from('commerce_payments').insert({
    order_id: order.id,
    provider,
    provider_order_id: paymentRef,
    amount_kurus: total,
    status: 'pending',
    idempotency_key: `prep-${order.id}`,
  });

  if (opts.skipRedirect) {
    return {
      ok: true,
      payment_ref: paymentRef,
      order_id: order.id,
      order_number: order.order_number,
      total_kurus: order.total_kurus,
      subtotal_kurus: order.subtotal_kurus,
      shipping_kurus: order.shipping_kurus,
      discount_kurus: order.discount_kurus,
      user_id: userId,
    };
  }

  const token = signCheckoutToken({
    orderId: order.id,
    orderNumber: order.order_number,
    totalKurus: order.total_kurus,
    userId,
  });

  const checkoutBase =
    String(process.env.COMMERCE_CHECKOUT_URL || process.env.SITE_CHECKOUT_URL || '').trim() ||
    'https://onlinevipdershane.com/odeme/kitap';

  return {
    ok: true,
    token,
    payment_ref: paymentRef,
    order_id: order.id,
    order_number: order.order_number,
    total_kurus: order.total_kurus,
    subtotal_kurus: order.subtotal_kurus,
    shipping_kurus: order.shipping_kurus,
    discount_kurus: order.discount_kurus,
    checkout_url: `${checkoutBase.replace(/\/$/, '')}?token=${encodeURIComponent(token)}`,
  };
}

async function uploadIbanReceipt(orderId, receipt) {
  const path = `receipts/${orderId}/dekont-${Date.now()}.${receipt.ext}`;
  const { error: upErr } = await supabaseAdmin.storage
    .from('commerce-vendor-assets')
    .upload(path, receipt.buffer, { contentType: receipt.mime, upsert: true, cacheControl: '31536000' });
  if (upErr) throw new Error(`Dekont yüklenemedi: ${upErr.message}`);
  const { data: pub } = supabaseAdmin.storage.from('commerce-vendor-assets').getPublicUrl(path);
  const url = pub?.publicUrl;
  if (!url) throw new Error('Dekont adresi alınamadı');
  return { url, path };
}

async function fulfillPaidOrder(order, { provider = 'paytr', ref = null, raw = null } = {}) {
  if (order.payment_status === 'paid') {
    return { ok: true, already_paid: true, order_id: order.id, order_number: order.order_number };
  }
  const now = new Date().toISOString();
  const patch = {
    status: 'paid',
    payment_status: 'paid',
    paid_at: now,
    updated_at: now,
  };
  if (provider === 'garanti') patch.garanti_order_id = ref;
  if (raw?.order_notes) patch.notes = raw.order_notes;

  const { error: upErr } = await supabaseAdmin.from('commerce_orders').update(patch).eq('id', order.id);
  if (upErr) throw upErr;

  await supabaseAdmin
    .from('commerce_payments')
    .update({
      status: 'paid',
      provider,
      provider_order_id: ref || null,
      paid_at: now,
      updated_at: now,
      raw_response: raw || null,
    })
    .eq('order_id', order.id);

  const { data: orderItems } = await supabaseAdmin
    .from('commerce_order_items')
    .select('vendor_offer_id, quantity')
    .eq('order_id', order.id);
  for (const it of orderItems || []) {
    if (!it.vendor_offer_id) continue;
    const { data: offer } = await supabaseAdmin
      .from('commerce_vendor_offers')
      .select('stock_quantity')
      .eq('id', it.vendor_offer_id)
      .maybeSingle();
    if (!offer) continue;
    const next = Math.max(0, (offer.stock_quantity || 0) - it.quantity);
    await supabaseAdmin
      .from('commerce_vendor_offers')
      .update({ stock_quantity: next, updated_at: now })
      .eq('id', it.vendor_offer_id);
  }

  if (order.user_id) {
    const { data: cart } = await supabaseAdmin
      .from('commerce_carts')
      .select('id')
      .eq('user_id', order.user_id)
      .maybeSingle();
    if (cart?.id) await supabaseAdmin.from('commerce_cart_items').delete().eq('cart_id', cart.id);
  }

  await supabaseAdmin
    .from('commerce_vendor_orders')
    .update({ updated_at: now })
    .eq('order_id', order.id)
    .eq('status', 'pending');
  // Satıcı «Yeni» listesinde görsün diye VO'yu confirmed'a çekmiyoruz.
  // Kabul = satıcı Accept.

  let vendor_whatsapp = null;
  try {
    vendor_whatsapp = await notifyVendorWhatsAppForPaidOrder(order.id, { paymentMethod: provider });
  } catch (e) {
    console.warn('[commerce-store] vendor whatsapp failed', e?.message || e);
    vendor_whatsapp = { ok: false, error: e?.message || 'whatsapp_failed' };
  }

  queueCrmWebsiteOrderSync(() => syncCommerceOrderById(order.id));

  return { ok: true, order_id: order.id, order_number: order.order_number, vendor_whatsapp };
}

async function checkoutIban(body, actor) {
  const settings = await loadCommerceSettings();
  const account = resolveIbanAccount(settings);
  if (!account.enabled) throw new Error('IBAN ile ödeme şu an kapalı');
  const receipt = parseIbanReceipt(body);

  const shipPreview = resolveCheckoutShipping(body, { required: true, requireEmail: true });
  const notes = shipPreview.notes
    ? `IBAN havale · ${account.holder} · ${formatIbanDisplay(account.iban)} · dekont yüklendi · ${shipPreview.notes}`
    : `IBAN havale · ${account.holder} · ${formatIbanDisplay(account.iban)} · dekont yüklendi`;
  const prepared = await prepareCheckout(body, actor, {
    provider: 'iban',
    requireShipping: true,
    skipRedirect: true,
    orderPatch: {
      notes,
    },
  });

  let uploaded;
  try {
    uploaded = await uploadIbanReceipt(prepared.order_id, receipt);
  } catch (e) {
    const now = new Date().toISOString();
    await supabaseAdmin
      .from('commerce_orders')
      .update({ status: 'cancelled', payment_status: 'failed', cancelled_at: now, updated_at: now })
      .eq('id', prepared.order_id);
    throw e;
  }

  const paid = await fulfillPaidOrder(
    {
      id: prepared.order_id,
      user_id: prepared.user_id,
      payment_status: 'pending',
      order_number: prepared.order_number,
    },
    {
      provider: 'iban',
      ref: prepared.payment_ref,
      raw: {
        method: 'iban',
        holder: account.holder,
        iban: account.iban,
        note: account.note,
        receipt_url: uploaded.url,
        receipt_path: uploaded.path,
        order_notes: notes,
      },
    }
  );

  return {
    ok: true,
    payment_method: 'iban',
    order_id: prepared.order_id,
    order_number: prepared.order_number,
    total_kurus: prepared.total_kurus,
    receipt_url: uploaded.url,
    iban_payment: account,
    already_paid: paid.already_paid || false,
  };
}

async function loadOrderSummary(orderId) {
  const { data: order, error } = await supabaseAdmin
    .from('commerce_orders')
    .select(
      `
      id, order_number, status, payment_status, total_kurus, subtotal_kurus, shipping_kurus, discount_kurus,
      coupon_code, customer_name, customer_email, customer_phone,
      commerce_order_items(id, title_snapshot, quantity, unit_price_kurus, line_total_kurus)
    `
    )
    .eq('id', orderId)
    .single();
  if (error || !order) throw new Error('Sipariş bulunamadı');
  return order;
}

function orderPublic(order, extra = {}) {
  return {
    id: order.id,
    order_number: order.order_number,
    payment_ref: paymentRefFromOrderId(order.id),
    status: order.status,
    payment_status: order.payment_status,
    total_kurus: order.total_kurus,
    subtotal_kurus: order.subtotal_kurus,
    shipping_kurus: order.shipping_kurus,
    discount_kurus: order.discount_kurus,
    coupon_code: order.coupon_code,
    customer_name: order.customer_name,
    customer_email: order.customer_email,
    customer_phone: order.customer_phone,
    items: order.commerce_order_items || [],
    ...extra,
  };
}

async function applyCheckoutCustomer(body, orderId) {
  const fields = customerFieldsFromCheckoutBody(body);
  const ship = parseShippingFromBody(body);
  const name = ship.full_name || fields.name;
  const email = ship.email || fields.email;
  const phone = ship.phone || fields.phone;
  if (!name || name.length < 3) throw new Error('Veli adı soyadı en az 3 karakter olmalıdır.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Geçerli e-posta girin');
  if (phone.replace(/\D/g, '').length < 10) throw new Error('Geçerli telefon girin');

  // /odeme/kitap notu ezerken sepetteki sınıf seçimi (Sınıf: X) kaybolmasın.
  const { data: current } = await supabaseAdmin
    .from('commerce_orders')
    .select('notes')
    .eq('id', orderId)
    .maybeSingle();
  const keptSinif =
    normalizeOrderSinif(body.student_class ?? body.class_level ?? body.sinif) ||
    extractSinifFromNotes(current?.notes);
  const newNotes = withSinifTag(fields.notes || ship.notes || current?.notes || null, keptSinif);

  const { error } = await supabaseAdmin
    .from('commerce_orders')
    .update({
      customer_name: name,
      customer_email: email,
      customer_phone: phone,
      notes: newNotes,
      payment_status: 'processing',
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .eq('status', 'pending_payment');
  if (error) throw error;

  if (shippingIsComplete(ship)) {
    await upsertShippingAddress(orderId, { ...ship, full_name: name, phone });
  } else {
    const existing = await loadShippingAddress(orderId);
    if (!existing) throw new Error('Teslimat adresi gerekli');
  }

  queueCrmWebsiteOrderSync(() => syncCommerceOrderById(orderId));

  return { name, email, phone, notes: newNotes };
}

async function handleCheckout(op, body, req) {
  if (op === 'checkout.resolve') {
    const payload = verifyCheckoutToken(body.token);
    const order = await loadOrderSummary(payload.oid);
    if (order.status !== 'pending_payment' && order.payment_status !== 'pending' && order.payment_status !== 'processing') {
      if (order.payment_status === 'paid') throw new Error('Bu sipariş zaten ödendi');
    }
    if (order.status === 'cancelled' || order.status === 'payment_failed') {
      throw new Error('Sipariş ödeme için uygun değil');
    }
    const pub = orderPublic(order);
    pub.order_number = decorateOrderNumberForCouponWidget(pub.order_number);
    const savedShip = await loadShippingAddress(payload.oid);
    if (savedShip) {
      pub.shipping_address = {
        address_line1: savedShip.address_line1,
        address_line2: savedShip.address_line2,
        district: savedShip.district,
        city: savedShip.city,
        postal_code: savedShip.postal_code,
      };
    }
    return {
      ok: true,
      order: pub,
    };
  }

  if (op === 'checkout.apply_coupon') {
    const payload = verifyCheckoutToken(body.token);
    const rawCode = String(body.coupon_code || body.code || '').trim();
    const order = await loadOrderSummary(payload.oid);
    if (order.status !== 'pending_payment') {
      throw new Error('Kupon yalnızca ödenmemiş siparişe uygulanır');
    }
    let couponId = null;
    let couponCode = null;
    let discount = 0;
    if (rawCode) {
      const couponRes = await lookupActiveCoupon(rawCode);
      if (!couponRes.ok || !couponRes.coupon) throw new Error(couponRes.error || 'Geçersiz kupon');
      const c = couponRes.coupon;
      discount = computeCouponDiscount(c, order.subtotal_kurus);
      if (discount <= 0 && order.subtotal_kurus < Number(c.min_order_kurus || 0)) {
        throw new Error(`Bu kupon için minimum sipariş tutarı yetersiz`);
      }
      couponId = c.id;
      couponCode = c.code;
    }
    const total = Math.max(0, Number(order.subtotal_kurus || 0) + Number(order.shipping_kurus || 0) - discount);
    if (total < 100) throw new Error('İndirim sonrası ödeme tutarı geçersiz');
    const { error: updErr } = await supabaseAdmin
      .from('commerce_orders')
      .update({
        coupon_id: couponId,
        coupon_code: couponCode,
        discount_kurus: discount,
        total_kurus: total,
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id)
      .eq('status', 'pending_payment');
    if (updErr) throw updErr;
    await supabaseAdmin
      .from('commerce_payments')
      .update({ amount_kurus: total, updated_at: new Date().toISOString() })
      .eq('order_id', order.id)
      .in('status', ['pending', 'processing']);
    const refreshed = await loadOrderSummary(order.id);
    return { ok: true, order: orderPublic(refreshed) };
  }

  if (op === 'checkout.update_customer' || op === 'checkout.pay') {
    const payload = verifyCheckoutToken(body.token);
    const saved = await applyCheckoutCustomer(body, payload.oid);
    const order = await loadOrderSummary(payload.oid);
    const base = {
      ok: true,
      payment_ref: paymentRefFromOrderId(order.id),
      order: orderPublic(order, {
        customer_name: saved.name,
        customer_email: saved.email,
        customer_phone: saved.phone,
      }),
    };
    if (!wantsCheckoutPayment(op, body) && op !== 'checkout.pay') return base;
    const pay = await startCommerceProviderPayment(
      req,
      order,
      { name: saved.name, email: saved.email, phone: saved.phone, notes: saved.notes },
      body.provider
    );
    return { ...base, ...pay };
  }

  if (op === 'order.paid') {
    assertWebhookSecret(req);
    const ref = String(body.merchant_oid || body.payment_ref || '').trim();
    let orderId = body.order_id || null;
    if (!orderId && isCommercePaymentRef(ref)) orderId = orderIdFromPaymentRef(ref);
    if (!orderId) throw new Error('Sipariş referansı bulunamadı');

    const { data: order, error } = await supabaseAdmin
      .from('commerce_orders')
      .select('id, user_id, status, payment_status, total_kurus, order_number')
      .eq('id', orderId)
      .single();
    if (error || !order) throw new Error('Sipariş bulunamadı');

    const amount = Number(body.amount_kurus);
    if (Number.isFinite(amount) && amount > 0 && amount !== order.total_kurus) {
      console.warn('[commerce-store] order.paid amount mismatch', amount, order.total_kurus);
    }

    return fulfillPaidOrder(order, {
      provider: String(body.provider || 'paytr').toLowerCase(),
      ref,
      raw: body.raw || null,
    });
  }

  throw new Error(`Bilinmeyen operasyon: ${op}`);
}

async function requireStoreStaff(actor, op) {
  if (!actor?.sub || actor.sub === 'anonymous') throw new Error('Giriş gerekli');
  const roleSet = await actorRoleSet(actor);
  // CRM temsilcisi mağaza personeli değildir; yalnız hediye için gereken işlemlere girer.
  if (!staffCanManageStore(roleSet) && !giftStaffOpAllowed(op, roleSet)) throw new Error('Yetki yok');
  return roleSet;
}

async function resolveAssignableStudentIds(actor, roleSet, body) {
  const explicit = uniqueIds(body.student_ids || (body.student_id ? [body.student_id] : []));
  if (explicit.length) return explicit;
  const classId = String(body.class_id || '').trim();
  const classLevel = String(body.class_level || '').trim();
  const institutionId = actor.institution_id || body.institution_id || null;
  const ids = new Set();

  if (classId) {
    const { data: cs } = await supabaseAdmin
      .from('class_students')
      .select('student_id')
      .eq('class_id', classId);
    for (const row of cs || []) if (row.student_id) ids.add(String(row.student_id));
  }

  if (classLevel && !classId) {
    let q = supabaseAdmin.from('students').select('id, class_level').limit(800);
    if (institutionId) q = q.eq('institution_id', institutionId);
    if (roleSet.has('coach') && actor.coach_id && !roleSet.has('admin') && !roleSet.has('super_admin')) {
      q = q.eq('coach_id', actor.coach_id);
    }
    const { data: rows } = await q;
    for (const row of rows || []) {
      if (classKeyMatchesLevels(classLevel, [row.class_level])) ids.add(String(row.id));
    }
  }

  return [...ids];
}

/**
 * Hediye alacak öğrenci. Kayıtlı öğrenci seçildiyse var olmalı ve (süper admin değilse)
 * gönderenin kurumunda olmalı. Seçilmediyse yazılan ad ile kayıtsız öğrenci olarak devam edilir.
 */
async function loadGiftStudent(body, roleSet, institutionId) {
  const recipient = giftRecipientFromBody(body);
  if (!recipient.student_id) {
    return { id: null, name: recipient.student_name, class_level: null, unregistered: true };
  }
  const studentId = recipient.student_id;
  const { data: student } = await supabaseAdmin
    .from('students')
    .select('id, name, class_level, institution_id')
    .eq('id', studentId)
    .maybeSingle();
  if (!student) throw new Error('Öğrenci bulunamadı');
  if (!roleSet.has('super_admin') && institutionId && student.institution_id && student.institution_id !== institutionId) {
    throw new Error('Bu öğrenci kurumunuzda değil');
  }
  return student;
}

/**
 * Hediye siparişi: normal sipariş gibi hazırlanır, veliden tahsilat 0 yapılır,
 * «ödendi» sayılıp satıcıya (panel + WhatsApp) düşer. Satıcı hakedişi gerçek fiyatta kalır.
 */
async function createGiftOrder({ body, actor, student, guestItems, clearCartOfUserId }) {
  const notes = giftOrderNotes({
    studentName: student.name,
    note: body.note ?? body.notes,
    unregistered: Boolean(student.unregistered),
  });
  const giftBody = {
    // Kayıtsız öğrencide null: sipariş öğrenci kaydına bağlanmaz, kurum üzerinden listelenir.
    student_id: student.id || null,
    student_class: body.student_class || student.class_level || '',
    customer_name: body.customer_name,
    customer_phone: body.customer_phone,
    customer_email: body.customer_email,
    address: body.address,
    notes,
  };
  const prepared = await prepareCheckout(giftBody, actor, {
    ...(guestItems ? { guestItems } : {}),
    provider: GIFT_PROVIDER,
    requireShipping: true,
    requireEmail: false,
    skipRedirect: true,
    orderPatch: { notes },
  });

  const fullAmount = Number(prepared.subtotal_kurus || 0) + Number(prepared.shipping_kurus || 0);
  await supabaseAdmin
    .from('commerce_orders')
    .update({
      discount_kurus: fullAmount,
      total_kurus: 0,
      coupon_code: GIFT_COUPON_CODE,
      updated_at: new Date().toISOString(),
    })
    .eq('id', prepared.order_id);
  await supabaseAdmin.from('commerce_payments').update({ amount_kurus: 0 }).eq('order_id', prepared.order_id);

  const paid = await fulfillPaidOrder(
    { id: prepared.order_id, user_id: clearCartOfUserId || null, payment_status: 'pending', order_number: prepared.order_number },
    {
      provider: GIFT_PROVIDER,
      ref: prepared.payment_ref,
      raw: {
        method: GIFT_PROVIDER,
        gifted_by: actor.sub,
        student_id: student.id || null,
        student_name: student.name || null,
        unregistered_student: Boolean(student.unregistered),
      },
    }
  );

  const { data: vos } = await supabaseAdmin
    .from('commerce_vendor_orders')
    .select('id')
    .eq('order_id', prepared.order_id);

  return {
    ok: true,
    gift: true,
    order_id: prepared.order_id,
    order_number: prepared.order_number,
    student_name: student.name,
    unregistered_student: Boolean(student.unregistered),
    gift_value_kurus: fullAmount,
    shipment_count: (vos || []).length || 1,
    vendor_whatsapp: paid.vendor_whatsapp || null,
  };
}

async function handleStaff(op, body, actor) {
  const roleSet = await requireStoreStaff(actor, op);
  const source = assignmentSourceFromRoles(roleSet);
  const institutionId = actor.institution_id || body.institution_id || null;

  if (op === 'staff.roster') {
    let classQuery = supabaseAdmin.from('classes').select('id, name, class_level').order('name', { ascending: true }).limit(200);
    if (institutionId && !roleSet.has('super_admin')) classQuery = classQuery.eq('institution_id', institutionId);
    const { data: classes } = await classQuery;

    let studentQuery = supabaseAdmin
      .from('students')
      .select('id, name, class_level, coach_id, institution_id')
      .limit(500);
    const scope = staffStudentScopeFilter(actor, roleSet, institutionId);
    if (scope.institution_id) studentQuery = studentQuery.eq('institution_id', scope.institution_id);
    if (scope.coach_id) studentQuery = studentQuery.eq('coach_id', scope.coach_id);
    const { data: students, error: stErr } = await studentQuery;
    if (stErr) throw stErr;
    const studentIds = (students || []).map((s) => s.id);
    const classByStudent = new Map();
    if (studentIds.length) {
      const { data: links } = await supabaseAdmin
        .from('class_students')
        .select('student_id, class_id')
        .in('student_id', studentIds)
        .limit(2000);
      for (const row of links || []) {
        if (row.student_id && !classByStudent.has(row.student_id)) {
          classByStudent.set(row.student_id, row.class_id || null);
        }
      }
    }
    return {
      ok: true,
      classes: classes || [],
      students: (students || []).map((s) => ({
        id: s.id,
        name: s.name,
        class_level: s.class_level,
        class_id: classByStudent.get(s.id) || null
      })),
      can_manage: true
    };
  }

  if (op === 'staff.orders') {
    let classQuery = supabaseAdmin.from('classes').select('id, name, class_level').order('name', { ascending: true }).limit(200);
    if (institutionId && !roleSet.has('super_admin')) classQuery = classQuery.eq('institution_id', institutionId);
    const { data: classes } = await classQuery;

    let studentQuery = supabaseAdmin
      .from('students')
      // Misafir siparisleri kuruma baglamak icin iletisim alanlari da gerekli
      .select('id, name, class_level, email, phone, parent_phone')
      .limit(500);
    const scope = staffStudentScopeFilter(actor, roleSet, institutionId);
    if (scope.institution_id) studentQuery = studentQuery.eq('institution_id', scope.institution_id);
    if (scope.coach_id) studentQuery = studentQuery.eq('coach_id', scope.coach_id);
    const { data: students, error: stErr } = await studentQuery;
    if (stErr) throw stErr;

    let scopedStudents = students || [];
    const classLevelFilter = String(body.class_level || '').trim();
    if (classLevelFilter) {
      scopedStudents = scopedStudents.filter((s) => String(s.class_level || '') === classLevelFilter);
    }

    let studentIds = scopedStudents.map((s) => s.id).filter(Boolean);
    const classByStudent = new Map();
    if (studentIds.length) {
      const { data: links } = await supabaseAdmin
        .from('class_students')
        .select('student_id, class_id')
        .in('student_id', studentIds)
        .limit(2000);
      for (const row of links || []) {
        if (row.student_id && !classByStudent.has(row.student_id)) {
          classByStudent.set(row.student_id, row.class_id || null);
        }
      }
    }
    const classIdFilter = String(body.class_id || '').trim();
    if (classIdFilter) {
      studentIds = studentIds.filter((id) => classByStudent.get(id) === classIdFilter);
      scopedStudents = scopedStudents.filter((s) => studentIds.includes(s.id));
    }

    const classNameById = new Map((classes || []).map((c) => [c.id, c.name || null]));
    if (!studentIds.length) {
      return {
        ok: true,
        orders: [],
        classes: classes || [],
        student_count: 0,
        scope: scope.coach_id ? 'coach' : 'institution',
      };
    }
    const nameById = new Map(scopedStudents.map((s) => [s.id, s.name || null]));
    const levelById = new Map(scopedStudents.map((s) => [s.id, s.class_level || null]));

    let q = supabaseAdmin
      .from('commerce_orders')
      .select('*, commerce_order_items(id, title_snapshot, quantity, unit_price_kurus, vendor_id), commerce_payments(id, provider, status, paid_at), commerce_vendor_orders(id, vendor_id, status, commerce_vendors(id, name))')
      .in('student_id', studentIds)
      .order('created_at', { ascending: false });
    if (body.status) q = q.eq('status', body.status);
    if (body.student_id) {
      const sid = String(body.student_id).trim();
      if (!studentIds.includes(sid)) throw new Error('Bu öğrenci sizin listenizde değil');
      q = q.eq('student_id', sid);
    }
    if (body.search) {
      const s = String(body.search).replace(/%/g, '').trim();
      if (s) {
        /**
         * Tabloda ogrencinin adi gosteriliyor ama arama yalnizca siparisin
         * customer_name alanina bakiyordu; veli adina acilmis siparislerde
         * ogrenci adiyla arama hic sonuc vermiyordu. Ad eslesen ogrencilerin
         * kimlikleri de OR kosuluna ekleniyor.
         */
        const needle = s.toLocaleLowerCase('tr');
        const nameMatched = scopedStudents
          .filter((st) => String(st.name || '').toLocaleLowerCase('tr').includes(needle))
          .map((st) => st.id)
          .filter(Boolean)
          .slice(0, 200);
        const parts = [`customer_name.ilike.%${s}%`, `order_number.ilike.%${s}%`];
        if (nameMatched.length) parts.push(`student_id.in.(${nameMatched.join(',')})`);
        q = q.or(parts.join(','));
      }
    }
    const limit = Math.min(parseInt(body.limit ?? 100, 10) || 100, 500);
    const offset = parseInt(body.offset ?? 0, 10) || 0;
    q = q.range(offset, offset + limit - 1);
    const { data, error } = await q;
    if (error) throw error;

    /**
     * MISAFIR SIPARISLER
     * Ana sorgu `.in('student_id', studentIds)` kullaniyor; SQL'de IN
     * listesi NULL ile eslesmez, bu yuzden siteden misafir olarak verilen
     * siparisler bu ekranda HIC gorunmuyordu (olculdu: 132 siparisin
     * 65'inde student_id bos, 45'i odenmis/onayli gercek para).
     * Ayri bir sorguyla cekilip kuruma atfedilenler listeye katiliyor.
     */
    let misafirler = [];
    try {
      let mq = supabaseAdmin
        .from('commerce_orders')
        .select('*, commerce_order_items(id, title_snapshot, quantity, unit_price_kurus, vendor_id), commerce_payments(id, provider, status, paid_at), commerce_vendor_orders(id, vendor_id, status, commerce_vendors(id, name))')
        .is('student_id', null)
        .order('created_at', { ascending: false })
        .limit(500);
      if (body.status) mq = mq.eq('status', body.status);
      if (body.search) {
        const s2 = String(body.search).replace(/%/g, '').trim();
        if (s2) mq = mq.or(`customer_name.ilike.%${s2}%,order_number.ilike.%${s2}%`);
      }
      const { data: mdata, error: merr } = await mq;
      if (merr) throw merr;

      // Kapsamdaki ogrencilerin ve kurum kullanicilarinin iletisim bilgileri
      let kisiler = scopedStudents;
      if (!scope.coach_id && scope.institution_id) {
        const { data: kurumKullanicilari } = await supabaseAdmin
          .from('users')
          .select('email, phone')
          .eq('institution_id', scope.institution_id)
          .limit(2000);
        kisiler = [...scopedStudents, ...(kurumKullanicilari || [])];
      }
      const kumeler = iletisimKumeleri(kisiler);
      misafirler = misafirSiparisleriSuz(mdata || [], {
        institutionId: scope.institution_id || institutionId || null,
        epostalar: kumeler.epostalar,
        telefonlar: kumeler.telefonlar,
        kocKapsami: Boolean(scope.coach_id)
      });
    } catch (e) {
      // Misafir siparisler getirilemezse ogrenci siparisleri yine gorunsun
      console.warn('[commerce-store staff.orders misafir]', e instanceof Error ? e.message : e);
    }
    // Ogrenci siparisleri ile misafir siparisler ayni susleme surecinden
    // gecsin ki POS, dekont ve sinif alanlari ikisinde de dolu olsun
    const hamSiparisler = siparisleriBirlestir(data || [], misafirler, limit);
    const orders = hamSiparisler.map((row) => {
      const decorated = decorateOrderWithIbanReceipt(row);
      const cid = classByStudent.get(row.student_id) || null;
      /**
       * Hangi sanal POS kullanildi? commerce_orders'ta payment_method diye
       * bir sutun YOK; arayuz onu okumaya calisip hep bos gosteriyordu.
       * Gercek bilgi commerce_payments.provider alaninda (paytr, garanti,
       * ziraat, iban). Odenmis kayit varsa onu, yoksa en sonuncusunu veriyoruz.
       */
      const odemeler = Array.isArray(row.commerce_payments) ? row.commerce_payments : [];
      const odenmis = odemeler.find((x) => x && x.status === 'paid');
      const sonOdeme =
        odenmis ||
        [...odemeler].sort((a, b) =>
          String(b?.paid_at || '').localeCompare(String(a?.paid_at || ''))
        )[0] ||
        null;

      return {
        ...decorated,
        // Kayıtsız öğrenciye hediyede ad sipariş notundadır.
        student_name:
          nameById.get(row.student_id) || (isGiftOrder(row) || isSiteClubOrder(row) ? giftStudentNameFromNotes(row.notes) : null) || null,
        student_class_level: levelById.get(row.student_id) || null,
        class_id: cid,
        class_name: cid ? classNameById.get(cid) || null : null,
        payment_provider: sonOdeme?.provider || null,
        payment_provider_status: sonOdeme?.status || null,
        payment_paid_at: sonOdeme?.paid_at || null,
        payment_providers: [...new Set(odemeler.map((x) => x?.provider).filter(Boolean))],
      };
    });

    /**
     * Saglayici filtresi listeden SONRA uygulanir: bilgi iliskili tabloda
     * oldugu icin sorguya .eq ile eklenemiyor.
     */
    const saglayiciFiltre = String(body.payment_provider || '').trim().toLowerCase();
    const filtreli = saglayiciFiltre
      ? orders.filter(
          (o) =>
            String(o.payment_provider || '').toLowerCase() === saglayiciFiltre ||
            (o.payment_providers || []).some(
              (p) => String(p).toLowerCase() === saglayiciFiltre
            )
        )
      : orders;

    return {
      ok: true,
      orders: filtreli,
      classes: classes || [],
      student_count: studentIds.length,
      scope: scope.coach_id ? 'coach' : 'institution',
      /** Kapsamdaki gercek sipariş sayisi — limit yuzunden kesilen var mi */
      total_in_scope: siparisleriBirlestir(data || [], misafirler).length,
      guest_count: misafirler.length,
      /** Filtre listesini arayuz sabit yazmasin diye mevcut degerler */
      payment_providers: [
        ...new Set(orders.map((o) => o.payment_provider).filter(Boolean)),
      ].sort(),
    };
  }

  if (op === 'staff.orders_delete') {
    const ids = uniqueIds(body.ids || (body.id ? [body.id] : []));
    if (!ids.length) throw new Error('ids gerekli');
    if (ids.length > 50) throw new Error('En fazla 50 sipariş silinebilir');

    let studentQuery = supabaseAdmin.from('students').select('id').limit(500);
    const scope = staffStudentScopeFilter(actor, roleSet, institutionId);
    if (scope.institution_id) studentQuery = studentQuery.eq('institution_id', scope.institution_id);
    if (scope.coach_id) studentQuery = studentQuery.eq('coach_id', scope.coach_id);
    const { data: students, error: stErr } = await studentQuery;
    if (stErr) throw stErr;
    const allowedStudents = new Set((students || []).map((s) => s.id).filter(Boolean));
    if (!allowedStudents.size) throw new Error('Silinecek öğrenci kapsamı yok');

    const { data: existing, error: loadErr } = await supabaseAdmin
      .from('commerce_orders')
      .select('id, status, payment_status, order_number, student_id')
      .in('id', ids);
    if (loadErr) throw loadErr;

    const deleted = [];
    const skipped = [];
    for (const row of existing || []) {
      if (!row.student_id || !allowedStudents.has(row.student_id)) {
        skipped.push({ id: row.id, order_number: row.order_number, reason: 'kapsam dışı' });
        continue;
      }
      const paid = row.payment_status === 'paid' || row.status === 'paid';
      if (paid && row.status !== 'cancelled' && row.status !== 'refunded') {
        skipped.push({ id: row.id, order_number: row.order_number, reason: 'ödenmiş' });
        continue;
      }
      await supabaseAdmin.from('commerce_order_items').delete().eq('order_id', row.id);
      await supabaseAdmin.from('commerce_order_addresses').delete().eq('order_id', row.id);
      await supabaseAdmin.from('commerce_payments').delete().eq('order_id', row.id);
      const { data: vos } = await supabaseAdmin.from('commerce_vendor_orders').select('id').eq('order_id', row.id);
      for (const vo of vos || []) {
        await supabaseAdmin.from('commerce_shipments').delete().eq('vendor_order_id', vo.id);
      }
      await supabaseAdmin.from('commerce_vendor_orders').delete().eq('order_id', row.id);
      const { error: delErr } = await supabaseAdmin.from('commerce_orders').delete().eq('id', row.id);
      if (delErr) {
        skipped.push({ id: row.id, order_number: row.order_number, reason: delErr.message || 'silinemedi' });
        continue;
      }
      deleted.push({ id: row.id, order_number: row.order_number });
    }
    const found = new Set((existing || []).map((r) => r.id));
    for (const id of ids) {
      if (!found.has(id)) skipped.push({ id, order_number: null, reason: 'bulunamadı' });
    }
    return { ok: true, deleted, skipped, deleted_count: deleted.length };
  }

  if (op === 'staff.gift_order') {
    // Tek ürün/paket hediye (eski akış, korunuyor). Ödeme yok, sipariş doğrudan satıcıya düşer.
    if (!canSendGift(roleSet)) throw new Error('Hediye gönderme yetkiniz yok');
    const student = await loadGiftStudent(body, roleSet, institutionId);
    const line = giftLineFromBody(body);
    // user_id null: gönderenin kendi sepeti silinmesin.
    return createGiftOrder({ body, actor, student, guestItems: [line], clearCartOfUserId: null });
  }

  if (op === 'staff.gift_cart') {
    // Sepetteki tüm ürünler tek hediye siparişinde. Satıcı başına tek gönderi açılır.
    if (!canSendGift(roleSet)) throw new Error('Hediye gönderme yetkiniz yok');
    const student = await loadGiftStudent(body, roleSet, institutionId);
    // guestItems yok: prepareCheckout gönderenin sepetini okur. Bitince sepet boşalır.
    return createGiftOrder({ body, actor, student, guestItems: null, clearCartOfUserId: actor.sub });
  }

  if (op === 'staff.assign') {
    const bookIds = uniqueIds(body.book_ids || (body.book_id ? [body.book_id] : []));
    if (!bookIds.length) throw new Error('book_id gerekli');
    const assignmentType = normalizeAssignmentType(body.assignment_type || (body.recommend_only ? 'recommended' : 'required'));
    const studentIds = await resolveAssignableStudentIds(actor, roleSet, body);
    if (!studentIds.length && assignmentType === 'recommended') {
      await supabaseAdmin
        .from('commerce_vendor_offers')
        .update({ teacher_recommended: true })
        .in('book_id', bookIds)
        .eq('status', 'approved')
        .is('deleted_at', null);
      return {
        ok: true,
        created: 0,
        updated: 0,
        student_count: 0,
        book_count: bookIds.length,
        catalog_recommended: true
      };
    }
    if (!studentIds.length) throw new Error('öğrenci bulunamadı — sınıf veya kişi seçin');
    let inst = institutionId;
    if (!inst) {
      const { data: st } = await supabaseAdmin
        .from('students')
        .select('institution_id')
        .eq('id', studentIds[0])
        .maybeSingle();
      inst = st?.institution_id || null;
    }
    if (!inst) throw new Error('institution_id gerekli');
    const { data: offers } = await supabaseAdmin
      .from('commerce_vendor_offers')
      .select('id, book_id, price_kurus, stock_quantity, status')
      .in('book_id', bookIds)
      .eq('status', 'approved')
      .is('deleted_at', null);
    const offerByBook = {};
    for (const o of offers || []) {
      if (Number(o.price_kurus) > 0 && Number(o.stock_quantity) > 0 && !offerByBook[o.book_id]) {
        offerByBook[o.book_id] = o.id;
      }
    }
    const rows = buildAssignmentInserts({
      institutionId: inst,
      studentIds,
      bookIds,
      offerByBook,
      assignmentType,
      source,
      assignedBy: actor.sub,
      notes: body.notes
    });
    let created = 0;
    let updated = 0;
    for (const row of rows) {
      const { data: existing } = await supabaseAdmin
        .from('commerce_student_book_assignments')
        .select('id')
        .eq('student_id', row.student_id)
        .eq('book_id', row.book_id)
        .is('deleted_at', null)
        .maybeSingle();
      if (existing) {
        await supabaseAdmin
          .from('commerce_student_book_assignments')
          .update({
            assignment_type: row.assignment_type,
            source: row.source,
            status: 'assigned',
            vendor_offer_id: row.vendor_offer_id,
            notes: row.notes,
            assigned_by: row.assigned_by,
            updated_at: new Date().toISOString()
          })
          .eq('id', existing.id);
        updated += 1;
      } else {
        const { error } = await supabaseAdmin.from('commerce_student_book_assignments').insert(row);
        if (error) throw error;
        created += 1;
      }
    }
    if (assignmentType === 'recommended' && bookIds.length === 1) {
      await supabaseAdmin
        .from('commerce_vendor_offers')
        .update({ teacher_recommended: true })
        .eq('book_id', bookIds[0])
        .eq('status', 'approved')
        .is('deleted_at', null);
    }
    return { ok: true, created, updated, student_count: studentIds.length, book_count: bookIds.length };
  }

  if (op === 'staff.package_create') {
    const name = String(body.name || '').trim();
    if (!name) throw new Error('name gerekli');
    const bookIds = uniqueIds(body.book_ids || []);
    if (!bookIds.length) throw new Error('pakete en az bir kitap ekleyin');
    const { data: offers } = await supabaseAdmin
      .from('commerce_vendor_offers')
      .select('id, book_id, price_kurus, stock_quantity, status')
      .in('book_id', bookIds)
      .eq('status', 'approved')
      .is('deleted_at', null);
    const priceKurus = resolvePackagePriceKurus(body.price_kurus, offers);
    const slugBase = slugifyPackageName(name) || `paket-${Date.now()}`;
    const slug = `${slugBase}-${String(Date.now()).slice(-6)}`;
    const { data: pkg, error } = await supabaseAdmin
      .from('commerce_book_packages')
      .insert({
        name,
        slug,
        description: String(body.description || '').trim() || null,
        class_level: String(body.class_level || '').trim() || null,
        program: String(body.program || '').trim() || null,
        price_kurus: priceKurus,
        compare_at_price_kurus: body.compare_at_price_kurus != null ? sanitizeInt(body.compare_at_price_kurus) : null,
        is_active: true,
        institution_id: institutionId,
        created_by: actor.sub,
        updated_by: actor.sub
      })
      .select()
      .single();
    if (error) throw error;
    const offerByBook = {};
    for (const o of offers || []) {
      if (Number(o.price_kurus) > 0 && !offerByBook[o.book_id]) offerByBook[o.book_id] = o.id;
    }
    const { error: itemErr } = await supabaseAdmin.from('commerce_book_package_items').insert(
      bookIds.map((book_id, idx) => ({
        package_id: pkg.id,
        book_id,
        vendor_offer_id: offerByBook[book_id] || null,
        quantity: 1,
        is_required: true,
        sort_order: idx
      }))
    );
    if (itemErr) throw itemErr;
    return { ok: true, package: pkg, item_count: bookIds.length, price_kurus: priceKurus, auto_summed: !(Number(body.price_kurus) > 0) };
  }

  if (op === 'staff.package_update') {
    const id = String(body.id || body.package_id || '').trim();
    if (!id) throw new Error('paket id gerekli');
    const { data: existing, error: findErr } = await supabaseAdmin
      .from('commerce_book_packages')
      .select('id, institution_id')
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle();
    if (findErr) throw findErr;
    if (!existing) throw new Error('paket bulunamadı');
    if (institutionId && existing.institution_id && existing.institution_id !== institutionId && !roleSet.has('super_admin')) {
      throw new Error('Yetki yok');
    }
    const patch = buildPackageUpdatePatch(body, actor.sub);
    const { data: pkg, error } = await supabaseAdmin
      .from('commerce_book_packages')
      .update(patch)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return { ok: true, package: pkg };
  }

  if (op === 'staff.package_delete') {
    const id = String(body.id || body.package_id || '').trim();
    if (!id) throw new Error('paket id gerekli');
    const { data: existing, error: findErr } = await supabaseAdmin
      .from('commerce_book_packages')
      .select('id, institution_id')
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle();
    if (findErr) throw findErr;
    if (!existing) throw new Error('paket bulunamadı');
    if (institutionId && existing.institution_id && existing.institution_id !== institutionId && !roleSet.has('super_admin')) {
      throw new Error('Yetki yok');
    }
    const { error } = await supabaseAdmin
      .from('commerce_book_packages')
      .update({ deleted_at: new Date().toISOString(), updated_by: actor.sub, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw error;
    return { ok: true };
  }

  if (op === 'staff.package_items_set') {
    const id = String(body.package_id || body.id || '').trim();
    if (!id) throw new Error('paket id gerekli');
    const bookIds = uniqueIds(body.book_ids || []);
    if (!bookIds.length) throw new Error('pakete en az bir kitap ekleyin');
    const { data: existing, error: findErr } = await supabaseAdmin
      .from('commerce_book_packages')
      .select('id, institution_id')
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle();
    if (findErr) throw findErr;
    if (!existing) throw new Error('paket bulunamadı');
    if (institutionId && existing.institution_id && existing.institution_id !== institutionId && !roleSet.has('super_admin')) {
      throw new Error('Yetki yok');
    }
    const { data: offers } = await supabaseAdmin
      .from('commerce_vendor_offers')
      .select('id, book_id, price_kurus, stock_quantity, status')
      .in('book_id', bookIds)
      .eq('status', 'approved')
      .is('deleted_at', null);
    const offerByBook = {};
    for (const o of offers || []) {
      if (Number(o.price_kurus) > 0 && !offerByBook[o.book_id]) offerByBook[o.book_id] = o.id;
    }
    await supabaseAdmin.from('commerce_book_package_items').delete().eq('package_id', id);
    const { error: itemErr } = await supabaseAdmin.from('commerce_book_package_items').insert(
      bookIds.map((book_id, idx) => ({
        package_id: id,
        book_id,
        vendor_offer_id: offerByBook[book_id] || null,
        quantity: 1,
        is_required: true,
        sort_order: idx
      }))
    );
    if (itemErr) throw itemErr;
    const summed = sumUniqueBookOfferPrices(offers);
    let price_kurus = null;
    if (body.auto_sum === true && summed > 0) {
      await supabaseAdmin
        .from('commerce_book_packages')
        .update({ price_kurus: summed, updated_at: new Date().toISOString(), updated_by: actor.sub })
        .eq('id', id);
      price_kurus = summed;
    }
    return { ok: true, item_count: bookIds.length, price_kurus, auto_summed: body.auto_sum === true };
  }

  throw new Error(`Bilinmeyen operasyon: ${op}`);
}

// ─────────────────────────────────────────────
// "Bu kitap bende var" — satın almadan atama
// ─────────────────────────────────────────────
async function handleAssignment(op, body, actor) {
  if (op === 'assignment.own') {
    if (!actor?.sub || actor.sub === 'anonymous') throw new Error('Giriş gerekli');
    const { book_id, vendor_offer_id } = body;
    if (!book_id) throw new Error('book_id gerekli');
    const studentId = actor.student_id ?? body.student_id;
    if (!studentId) throw new Error('student_id gerekli');

    const { data: existing } = await supabaseAdmin
      .from('commerce_student_book_assignments')
      .select('id, status')
      .eq('student_id', studentId)
      .eq('book_id', book_id)
      .is('deleted_at', null)
      .maybeSingle();
    if (existing) {
      if (existing.status !== 'purchased') {
        await supabaseAdmin
          .from('commerce_student_book_assignments')
          .update({ status: 'owned', updated_at: new Date().toISOString() })
          .eq('id', existing.id);
      }
      return { ok: true, assignment_id: existing.id, already_existed: true };
    }

    const { data: student } = await supabaseAdmin
      .from('students')
      .select('institution_id')
      .eq('id', studentId)
      .maybeSingle();
    const { data, error } = await supabaseAdmin
      .from('commerce_student_book_assignments')
      .insert({
        institution_id: student?.institution_id ?? '',
        student_id: studentId,
        book_id,
        vendor_offer_id: vendor_offer_id ?? null,
        assignment_type: 'optional',
        source: 'parent',
        status: 'owned',
        assigned_by: actor.sub,
      })
      .select('id')
      .single();
    if (error) throw error;
    return { ok: true, assignment_id: data.id };
  }
  throw new Error(`Bilinmeyen operasyon: ${op}`);
}

// ─────────────────────────────────────────────
// Ana handler
// ─────────────────────────────────────────────
/**
 * Sitede kartla ödenen deneme kulübü → satıcıya düşen kitap siparişi.
 * Veli parayı sitede ödedi: tahsilat 0 yazılır (ciro iki kez sayılmaz), satıcı hakedişi gerçek fiyatta kalır.
 * Aynı ödeme için ikinci sipariş açılmaz (nottaki «Site: …» referansı).
 */
export async function createSiteClubOrder({
  offerId,
  grade,
  studentId = null,
  studentName,
  customer,
  address,
  altPhone,
  cargoNote,
  merchantOid,
  index = 0,
  institutionId,
}) {
  const ref = siteClubRef(merchantOid, index);
  const { data: existing, error: exErr } = await supabaseAdmin
    .from('commerce_orders')
    .select('id, order_number, payment_status, notes')
    .eq('coupon_code', SITE_CLUB_COUPON_CODE)
    .like('notes', `%${ref}%`)
    .limit(1);
  if (exErr) throw exErr;
  if (existing?.[0]) {
    if (existing[0].payment_status !== 'paid') throw new Error(`Sipariş ${existing[0].order_number} yarım kalmış`);
    return { ok: true, already: true, order_id: existing[0].id, order_number: existing[0].order_number };
  }

  const notes = siteClubOrderNotes({ studentName, altPhone, cargoNote, ref });
  const prepared = await prepareCheckout(
    {
      student_id: studentId,
      student_class: grade,
      customer_name: customer.name,
      customer_phone: customer.phone,
      customer_email: customer.email,
      address,
      notes,
    },
    { sub: null, institution_id: institutionId || null },
    {
      guestItems: [{ vendor_offer_id: offerId, package_id: null, quantity: 1, title_snapshot: 'Deneme Kulübü' }],
      provider: SITE_CLUB_PROVIDER,
      requireShipping: true,
      requireEmail: false,
      skipRedirect: true,
      orderPatch: { notes, coupon_code: SITE_CLUB_COUPON_CODE },
    }
  );
  const { error: upErr } = await supabaseAdmin
    .from('commerce_orders')
    .update({
      discount_kurus: Number(prepared.subtotal_kurus || 0) + Number(prepared.shipping_kurus || 0),
      total_kurus: 0,
      updated_at: new Date().toISOString(),
    })
    .eq('id', prepared.order_id);
  if (upErr) throw upErr;

  const paid = await fulfillPaidOrder(
    { id: prepared.order_id, user_id: null, payment_status: 'pending', order_number: prepared.order_number },
    {
      provider: SITE_CLUB_PROVIDER,
      ref: prepared.payment_ref,
      raw: { method: SITE_CLUB_PROVIDER, merchant_oid: merchantOid, student_id: studentId, student_name: studentName },
    }
  );
  return {
    ok: true,
    order_id: prepared.order_id,
    order_number: prepared.order_number,
    vendor_whatsapp: paid.vendor_whatsapp || null,
  };
}

export default async function handler(req, res) {
  applyCors(req, res);
  if (handleCorsPreflight(req, res)) return;
  if (req.method !== 'POST') return err(res, 405, 'Method Not Allowed');
  try {
    const body = parseBody(req);
    let op = String(body.op ?? '').trim();
    if (!op) return err(res, 400, 'op gerekli');
    // Site /odeme/kitap: resolve | pay | update_customer
    if (op === 'resolve' || op === 'pay' || op === 'update_customer' || op === 'apply_coupon') {
      op = normalizeCommerceCheckoutOp(op);
    }

    let actor = null;
    try {
      // Veli (role=parent) mağazayı çocuğu adına kullanır: token'daki student_id = çocuk.
      actor = requireAuth(req, { allowParent: true });
    } catch {
      /* public catalog */
    }

    const prefix = op.split('.')[0];
    let result;
    if (prefix === 'catalog') {
      result = await handleCatalog(op, body, actor);
    } else if (prefix === 'cart') {
      result = await handleCart(op, body, actor);
    } else if (prefix === 'checkout' || prefix === 'order') {
      result = await handleCheckout(op, body, req);
    } else if (prefix === 'assignment') {
      result = await handleAssignment(op, body, actor);
    } else if (prefix === 'staff') {
      result = await handleStaff(op, body, actor);
    } else {
      return err(res, 400, `Bilinmeyen operasyon: ${op}`);
    }

    return res.status(200).json(result);
  } catch (e) {
    console.error('[commerce-store]', e?.message || e, e?.details || '');
    const msg = e?.message || 'sunucu_hatası';
    const status = commerceStoreHttpStatus(msg);
    return err(res, status, msg);
  }
}
