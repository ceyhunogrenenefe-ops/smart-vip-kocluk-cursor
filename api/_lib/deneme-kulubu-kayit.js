/**
 * Sitede ödenen deneme kulübü → öğrenci kaydı + kitap siparişi + deneme sınıfı + veli ve personel mesajları.
 * Ödeme bildirimi birden çok kez gelebilir: kayıt önce atomik olarak sahiplenilir, ikinci gelen iş yapmaz.
 * Yarım kalan kayıt kendiliğinden tekrar denenmez (çift kargo riski); personele uyarı gider.
 */
import { randomUUID } from 'crypto';
import { supabaseAdmin } from './supabase-admin.js';
import { errorMessage } from './error-msg.js';
import { PLATFORM_PRIMARY_INSTITUTION_ID, enforceStudentInsertQuotas } from './quota-enforce.js';
import { normalizePhoneToE164 } from './phone-whatsapp.js';
import { examCalendarLevelForClassLevel } from './exam-calendar.js';
import {
  buildParentCalendarMessage,
  buildParentLoginMessage,
  buildStaffMessage,
  CLUB_PRODUCTS,
  CLUB_STAFF_IDS,
  CLUB_TEMP_PASSWORD,
  emailCandidates,
  gradeKey,
  gradeLabel,
  isClubPackage,
  isStaffQuietHour,
  matchStudent,
  mergeClubCalendar,
  parentPending,
  resultIsClean,
  shippingLine
} from './deneme-kulubu-kurallar.js';

const TABLE = 'ozel_ders_talepleri';
const INSTITUTION = PLATFORM_PRIMARY_INSTITUTION_ID;
const STUCK_MS = 10 * 60 * 1000;
const PANEL_LINK = '/crm/web-siparisler';
const MAX_NOTIFY_TRIES = 5;

const nowIso = () => new Date().toISOString();

export function clubColumnsMissing(err) {
  return /club_(details|state|result|notify|updated_at)/i.test(`${err?.message || ''} ${err?.details || ''}`);
}

async function loadCandidates() {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from('students')
      .select('id, name, email, phone, parent_phone, class_level, deleted_at')
      .eq('institution_id', INSTITUTION)
      .order('id')
      .range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}

async function freeEmail(email, name) {
  for (const candidate of emailCandidates(email, name)) {
    const [u, s] = await Promise.all([
      supabaseAdmin.from('users').select('id').eq('email', candidate).maybeSingle(),
      supabaseAdmin.from('students').select('id').eq('email', candidate).maybeSingle()
    ]);
    if (u.error || s.error) throw u.error || s.error;
    if (!u.data && !s.data) return candidate;
  }
  throw new Error('öğrenci için boş e-posta bulunamadı');
}

async function createStudent({ name, grade, phone, row, address }) {
  const { provisionSupabaseAuthUser, writeRow } = await import('./provision-student-from-parent-sign.js');
  const { autoEnrollStudentRow } = await import('./edesis-auto-enroll.js');
  const email = await freeEmail(row.email, name);
  try {
    await enforceStudentInsertQuotas({ institutionId: INSTITUTION, coachId: null, actorRole: 'admin' });
  } catch (e) {
    console.warn('[deneme-kulubu] kota', errorMessage(e));
  }
  const now = nowIso();
  const userId = randomUUID();
  const password = CLUB_TEMP_PASSWORD;
  const user = {
    id: userId,
    email,
    name,
    phone: phone || row.phone,
    role: 'student',
    roles: ['student'],
    password_hash: password,
    institution_id: INSTITUTION,
    is_active: true,
    package: 'trial',
    start_date: now,
    end_date: null,
    created_at: now,
    updated_at: now
  };
  const u = await writeRow('users', user, { mode: 'insert' });
  if (u.error) throw u.error;

  const student = {
    id: randomUUID(),
    name,
    email,
    phone: phone || row.phone,
    class_level: grade,
    parent_name: row.parent_name,
    parent_phone: row.phone,
    address,
    enrolled_program: 'DENEME KULÜBÜ',
    enrollment_status: 'confirmed',
    institution_id: INSTITUTION,
    user_id: userId,
    platform_user_id: userId,
    coach_id: null,
    created_at: now,
    updated_at: now
  };
  const s = await writeRow('students', student, { mode: 'insert' });
  if (s.error) {
    // Az önce açtığımız hesap sahipsiz kalmasın.
    await supabaseAdmin.from('users').delete().eq('id', userId);
    throw s.error;
  }
  const warnings = [];
  try {
    await provisionSupabaseAuthUser(user, password);
  } catch (e) {
    console.warn('[deneme-kulubu] auth', errorMessage(e));
  }
  const edesis = await autoEnrollStudentRow(student);
  if (!edesis?.ok) warnings.push('Edesis kaydı otomatik açılamadı, elle açılmalı');
  return { id: student.id, email, warnings };
}

/** Kurumun aktif «Deneme Kulübü» programındaki, bu seviyenin tek sınıfı. */
async function findClubClass(grade) {
  const { data: programs, error: pErr } = await supabaseAdmin
    .from('edu_programs')
    .select('id')
    .eq('institution_id', INSTITUTION)
    .eq('name', 'Deneme Kulübü')
    .eq('is_active', true);
  if (pErr) throw pErr;
  const ids = (programs || []).map((p) => p.id);
  if (!ids.length) throw new Error('Deneme Kulübü programı bulunamadı');
  const { data, error } = await supabaseAdmin
    .from('classes')
    .select('id, name, class_level')
    .eq('institution_id', INSTITUTION)
    .in('program_id', ids);
  if (error) throw error;
  const hits = (data || []).filter((c) => gradeKey(c.class_level) === gradeKey(grade));
  if (!hits.length) throw new Error(`${gradeLabel(grade)} için deneme kulübü sınıfı açılmamış`);
  if (hits.length > 1) throw new Error(`${gradeLabel(grade)} için birden fazla deneme kulübü sınıfı var`);
  return hits[0];
}

async function addToClass(classId, studentId) {
  const { error } = await supabaseAdmin.from('class_students').insert({ class_id: classId, student_id: studentId });
  if (error && String(error.code) !== '23505') throw error;
}

async function createOrder(args) {
  const { createSiteClubOrder } = await import('../../handlers/commerce-store.js');
  return createSiteClubOrder({ ...args, institutionId: INSTITUTION });
}

const realDeps = { loadCandidates, createStudent, findClubClass, addToClass, createOrder };

/** Her adım ayrı dener: sınıf hatası siparişi, sipariş hatası sınıf atamasını engellemez. */
export async function runClubRegistration(row, deps = realDeps, onProgress = async () => {}) {
  const d = row.club_details;
  if (!d) {
    return { students: [], problem: 'Ödeme alındı ama formdaki öğrenci/adres bilgisi gelmedi. Sipariş ve sınıf ataması elle yapılmalı.' };
  }
  const result = { students: [] };
  const usedIds = [];
  for (const [index, st] of d.students.entries()) {
    const product = CLUB_PRODUCTS[st.product_id];
    const grade = product.grade;
    const out = { name: st.name, grade, warnings: [], order_ok: false, class_ok: false };
    result.students.push(out);
    const address = [shippingLine(d.address), d.address.district, d.address.city].join(', ');

    try {
      const match = matchStudent({
        name: st.name,
        grade,
        phones: [row.phone, d.alt_phone, st.phone],
        email: row.email,
        candidates: await deps.loadCandidates(),
        excludeIds: usedIds
      });
      if (match.kind === 'unsure') throw new Error(match.reason);
      if (match.kind === 'match') {
        out.student_id = match.student.id;
        if (gradeKey(match.student.class_level) !== gradeKey(grade)) {
          out.warnings.push(`Öğrencinin panelde sınıfı ${match.student.class_level}, alınan paket ${gradeLabel(grade)}`);
        }
      } else {
        const created = await deps.createStudent({ name: st.name, grade, phone: st.phone, row, address });
        out.student_id = created.id;
        out.created = true;
        out.login_email = created.email;
        out.warnings.push(...(created.warnings || []));
      }
      usedIds.push(out.student_id);
    } catch (e) {
      out.class_error = errorMessage(e);
    }

    try {
      if (!product.offerId) throw new Error(`${gradeLabel(grade)} paketi satıcılarda tanımlı değil`);
      const order = await deps.createOrder({
        offerId: product.offerId,
        grade,
        studentId: out.student_id || null,
        studentName: st.name,
        customer: { name: row.parent_name, phone: row.phone, email: row.email },
        address: { address_line1: shippingLine(d.address), district: d.address.district, city: d.address.city },
        altPhone: d.alt_phone,
        cargoNote: d.cargo_note,
        merchantOid: row.merchant_oid,
        index
      });
      out.order_ok = true;
      out.order_number = order.order_number;
      out.vendor = product.vendor;
      if (!order.already && !order.vendor_whatsapp?.ok) {
        out.warnings.push(`Sipariş ${product.vendor} panelinde, ama satıcıya WhatsApp bildirimi gitmedi`);
      }
    } catch (e) {
      out.order_error = errorMessage(e);
    }

    if (out.student_id) {
      try {
        const cls = await deps.findClubClass(grade);
        await deps.addToClass(cls.id, out.student_id);
        out.class_ok = true;
        out.class_name = cls.name;
        out.class_id = cls.id;
      } catch (e) {
        out.class_error = errorMessage(e);
      }
    }
    await onProgress(result);
  }
  return result;
}

async function save(id, patch) {
  const { error } = await supabaseAdmin
    .from(TABLE)
    .update({ ...patch, club_updated_at: nowIso() })
    .eq('id', id);
  if (error) throw error;
}

async function notifyInApp(row, result) {
  const body = buildStaffMessage(row, result);
  const clean = resultIsClean(result);
  const { error } = await supabaseAdmin.from('platform_notifications').insert(
    CLUB_STAFF_IDS.map((id) => ({
      sender_user_id: id,
      sender_role: 'admin',
      sender_name: 'Sistem',
      institution_id: INSTITUTION,
      title: clean ? 'Deneme kulübü kaydı yapıldı' : 'Deneme kulübü kaydı: eksik işlem var',
      body,
      target_type: 'user',
      target_user_id: id,
      priority: clean ? 'normal' : 'high',
      link_url: PANEL_LINK
    }))
  );
  if (error) console.warn('[deneme-kulubu] panel bildirimi', errorMessage(error));
}

async function finish(row, result) {
  await save(row.id, {
    club_state: resultIsClean(result) ? 'tamam' : 'kontrol',
    club_result: result,
    club_notify: 'bekliyor'
  });
  await notifyInApp(row, result);
  await sendStaffWhatsApp(row.id);
}

export async function processClubRow(row) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update({ club_state: 'isleniyor', club_updated_at: nowIso() })
    .eq('id', row.id)
    .eq('status', 'paid')
    .is('club_state', null)
    .select();
  if (error) throw error;
  if (!data?.length) return { skipped: true };
  const claimed = data[0];
  const result = await runClubRegistration(claimed, realDeps, (r) => save(claimed.id, { club_result: r }));
  await finish(claimed, result);
  return { ok: true, result };
}

async function loadCalendar(s) {
  const level = examCalendarLevelForClassLevel(s.grade);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
  const [exams, sessions] = await Promise.all([
    supabaseAdmin
      .from('exam_calendar')
      .select('publisher, exam_date, exam_time')
      .eq('institution_id', INSTITUTION)
      .eq('level', level)
      .gte('exam_date', today)
      .order('exam_date'),
    supabaseAdmin
      .from('class_sessions')
      .select('lesson_date, start_time, subject, status')
      .eq('class_id', s.class_id)
      .gte('lesson_date', today)
      .limit(1000)
  ]);
  if (exams.error || sessions.error) throw exams.error || sessions.error;
  return mergeClubCalendar(exams.data, sessions.data);
}

/** Veliye sırayla giriş bilgisi ve takvim. Giriş mesajı gitmeden takvim gönderilmez; giden tekrar gitmez. */
export async function sendParentMessages(row, result, { send, calendar = loadCalendar, persist, gap }) {
  let sent = 0;
  for (const s of result.students || []) {
    for (const kind of parentPending(s)) {
      let r;
      try {
        const message = kind === 'giris' ? buildParentLoginMessage(row, s) : buildParentCalendarMessage(s, await calendar(s));
        r = await send(row.phone, message);
      } catch (e) {
        r = { ok: false, error: errorMessage(e) };
      }
      s.parent = { ...(s.parent || {}), [kind]: r.ok ? 'gitti' : String(r.error || 'gitmedi').slice(0, 120) };
      await persist();
      if (!r.ok) break;
      sent += 1;
      await gap();
    }
  }
  return sent;
}

async function warnParentFailed(row, result) {
  const names = result.students.filter((s) => parentPending(s).length).map((s) => s.name);
  if (!names.length) return;
  const { error } = await supabaseAdmin.from('platform_notifications').insert(
    CLUB_STAFF_IDS.map((id) => ({
      sender_user_id: id,
      sender_role: 'admin',
      sender_name: 'Sistem',
      institution_id: INSTITUTION,
      title: 'Deneme kulübü: veliye mesaj gitmedi',
      body: `${names.join(', ')} için veliye (${row.phone || '-'}) giriş bilgisi veya deneme takvimi gönderilemedi. Lütfen elle iletiniz.`,
      target_type: 'user',
      target_user_id: id,
      priority: 'high',
      link_url: PANEL_LINK
    }))
  );
  if (error) console.warn('[deneme-kulubu] veli uyarısı', errorMessage(error));
}

/** Önce veliye, sonra dört kişiye WhatsApp (panelin QR hattı). Kişi bazında kaydedilir; giden kişiye ikinci kez gitmez. */
export async function sendStaffWhatsApp(rowId) {
  if (isStaffQuietHour()) return { sent: 0, waiting: true };
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update({ club_notify: 'gonderiliyor', club_updated_at: nowIso() })
    .eq('id', rowId)
    .eq('club_notify', 'bekliyor')
    .select();
  if (error) throw error;
  const row = data?.[0];
  if (!row) return { sent: 0 };

  const { sendCrmGatewayText } = await import('./crm-gateway-send.js');
  const { waitAutoSendGap } = await import('./whatsapp-gateway-send.js');
  const { data: users, error: uErr } = await supabaseAdmin.from('users').select('id, phone').in('id', [...CLUB_STAFF_IDS]);
  if (uErr) throw uErr;
  const result = { ...(row.club_result || {}) };
  result.students ||= [];
  result.notify ||= {};
  result.notify_tries = Number(result.notify_tries || 0) + 1;
  const notify = result.notify;
  const persist = () => save(rowId, { club_result: result });
  const send = async (rawPhone, message) => {
    const phone = normalizePhoneToE164(rawPhone);
    if (!phone) return { ok: false, error: 'telefon yok' };
    try {
      return await sendCrmGatewayText({ phone, message });
    } catch (e) {
      return { ok: false, error: errorMessage(e) };
    }
  };

  let sent = await sendParentMessages(row, result, { send, persist, gap: waitAutoSendGap });
  const message = buildStaffMessage(row, result);
  for (const id of CLUB_STAFF_IDS) {
    if (notify[id] === 'gitti') continue;
    const r = await send((users || []).find((u) => u.id === id)?.phone, message);
    notify[id] = r.ok ? 'gitti' : String(r.error || 'gitmedi').slice(0, 120);
    if (r.ok) sent += 1;
    await persist();
    if (r.ok) await waitAutoSendGap();
  }
  await persist();
  const all = CLUB_STAFF_IDS.every((id) => notify[id] === 'gitti') && result.students.every((s) => !parentPending(s).length);
  const gaveUp = !all && result.notify_tries >= MAX_NOTIFY_TRIES;
  await save(rowId, { club_notify: all ? 'gonderildi' : gaveUp ? 'hata' : 'bekliyor' });
  if (gaveUp) await warnParentFailed(row, result);
  return { sent };
}

/** Webhook'tan çağrılır: siteye hemen yanıt döner, iş arkada sürer. */
export async function queueClubRegistration(row) {
  if (!row?.id || !(row.club_details || isClubPackage(row.package_id))) return;
  if (!Object.prototype.hasOwnProperty.call(row, 'club_state') || row.club_state) return;
  const task = processClubRow(row).catch((e) => console.error('[deneme-kulubu]', row.id, errorMessage(e)));
  try {
    const { waitUntil } = await import('@vercel/functions');
    waitUntil(task);
  } catch {
    await task;
  }
}

export async function runClubSweep() {
  const out = { processed: 0, stuck: 0, notified: 0 };
  const old = (ms) => new Date(Date.now() - ms).toISOString();

  // Yalnız yeni formla gelen kayıtlar; eski ödemeler (club_details boş) işlenmez.
  const missed = await supabaseAdmin
    .from(TABLE)
    .select('*')
    .eq('status', 'paid')
    .is('club_state', null)
    .not('club_details', 'is', null)
    .lt('paid_at', old(2 * 60 * 1000))
    .limit(3);
  if (missed.error) {
    if (clubColumnsMissing(missed.error)) return { ...out, skipped: 'kolonlar_yok' };
    throw missed.error;
  }
  for (const row of missed.data || []) {
    const r = await processClubRow(row);
    if (r.ok) out.processed += 1;
  }

  const stuck = await supabaseAdmin
    .from(TABLE)
    .update({ club_state: 'kontrol', club_updated_at: nowIso() })
    .eq('club_state', 'isleniyor')
    .lt('club_updated_at', old(STUCK_MS))
    .select();
  if (stuck.error) throw stuck.error;
  for (const row of stuck.data || []) {
    out.stuck += 1;
    await finish(row, {
      ...(row.club_result || {}),
      students: row.club_result?.students || [],
      problem: 'İşlem yarıda kaldı. Sipariş vermeden önce satıcı panelinde bu veliye sipariş açılmış mı bakın.'
    });
  }

  await supabaseAdmin
    .from(TABLE)
    .update({ club_notify: 'bekliyor' })
    .eq('club_notify', 'gonderiliyor')
    .lt('club_updated_at', old(STUCK_MS));
  if (!isStaffQuietHour()) {
    const waiting = await supabaseAdmin.from(TABLE).select('id').eq('club_notify', 'bekliyor').limit(5);
    if (waiting.error) throw waiting.error;
    for (const row of waiting.data || []) out.notified += (await sendStaffWhatsApp(row.id)).sent;
  }
  return out;
}
