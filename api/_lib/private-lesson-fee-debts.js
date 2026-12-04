/**
 * Özel ders ücretleri — satır tutarı ve geçmiş dönem borçları (saf hesap, IO yok).
 *
 * Liste ekranındaki satır tutarı ile geçmiş dönem borcu AYNI formülle
 * hesaplanır; böylece bir ayın "kalan" tutarı iki yerde farklı çıkmaz.
 *
 * Mükerrer borç kuralları:
 *  - Geçmiş dönem borcu yalnız gösterilen aydan ÖNCEKİ aylardan gelir;
 *    içinde bulunulan ayın tutarı asla "geçmiş borç" olarak tekrar sayılmaz.
 *  - Aynı öğrenci + aynı ay için birden fazla ücret satırı varsa (kurumlu ve
 *    kurumsuz kayıt) tek satır alınır; kurumun kendi satırı önceliklidir.
 *  - Elle "Tahsil edildi" işaretlenen ay borç sayılmaz (indirim / mahsup).
 *  - Geçmiş borç hiçbir tabloya yazılmaz; yalnız mesajda ayrı kalem olur.
 *    Muhasebe kayıtlarında borç o ayın kendi satırında kalmaya devam eder.
 */
import { roundUnits } from './class-lesson-payment-units.js';
import { extraItemsTotal, readExtraItems } from './private-lesson-fee-extras.js';

export const FEE_STATUSES = new Set(['unpaid', 'partial', 'paid']);

export function money(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function deriveFeeStatus(collected, total) {
  const c = money(collected);
  const t = money(total);
  if (c <= 0) return 'unpaid';
  if (t > 0 && c + 0.009 >= t) return 'paid';
  return 'partial';
}

/** Ücret satırının öğrenci anahtarı — liste ekranındaki row_key ile aynı. */
export function feeRowKey(feeOrParts) {
  const sid = String(feeOrParts?.student_id || '').trim();
  if (sid) return `s:${sid}`;
  const name = String(feeOrParts?.external_student_name || '').trim().toLocaleLowerCase('tr');
  if (name) return `e:${name}`;
  const id = String(feeOrParts?.id || feeOrParts?.fee_row_id || '').trim();
  return id ? `id:${id}` : '';
}

/**
 * Bir ayın veli tutarı.
 * Ders adedi önceliği: elle girilen > sistem ders kaydı > öğretmen beyanı.
 */
export function resolveFeeAmounts({ fee, systemUnits = 0, declaredUnits = 0 }) {
  const systemHours = roundUnits(systemUnits || 0);
  const declaredHours = roundUnits(declaredUnits || 0);
  const hoursOverride =
    fee?.hours_override != null && Number.isFinite(Number(fee.hours_override))
      ? money(fee.hours_override)
      : null;
  const hours = hoursOverride != null ? hoursOverride : systemHours > 0 ? systemHours : declaredHours;
  const hoursSource =
    hoursOverride != null ? 'manual' : systemHours > 0 ? 'system' : declaredHours > 0 ? 'declaration' : 'none';
  const unitPrice = fee ? money(fee.unit_price_tl) : 0;
  const lessonTotal = money(hours * unitPrice);
  const extras = readExtraItems(fee?.extra_items);
  const extrasTotal = extraItemsTotal(extras);
  const total = money(lessonTotal + extrasTotal);
  const collected = fee ? money(fee.amount_collected_tl) : 0;
  const status =
    fee?.collection_status && FEE_STATUSES.has(String(fee.collection_status))
      ? String(fee.collection_status)
      : deriveFeeStatus(collected, total);
  const remaining = money(Math.max(0, total - collected));
  return {
    systemHours,
    declaredHours,
    hoursOverride,
    hours,
    hoursSource,
    unitPrice,
    lessonTotal,
    extras,
    extrasTotal,
    total,
    collected,
    status,
    remaining
  };
}

/** `2026-11` → `2026-10` */
export function previousYm(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m) return null;
  let y = Number(m[1]);
  let mo = Number(m[2]) - 1;
  if (mo === 0) {
    mo = 12;
    y -= 1;
  }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

/** `2026-11`, 3 → `2026-08` */
export function shiftYm(ym, monthsBack) {
  let cur = String(ym || '');
  for (let i = 0; i < monthsBack && cur; i += 1) cur = previousYm(cur);
  return cur;
}

/**
 * Önceki aylardan kalan borçlar.
 *
 * @param {object} p
 * @param {Array<object>} p.feeRows             Önceki aylara ait ücret satırları
 * @param {string} p.currentYm                  Ekranda gösterilen ay (YYYY-MM); bu ay ve sonrası dışarıda kalır
 * @param {string|null} p.institutionId         Aynı ay iki satır varsa önceliklendirme için
 * @param {Map<string, number>} p.systemUnits   `${studentId}|${YYYY-MM}` → ders kaydı adedi
 * @param {Map<string, number>} p.declaredUnits `${studentId}|${YYYY-MM}` → beyan adedi
 * @returns {Map<string, Array<{period_ym:string,total_tl:number,collected_tl:number,remaining_tl:number,collection_status:string}>>}
 *          Öğrenci anahtarı → eski aydan yeniye borç listesi
 */
export function collectPastDebts({
  feeRows,
  currentYm,
  institutionId = null,
  systemUnits = new Map(),
  declaredUnits = new Map()
}) {
  // 1) Öğrenci + ay başına tek satır (mükerrer kayıt borcu ikiye katlamasın)
  const chosen = new Map();
  for (const fee of feeRows || []) {
    const ym = String(fee?.period_ym || '').trim();
    if (!/^\d{4}-\d{2}$/.test(ym) || ym >= String(currentYm)) continue;
    const key = feeRowKey(fee);
    if (!key) continue;
    const slot = `${key}|${ym}`;
    const prev = chosen.get(slot);
    if (!prev) {
      chosen.set(slot, fee);
      continue;
    }
    const prevOwn = institutionId && String(prev.institution_id || '') === String(institutionId);
    const curOwn = institutionId && String(fee.institution_id || '') === String(institutionId);
    if (curOwn && !prevOwn) chosen.set(slot, fee);
  }

  // 2) Her ayın kalanını liste ekranıyla aynı formülle hesapla
  const out = new Map();
  for (const [slot, fee] of chosen) {
    const ym = slot.slice(slot.lastIndexOf('|') + 1);
    const key = slot.slice(0, slot.lastIndexOf('|'));
    const sid = String(fee.student_id || '').trim();
    const a = resolveFeeAmounts({
      fee,
      systemUnits: sid ? systemUnits.get(`${sid}|${ym}`) || 0 : 0,
      declaredUnits: sid ? declaredUnits.get(`${sid}|${ym}`) || 0 : 0
    });
    if (a.status === 'paid') continue;
    if (a.remaining <= 0.009) continue;
    if (!out.has(key)) out.set(key, []);
    out.get(key).push({
      period_ym: ym,
      total_tl: a.total,
      collected_tl: a.collected,
      remaining_tl: a.remaining,
      collection_status: a.status
    });
  }
  for (const list of out.values()) list.sort((x, y) => x.period_ym.localeCompare(y.period_ym));
  return out;
}

export function pastDebtTotal(list) {
  let sum = 0;
  for (const d of list || []) sum += money(d?.remaining_tl);
  return money(sum);
}
