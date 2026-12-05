import { apiFetch } from './session';
import { formatLessonUnits, LESSON_DURATION_MINUTES } from './groupLessonPaymentUnits';

export type PrivateLessonFeeStatus = 'unpaid' | 'partial' | 'paid';

/**
 * ÖLÇÜ BİRİMİ UYARISI: bu dosyadaki `hours` / `system_hours` / `declared_hours`
 * / `hours_override` alanları SAAT değil **DERS ADEDİ** taşır
 * (1 ders = 40 dakika). Adlar eski mobil paketler bozulmasın diye korunuyor;
 * sunucu aynı değerleri `units` / `system_units` / `declared_units` /
 * `units_override` adlarıyla da döner ve yeni kod bunları kullanır.
 */
export type PrivateLessonFeeTeacher = {
  teacher_id: string;
  teacher_name: string;
  hours: number;
  /** Öğretmenin aylık beyanında bildirdiği ders adedi */
  declared_hours?: number;
  /** Öğretmenin bu öğrencideki branşı (paket dersi veya profil branşı) */
  branch?: string | null;
  /** Beyanda takvimden işaretlenen ders günleri: { 'YYYY-MM-DD': ders adedi } */
  declared_days?: Record<string, number> | null;
};

/** Önceki aydan kalan (ödenmemiş / eksik ödenmiş) tutar */
export type PrivateLessonFeePastDebt = {
  period_ym: string;
  total_tl: number;
  collected_tl: number;
  remaining_tl: number;
  collection_status?: string;
};

/**
 * Sisteme girilmiş tek ders kaydı.
 * `hours` alanı DERS ADEDİ taşır (1 ders = 40 dk); yeni adı `units`.
 */
export type PrivateLessonFeeLesson = {
  id: string;
  teacher_id?: string | null;
  teacher_name?: string | null;
  title?: string | null;
  lesson_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  duration_minutes?: number | null;
  units?: number;
  hours: number;
};

/** Öğretmen beyanındaki tek özel ders satırı */
export type PrivateLessonFeeDeclaredLine = {
  teacher_id?: string | null;
  teacher_name?: string | null;
  period_month?: string | null;
  quantity: number;
  units?: number;
  duration_minutes?: number | null;
  hours: number;
  note?: string | null;
  /** Takvimden işaretlenen günler: { 'YYYY-MM-DD': ders adedi } */
  days?: Record<string, number> | null;
};

/** Ders dışı ücret kalemi — rehberlik, deneme, kaynak vb. */
export type PrivateLessonFeeExtraItem = {
  id: string;
  kind: string;
  label: string;
  quantity: number;
  unit_price_tl: number;
  amount_tl: number;
  note?: string | null;
};

export type PrivateLessonFeeExtraKind = {
  id: string;
  label: string;
  unit: string;
};

/**
 * Hazır kalem listesi. Sunucu da aynı listeyi döner (`extra_item_kinds`);
 * burası eski bir dağıtımda liste gelmezse kullanılan yedek.
 */
export const PRIVATE_LESSON_FEE_EXTRA_KINDS: PrivateLessonFeeExtraKind[] = [
  { id: 'rehberlik', label: 'Rehberlik', unit: 'görüşme' },
  { id: 'deneme', label: 'Deneme Sınavı', unit: 'adet' },
  { id: 'kaynak', label: 'Kitap / Kaynak', unit: 'adet' },
  { id: 'etut', label: 'Etüt', unit: 'saat' },
  { id: 'yazili', label: 'Yazılıya Hazırlık', unit: 'saat' },
  { id: 'kayit', label: 'Kayıt / Hizmet Bedeli', unit: 'adet' },
  { id: 'grup_dersi', label: 'Grup Dersi', unit: 'ders' },
  { id: 'deneme_kulubu', label: 'Deneme Kulübü', unit: 'ay' },
  { id: 'egitim_koclugu', label: 'Eğitim Koçluğu', unit: 'ay' },
  { id: 'other', label: 'Diğer', unit: 'adet' }
];

export type PrivateLessonFeePaymentAccount = {
  id: string;
  label: string;
  bank_name?: string | null;
  account_holder?: string | null;
  iban?: string | null;
  account_type?: string | null;
};

export type PrivateLessonFeeRow = {
  row_key: string;
  student_id: string | null;
  external_student_name?: string | null;
  is_external?: boolean;
  student_name: string;
  parent_name?: string | null;
  parent_phone?: string | null;
  contact_phone_resolved?: string | null;
  /** Öğrencinin sınıfı (dış öğrencide boş) */
  class_level?: string | null;
  teachers: PrivateLessonFeeTeacher[];
  system_hours: number;
  /** Öğretmenin aylık beyanında bildirdiği özel ders adedi */
  declared_hours?: number;
  /** Adı açık eşleri — ders adedi */
  system_units?: number;
  declared_units?: number;
  units?: number;
  units_override?: number | null;
  /** Ders adedinin dakika karşılığı (adet × 40) */
  total_minutes?: number;
  unit_period_minutes?: number;
  /** Satır satır döküm */
  lessons?: PrivateLessonFeeLesson[];
  declared_lines?: PrivateLessonFeeDeclaredLine[];
  /** Saat nereden geldi: elle girilen / ders kaydı / beyan */
  hours_source?: 'manual' | 'system' | 'declaration' | 'none';
  hours_override: number | null;
  hours: number;
  unit_price_tl: number;
  /** Yalnız ders tutarı (saat × birim ücret) */
  lesson_total_tl?: number;
  /** Ders dışı kalemler ve toplamı */
  extra_items?: PrivateLessonFeeExtraItem[];
  extras_total_tl?: number;
  /** Ders tutarı + ek kalemler */
  total_tl: number;
  amount_collected_tl: number;
  remaining_tl: number;
  collection_status: PrivateLessonFeeStatus | string;
  payment_account_id?: string | null;
  payment_account?: PrivateLessonFeePaymentAccount | null;
  notes?: string | null;
  fee_row_id?: string | null;
  /** Satırın ait olduğu ay (YYYY-MM) — "Tüm aylar" görünümünde her satır kendi ayını taşır */
  period_ym?: string;
  /** Ay öneki olmayan öğrenci anahtarı ("Tüm aylar"da aylar arası eşleştirme için) */
  base_row_key?: string;
  /**
   * Önceki aylardan kalan borçlar. Bu ayın toplamına dahil DEĞİLDİR;
   * yalnız seçilirse veli mesajında ayrı kalem olur.
   */
  past_debts?: PrivateLessonFeePastDebt[];
  past_debt_total_tl?: number;
};

export type PrivateLessonFeeSummary = {
  student_count: number;
  system_hours: number;
  hours: number;
  total_tl: number;
  /** Ders dışı kalemlerin ay toplamı */
  extras_tl?: number;
  collected_tl: number;
  remaining_tl: number;
};

export type PrivateLessonFeesResponse = {
  month: string;
  from: string;
  to: string;
  rows: PrivateLessonFeeRow[];
  summary: PrivateLessonFeeSummary;
  extraKinds: PrivateLessonFeeExtraKind[];
  hint?: string | null;
};

export const PRIVATE_LESSON_FEE_STATUS_LABELS: Record<PrivateLessonFeeStatus, string> = {
  unpaid: 'Tahsil edilmedi',
  partial: 'Kısmi tahsilat',
  paid: 'Tahsil edildi'
};

export function privateLessonFeeRowKey(row: {
  row_key?: string | null;
  student_id?: string | null;
  external_student_name?: string | null;
  fee_row_id?: string | null;
  id?: string | null;
}): string {
  if (row.row_key) return String(row.row_key);
  const sid = String(row.student_id || '').trim();
  if (sid) return `s:${sid}`;
  const name = String(row.external_student_name || '').trim().toLocaleLowerCase('tr');
  if (name) return `e:${name}`;
  const id = String(row.fee_row_id || row.id || '').trim();
  return id ? `id:${id}` : '';
}

export function formatPaymentAccountLabel(acc?: PrivateLessonFeePaymentAccount | null): string {
  if (!acc) return '—';
  const bank = String(acc.bank_name || '').trim();
  const label = String(acc.label || '').trim();
  if (bank && label && bank !== label) return `${label} · ${bank}`;
  return label || bank || acc.id;
}

/** `2026-11` → `Kasım 2026` */
export function formatPrivateLessonMonthLabel(periodYm: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(String(periodYm || '').trim());
  if (!m) return String(periodYm || '—');
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (!Number.isFinite(y) || !Number.isFinite(mo) || mo < 1 || mo > 12) return periodYm;
  return new Date(y, mo - 1, 1).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
}

/** Veli mesajındaki tek "Öğretmen – Branş" satırı */
export type PrivateLessonFeeLessonGroup = {
  teacherName: string;
  branch?: string | null;
  /** Ders adedi; bilinmiyorsa null (yalnız ad yazılır) */
  units: number | null;
  /** Bu öğretmen-branş grubunun ders ücreti; bilinmiyorsa null */
  amountTl: number | null;
  /**
   * Beyandaki ders günleri. Yalnız günlerin ders toplamı bu satırın adediyle
   * tuttuğunda dolu gelir (veliye çelişkili bilgi gitmesin).
   */
  days?: Record<string, number> | null;
};

const AY_ADLARI = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'
];

/** Gün listesinin ders toplamı */
export function lessonDaysTotal(days?: Record<string, number> | null): number {
  if (!days) return 0;
  return Object.values(days).reduce((a, v) => a + (Number(v) || 0), 0);
}

/**
 * { '2026-12-03': 1, '2026-12-10': 2 } → "3, 10 (2 ders) Aralık".
 * Birden çok ay varsa aylar noktalı virgülle ayrılır.
 */
export function formatLessonDays(days?: Record<string, number> | null): string {
  if (!days) return '';
  const byMonth = new Map<string, string[]>();
  for (const tarih of Object.keys(days).sort()) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tarih);
    const adet = Number(days[tarih]) || 0;
    if (!m || adet <= 0) continue;
    const ay = `${m[1]}-${m[2]}`;
    const gun = String(Number(m[3]));
    if (!byMonth.has(ay)) byMonth.set(ay, []);
    byMonth.get(ay)!.push(adet === 1 ? gun : `${gun} (${formatLessonUnits(adet)} ders)`);
  }
  return [...byMonth.entries()]
    .map(([ay, gunler]) => `${gunler.join(', ')} ${AY_ADLARI[Number(ay.slice(5)) - 1] || ''}`.trim())
    .join('; ');
}

function mergeDays(a: Record<string, number> | null, b?: Record<string, number> | null) {
  if (!b || !Object.keys(b).length) return a;
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] || 0) + (Number(v) || 0);
  return out;
}

const roundTl = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const normKey = (s: string | null | undefined) => String(s || '').trim().toLocaleLowerCase('tr');

/** Ders adedi → "4 saat" / "3 saat 20 dk" / "40 dk" (1 ders = 40 dk) */
export function formatLessonDuration(units: number): string {
  const dk = Math.round((Number(units) || 0) * LESSON_DURATION_MINUTES);
  if (dk <= 0) return '0 dk';
  const saat = Math.floor(dk / 60);
  const kalan = dk % 60;
  if (!saat) return `${kalan} dk`;
  return kalan ? `${saat} saat ${kalan} dk` : `${saat} saat`;
}

/**
 * Özel dersleri öğretmen + branş bazında gruplar; her öğretmenin o ay
 * YAPTIĞI ders adedi (ders kaydı, yoksa beyan) her zaman yazılır.
 *
 * Öğretmen başına tutar yalnız öğretmen adetlerinin toplamı faturalanan
 * toplam adetle tuttuğunda yazılır; elle düzeltilmiş ve tutmayan satırda
 * öğretmen adetleri gösterilir, tutar yalnız toplam satırında kalır
 * (veliye toplamı tutmayan kalemler gösterilmez).
 */
export function buildPrivateLessonGroups(input: {
  teachers: PrivateLessonFeeTeacher[];
  hoursSource?: PrivateLessonFeeRow['hours_source'];
  totalUnits: number;
  unitPriceTl: number;
}): PrivateLessonFeeLessonGroup[] {
  const totalUnits = Number(input.totalUnits) || 0;
  const unit = Number(input.unitPriceTl) || 0;
  if (totalUnits <= 0) return [];
  const teachers = input.teachers || [];
  type Src = 'system' | 'declaration' | 'best';
  const pick = (t: PrivateLessonFeeTeacher, src: Src) => {
    const sys = Number(t.hours) || 0;
    const dec = Number(t.declared_hours) || 0;
    if (src === 'system') return sys;
    if (src === 'declaration') return dec;
    return sys > 0 ? sys : dec;
  };
  const sumOf = (src: Src) => teachers.reduce((a, t) => a + pick(t, src), 0);

  // Toplamla tutan kaynak varsa o; yoksa her öğretmenin kendi kaydı (yoksa beyanı)
  const preferred: Src[] =
    input.hoursSource === 'declaration' ? ['declaration', 'system', 'best'] : ['system', 'declaration', 'best'];
  const matching = preferred.find((src) => Math.abs(sumOf(src) - totalUnits) < 0.01);
  const source: Src = matching || 'best';
  const consistent = Boolean(matching);

  // Aynı öğretmen + aynı branş tek satır
  const merged = new Map<string, PrivateLessonFeeLessonGroup>();
  const order: string[] = [];
  const add = (
    name: string,
    branch: string | null,
    units: number | null,
    days?: Record<string, number> | null
  ) => {
    const k = `${normKey(name)}|${normKey(branch)}`;
    const cur = merged.get(k);
    if (cur) {
      if (cur.units != null && units != null) cur.units += units;
      cur.days = mergeDays(cur.days || null, days);
      return;
    }
    merged.set(k, { teacherName: name, branch, units, amountTl: null, days: mergeDays(null, days) });
    order.push(k);
  };

  const active = teachers.filter((t) => pick(t, source) > 0);
  if (active.length) {
    for (const t of active) add(t.teacher_name, t.branch || null, pick(t, source), t.declared_days);
  } else if (teachers.length === 1) {
    // Kayıt/beyan yok, tek öğretmen: faturalanan adet onundur
    add(teachers[0].teacher_name, teachers[0].branch || null, totalUnits, teachers[0].declared_days);
  } else {
    for (const t of teachers) add(t.teacher_name, t.branch || null, null, t.declared_days);
  }
  const allKnown = order.every((k) => merged.get(k)!.units != null);
  const sum = order.reduce((a, k) => a + (merged.get(k)!.units || 0), 0);
  const priced = allKnown && (consistent || Math.abs(sum - totalUnits) < 0.01);

  return order.map((k) => {
    const g = merged.get(k)!;
    // Gün listesi yalnız ders adediyle tutuyorsa mesaja girer
    const daysOk = g.days && g.units != null && Math.abs(lessonDaysTotal(g.days) - g.units) < 0.01;
    return {
      ...g,
      days: daysOk ? g.days : null,
      amountTl: priced && g.units != null ? roundTl(g.units * unit) : null
    };
  });
}

export type PrivateLessonFeeWhatsAppInput = {
  parentName?: string | null;
  studentName?: string | null;
  periodYm: string;
  /** Toplam ders adedi */
  lessonHours: number;
  unitPriceTl: number;
  /** Öğretmen – branş grupları; boşsa toplam satırı yazılır */
  lessonGroups?: PrivateLessonFeeLessonGroup[];
  /** Ek ödemeler (grup dersi, deneme kulübü, eğitim koçluğu…) */
  extras?: Array<{ label: string; quantity?: number; unit?: string | null; amountTl: number }>;
  /** Yalnız kullanıcı seçtiyse gönderilir */
  pastDebts?: Array<{ periodYm: string; remainingTl: number }>;
  /** Bu dönem için yapılmış ödeme */
  collectedTl?: number;
  /** Eski çağrılar için: ders + ek kalem toplamı (verilmezse hesaplanır) */
  totalTl?: number;
  bankName?: string | null;
  accountHolder?: string | null;
  iban?: string | null;
  /** Hesap etiketi — banka adı yoksa gösterilir */
  accountLabel?: string | null;
};

const tl = (n: number) => `${roundTl(n).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} TL`;

function formatIbanForMessage(iban?: string | null) {
  const s = String(iban || '').replace(/\s+/g, '').toUpperCase();
  return s ? s.replace(/(.{4})/g, '$1 ').trim() : '';
}

/**
 * Veliye gönderilecek ödeme mesajı (WhatsApp).
 * Sıra: özel ders ayrıntıları → ek ödemeler → seçilen geçmiş dönem borçları →
 * ödeme özeti → banka bilgileri. Boş bölüm yazılmaz.
 */
export function buildPrivateLessonFeeWhatsAppMessage(input: PrivateLessonFeeWhatsAppInput): string {
  const veli = String(input.parentName || '').trim();
  const ogrenci = String(input.studentName || '').trim();
  const ay = formatPrivateLessonMonthLabel(input.periodYm);
  const units = Number(input.lessonHours) || 0;
  const unitPrice = Number(input.unitPriceTl) || 0;
  const lessonTotal = roundTl(units * unitPrice);
  const extras = (input.extras || []).filter((e) => roundTl(e.amountTl) > 0);
  const extrasTotal = roundTl(extras.reduce((a, e) => a + (Number(e.amountTl) || 0), 0));
  const periodTotal =
    input.totalTl != null && Number.isFinite(Number(input.totalTl))
      ? roundTl(Number(input.totalTl))
      : roundTl(lessonTotal + extrasTotal);
  const debts = (input.pastDebts || []).filter((d) => roundTl(d.remainingTl) > 0);
  const debtTotal = roundTl(debts.reduce((a, d) => a + (Number(d.remainingTl) || 0), 0));
  const collected = roundTl(Math.max(0, Number(input.collectedTl) || 0));
  const periodRemaining = roundTl(Math.max(0, periodTotal - collected));
  const grandRemaining = roundTl(periodRemaining + debtTotal);

  const out: string[] = [];
  out.push(veli ? `Sayın ${veli},` : 'Sayın Velimiz,');
  out.push('');
  out.push(
    ogrenci
      ? `${ogrenci} adlı öğrencimizin ${ay} dönemine ait ödeme bilgileri aşağıda bilgilerinize sunulmuştur.`
      : `${ay} dönemine ait ödeme bilgileri aşağıda bilgilerinize sunulmuştur.`
  );

  // 1) Özel ders ayrıntıları
  if (units > 0) {
    out.push('', '*Özel Ders Ayrıntıları*');
    const groups = input.lessonGroups || [];
    for (const g of groups) {
      const ad = g.branch ? `${g.teacherName} – ${g.branch}` : g.teacherName;
      if (g.units != null) {
        const sure = `${formatLessonUnits(g.units)} ders (${formatLessonDuration(g.units)})`;
        out.push(g.amountTl != null ? `• ${ad}: ${sure} – ${tl(g.amountTl)}` : `• ${ad}: ${sure}`);
        const gunler = formatLessonDays(g.days);
        if (gunler) out.push(`   Ders günleri: ${gunler}`);
      } else {
        out.push(`• ${ad}`);
      }
    }
    if (unitPrice > 0) out.push(`Ders birim ücreti: ${tl(unitPrice)} (1 ders = ${LESSON_DURATION_MINUTES} dk)`);
    out.push(
      `Özel ders toplamı: ${formatLessonUnits(units)} ders (${formatLessonDuration(units)}) – ${tl(lessonTotal)}`
    );
  }

  // 2) Ek ödemeler
  if (extras.length) {
    out.push('', '*Ek Ödemeler*');
    for (const e of extras) {
      const q = Number(e.quantity) || 0;
      const adet = q > 0 && q !== 1 ? ` (${formatLessonUnits(q)} ${String(e.unit || 'adet').trim()})` : '';
      out.push(`• ${String(e.label || 'Ek ödeme').trim()}${adet}: ${tl(e.amountTl)}`);
    }
    if (extras.length > 1) out.push(`Ek ödemeler toplamı: ${tl(extrasTotal)}`);
  }

  // 3) Geçmiş dönem borçları (yalnız seçildiyse gelir)
  if (debts.length) {
    out.push('', '*Geçmiş Dönem Borçları*');
    for (const d of debts) {
      out.push(`• ${formatPrivateLessonMonthLabel(d.periodYm)} kalan borç: ${tl(d.remainingTl)}`);
    }
  }

  // 4) Ödeme özeti
  out.push('', '*Ödeme Özeti*');
  if (collected <= 0 && !debts.length) {
    out.push(`Ödenecek toplam tutar: *${tl(periodTotal)}*`);
  } else {
    out.push(`${ay} dönemi toplamı: ${tl(periodTotal)}`);
    if (collected > 0) out.push(`Yapılan ödeme: ${tl(collected)}`);
    if (debts.length) out.push(`Geçmiş dönem borcu: ${tl(debtTotal)}`);
    out.push(`Kalan ödeme tutarı: *${tl(grandRemaining)}*`);
  }

  // 5) Banka bilgileri — hesap seçilmemişse bölüm hiç yazılmaz
  const bank = String(input.bankName || '').trim() || String(input.accountLabel || '').trim();
  const holder = String(input.accountHolder || '').trim();
  const iban = formatIbanForMessage(input.iban);
  if (bank || holder || iban) {
    out.push('', '*Banka Bilgileri*');
    if (bank) out.push(`Banka: ${bank}`);
    if (holder) out.push(`Hesap sahibi: ${holder}`);
    if (iban) out.push(`IBAN: ${iban}`);
  }

  out.push('', 'Bilgilerinize sunar, iyi günler dileriz.');
  return out.join('\n');
}

async function parseJson(res: Response) {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

export async function fetchPrivateLessonFees(params: {
  month: string;
  institutionId?: string;
  /** Önceki aylardan kalan borçlar da gelsin (tek ay görünümü) */
  pastDebts?: boolean;
}): Promise<PrivateLessonFeesResponse> {
  const qs = new URLSearchParams({ month: params.month });
  if (params.institutionId) qs.set('institution_id', params.institutionId);
  if (params.pastDebts) qs.set('past_debts', '1');
  const res = await apiFetch(`/api/private-lesson-fees?${qs}`);
  const j = await parseJson(res);
  if (!res.ok) throw new Error(String(j.error || 'Özel ders ücretleri yüklenemedi'));
  const rawRows = (Array.isArray(j.rows) ? j.rows : []) as PrivateLessonFeeRow[];
  return {
    month: String(j.month || params.month),
    from: String(j.from || ''),
    to: String(j.to || ''),
    rows: rawRows.map((r) => ({
      ...r,
      row_key: privateLessonFeeRowKey(r),
      student_id: r.student_id ? String(r.student_id) : null,
      is_external: Boolean(r.is_external || (!r.student_id && r.external_student_name)),
      extra_items: Array.isArray(r.extra_items) ? r.extra_items : [],
      ...(Array.isArray(r.past_debts) ? { past_debts: r.past_debts } : {})
    })),
    summary: (j.summary || {
      student_count: 0,
      system_hours: 0,
      hours: 0,
      total_tl: 0,
      collected_tl: 0,
      remaining_tl: 0
    }) as PrivateLessonFeeSummary,
    extraKinds: Array.isArray(j.extra_item_kinds) && j.extra_item_kinds.length
      ? (j.extra_item_kinds as PrivateLessonFeeExtraKind[])
      : PRIVATE_LESSON_FEE_EXTRA_KINDS,
    hint: (j.hint as string | null | undefined) || null
  };
}

export async function upsertPrivateLessonFee(body: {
  student_id?: string | null;
  is_external?: boolean;
  external_student_name?: string | null;
  fee_row_id?: string | null;
  month: string;
  institution_id?: string | null;
  hours_override?: number | null;
  unit_price_tl?: number;
  amount_collected_tl?: number;
  collection_status?: PrivateLessonFeeStatus | string;
  payment_account_id?: string | null;
  notes?: string | null;
  /** Elle girilen ders adedi — adı açık eşi */
  units_override?: number | null;
  /** Ders dışı kalemler — gönderilirse satırın tamamı bununla değişir */
  extra_items?: Array<{
    id?: string;
    kind: string;
    label?: string;
    quantity: number;
    unit_price_tl: number;
    note?: string | null;
  }>;
}) {
  const res = await apiFetch('/api/private-lesson-fees', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const j = await parseJson(res);
  if (!res.ok) {
    if (j.error === 'schema_missing' && j.hint) {
      throw new Error(`Şema eksik — Supabase’te \`${String(j.hint)}\` çalıştırın`);
    }
    throw new Error(String(j.error || 'Kayıt kaydedilemedi'));
  }
  return j;
}

export async function deletePrivateLessonFee(body: {
  fee_row_id?: string | null;
  student_id?: string | null;
  external_student_name?: string | null;
  month?: string;
  institution_id?: string | null;
}) {
  const res = await apiFetch('/api/private-lesson-fees', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const j = await parseJson(res);
  if (!res.ok) {
    if (j.error === 'schema_missing' && j.hint) {
      throw new Error(`Şema eksik — Supabase’te \`${String(j.hint)}\` çalıştırın`);
    }
    throw new Error(String(j.error || 'Kayıt silinemedi'));
  }
  return j;
}
