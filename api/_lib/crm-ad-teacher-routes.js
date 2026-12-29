/**
 * Reklam → öğretmen yönlendirmesi.
 *
 * Yönetici CRM'de "şu reklamdan gelen aday → şu öğretmen" kuralı tanımlar.
 * O reklamdan yeni bir aday gelince:
 *   - öğretmene WhatsApp'tan (süper admin QR hattı, ücretsiz) aday bilgisiyle mesaj gider;
 *   - kural "yalnız bu öğretmene düşsün" diyorsa (varsayılan) aday + sohbet o öğretmene atanır ve
 *     is_exclusive olur: diğer temsilciler görmez, yöneticiler görür (öğretmenin CRM erişimi varsa).
 * CRM erişimi olmayan öğretmende ya da seçenek kapalıyken aday genel gelen kutusunda kalır.
 *
 * Eşleşme türleri:
 *   ad_id    → Meta reklam kimliği birebir (Click-to-WhatsApp / Instagram reklamı)
 *   headline → reklam başlığı şu metni içerir (aynı başlıklı yeni reklamları da yakalar)
 *   web      → web formu sayfa adresi / kampanya bilgisi şu metni içerir (Google reklamı, ör. gad_campaignid=…)
 *
 * Tekrar gönderim yok: her aday + öğretmen için crm_staff_alert_log'a tek kayıt (dedupe_key UNIQUE).
 * Gece 23:00–08:00 arası mesaj bekletilir; 5 dakikalık zamanlanmış görev sabah 08:00'de gönderir.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { foldTr } from './turkish-search.js';
import { normalizePhoneToE164 } from './phone-whatsapp.js';

export const AD_TEACHER_EVENT = 'ad_teacher';
export const MATCH_TYPES = new Set(['ad_id', 'headline', 'web']);
export const AD_TEACHER_QUIET_START = 23;
export const AD_TEACHER_QUIET_END = 8;
/** Zamanlanmış görev bu kadar geriye bakar (gece bekleyenler sabah gider) */
export const LOOKBACK_MS = 14 * 60 * 60 * 1000;
/** Başarısız gönderim bu süre içinde yeniden denenir */
export const RETRY_WINDOW_MS = 60 * 60 * 1000;
const CRM_BASE = 'https://www.dersonlinevipkocluk.com';
const WEB_SOURCES = new Set(['website_form_ad', 'website_form']);

/* ───────────── Saf yardımcılar (test edilir) ───────────── */

export function istanbulHourOf(now = Date.now()) {
  return (
    Number(
      new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hour12: false }).format(new Date(now))
    ) % 24
  );
}

export function isAdTeacherQuietHour(now = Date.now()) {
  const h = istanbulHourOf(now);
  return h >= AD_TEACHER_QUIET_START || h < AD_TEACHER_QUIET_END;
}

/** Sohbetin reklam bilgisinden eşleşme için gereken alanlar */
export function adInfoFromConversation(conv) {
  const d = conv?.ad_source_data && typeof conv.ad_source_data === 'object' ? conv.ad_source_data : {};
  const adId = String(d.ad_id || d.source_id || '').trim();
  const headline = String(d.headline || '').trim();
  return { adId, headline, isAd: Boolean(adId || d.ctwa_clid || d.campaign_id) };
}

/** Bir kural bu reklam/form ile eşleşiyor mu */
export function routeMatches(route, { adId = '', headline = '', webText = '', createdAt = null } = {}) {
  if (!route || route.is_active === false) return false;
  // Kural, tanımlandığı andan sonra gelen adaylara uygulanır (eski adaylara toplu mesaj gitmesin)
  if (createdAt && route.created_at && new Date(createdAt).getTime() < new Date(route.created_at).getTime()) return false;
  const value = String(route.match_value || '').trim();
  if (!value) return false;
  if (route.match_type === 'ad_id') return Boolean(adId) && adId === value;
  if (route.match_type === 'headline') return Boolean(headline) && foldTr(headline).includes(foldTr(value));
  if (route.match_type === 'web') return Boolean(webText) && foldTr(webText).includes(foldTr(value));
  return false;
}

/**
 * Eşleşen kurallar: aynı öğretmen bir kez. Reklam kimliği kuralı başlık kuralından önce gelir.
 */
export function pickRoutes(routes, info) {
  const order = { ad_id: 0, headline: 1, web: 2 };
  const hits = (routes || [])
    .filter((r) => routeMatches(r, info))
    .sort((a, b) => (order[a.match_type] ?? 9) - (order[b.match_type] ?? 9));
  const seen = new Set();
  return hits.filter((r) => {
    const k = String(r.teacher_user_id);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function displayPhoneTr(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  const n = d.startsWith('90') ? d.slice(2) : d.startsWith('0') ? d.slice(1) : d;
  return n.length === 10 ? `0${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6, 8)} ${n.slice(8)}` : String(raw || '').trim();
}

/** "Merve Yurdakul" → "Merve Hocam" */
export function teacherSalutation(name) {
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  if (!first) return 'Hocam';
  const pretty = first.charAt(0).toLocaleUpperCase('tr-TR') + first.slice(1).toLocaleLowerCase('tr-TR');
  return `${pretty} Hocam`;
}

function oneLine(s, max) {
  return String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Öğretmene giden WhatsApp metni */
export function buildTeacherMessage({ teacherName, contactName, studentName, phone, grade, adLabel, channel, snippet, link }) {
  const lines = [
    `${teacherSalutation(teacherName)}, merhaba.`,
    'Özel ders isteyen bir öğrencimiz var. Lütfen öğrencimizle hemen iletişim kurunuz ve ardından CRM sistemine bilgiyi acil olarak giriniz.',
    ''
  ];
  const who = oneLine(contactName, 60);
  const student = oneLine(studentName, 60);
  if (who) lines.push(`👤 ${who}${student && student !== who ? ` (öğrenci: ${student})` : ''}`);
  else if (student) lines.push(`👤 Öğrenci: ${student}`);
  if (phone) lines.push(`📞 ${displayPhoneTr(phone)}`);
  if (grade) lines.push(`🎓 ${oneLine(grade, 40)}`);
  if (adLabel) lines.push(`📣 Reklam: ${oneLine(adLabel, 80)}${channel ? ` (${channel})` : ''}`);
  const msg = oneLine(snippet, 160);
  if (msg) lines.push(`💬 "${msg}"`);
  if (link) lines.push('', `CRM: ${link}`);
  return lines.join('\n');
}

const CHANNEL_TR = { whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook', website: 'Web formu' };

/* ───────────── Veritabanı ───────────── */

export async function listAdTeacherRoutes(institutionId, { activeOnly = false } = {}) {
  let q = supabaseAdmin
    .from('crm_ad_teacher_routes')
    .select('*')
    .eq('institution_id', String(institutionId))
    .order('created_at', { ascending: true });
  if (activeOnly) q = q.eq('is_active', true);
  const { data, error } = await q;
  if (error) {
    // Tablo henüz oluşturulmadıysa akış bozulmasın
    if (/crm_ad_teacher_routes/.test(String(error.message || ''))) return [];
    throw error;
  }
  return data || [];
}

export async function saveAdTeacherRoute(institutionId, input, actorId = null) {
  const matchType = String(input.match_type || '').trim();
  const matchValue = String(input.match_value || '').trim().slice(0, 300);
  const teacher = String(input.teacher_user_id || '').trim();
  if (!MATCH_TYPES.has(matchType)) return { error: 'Eşleşme türü geçersiz' };
  if (!matchValue) return { error: 'Reklam / sayfa bilgisi boş olamaz' };
  if (!teacher) return { error: 'Öğretmen seçin' };
  const row = {
    institution_id: String(institutionId),
    match_type: matchType,
    match_value: matchValue,
    label: String(input.label || '').trim().slice(0, 200) || null,
    teacher_user_id: teacher,
    notify_whatsapp: input.notify_whatsapp !== false,
    assign_to_teacher: input.assign_to_teacher !== false,
    is_active: input.is_active !== false,
    updated_at: new Date().toISOString()
  };
  const id = String(input.id || '').trim();
  if (id) {
    const { error } = await supabaseAdmin
      .from('crm_ad_teacher_routes')
      .update(row)
      .eq('id', id)
      .eq('institution_id', String(institutionId));
    if (error) throw error;
    return { id };
  }
  const { data, error } = await supabaseAdmin
    .from('crm_ad_teacher_routes')
    .insert({ ...row, created_by: actorId })
    .select('id')
    .single();
  if (error) throw error;
  return { id: data.id };
}

export async function deleteAdTeacherRoute(institutionId, id) {
  const { error } = await supabaseAdmin
    .from('crm_ad_teacher_routes')
    .delete()
    .eq('id', String(id))
    .eq('institution_id', String(institutionId));
  if (error) throw error;
}

/** Öğretmen seçimi: aktif öğretmen / koç rolündeki herkes (telefon + CRM erişimi bilgisiyle) */
export async function listRoutableTeachers(institutionId) {
  const { data: users } = await supabaseAdmin
    .from('users')
    .select('id, name, role, roles, phone, institution_id, is_active')
    .eq('is_active', true)
    .limit(2000);
  const inst = String(institutionId || '');
  const list = (users || []).filter((u) => {
    const roles = new Set([String(u.role || ''), ...(Array.isArray(u.roles) ? u.roles.map(String) : [])]);
    if (!roles.has('teacher') && !roles.has('coach')) return false;
    const ui = String(u.institution_id || '').trim();
    return !inst || !ui || ui === inst;
  });
  const ids = list.map((u) => String(u.id));
  const { data: assigns } = ids.length
    ? await supabaseAdmin.from('crm_user_assignments').select('user_id, is_active').in('user_id', ids)
    : { data: [] };
  const crm = new Set((assigns || []).filter((a) => a.is_active !== false).map((a) => String(a.user_id)));
  return list
    .map((u) => ({
      id: String(u.id),
      name: u.name || 'İsimsiz',
      has_phone: Boolean(normalizePhoneToE164(u.phone || '')),
      has_crm: crm.has(String(u.id))
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

/** Seçim ekranı: son 60 günde aday getiren reklamlar (kimlik + başlık + sayı) */
export async function listRecentAds(institutionId, { days = 60 } = {}) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data } = await supabaseAdmin
    .from('crm_conversations')
    .select('channel, ad_source_data, created_at')
    .eq('institution_id', String(institutionId))
    .eq('origin', 'ad')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(5000);
  const byId = new Map();
  for (const c of data || []) {
    const { adId, headline } = adInfoFromConversation(c);
    if (!adId) continue;
    const cur = byId.get(adId) || { ad_id: adId, headlines: new Map(), channels: new Set(), count: 0, last_at: c.created_at };
    cur.count += 1;
    if (headline) cur.headlines.set(headline, (cur.headlines.get(headline) || 0) + 1);
    if (c.channel) cur.channels.add(c.channel);
    byId.set(adId, cur);
  }
  return [...byId.values()]
    .map((a) => ({
      ad_id: a.ad_id,
      // En sık görülen başlık (WhatsApp'ta çoğu zaman reklam metni, bazen sayfa adı)
      headline: [...a.headlines.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] || '',
      channels: [...a.channels],
      count: a.count,
      last_at: a.last_at
    }))
    .sort((x, y) => y.count - x.count)
    .slice(0, 80);
}

async function loadTeacher(userId) {
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('id, name, phone, is_active')
    .eq('id', String(userId))
    .maybeSingle();
  if (!user || user.is_active === false) return null;
  const { data: assign } = await supabaseAdmin
    .from('crm_user_assignments')
    .select('user_id, is_active')
    .eq('user_id', String(userId))
    .maybeSingle();
  return {
    id: String(user.id),
    name: user.name || '',
    phone: normalizePhoneToE164(user.phone || ''),
    hasCrm: Boolean(assign && assign.is_active !== false)
  };
}

async function loadLead(leadId) {
  if (!leadId) return null;
  const { data } = await supabaseAdmin
    .from('registration_leads')
    .select(
      'id, institution_id, full_name, parent_full_name, phone, normalized_phone, grade_program, interested_package, source, notes, last_inbound_snippet, is_internal, deleted_at, created_at'
    )
    .eq('id', String(leadId))
    .maybeSingle();
  return data || null;
}

async function gradeLabel(code) {
  if (!code || code === 'unspecified') return '';
  try {
    const { GRADE_PROGRAM_LABELS } = await import('./registration-tracking-utils.js');
    return GRADE_PROGRAM_LABELS[code] || code;
  } catch {
    return code;
  }
}

/** Adayı üstlenecek kural (CRM erişimi olan + atama açık) öne alınır */
async function exclusiveFirst(matched) {
  for (const r of matched) {
    if (r.assign_to_teacher && (await loadTeacher(r.teacher_user_id))?.hasCrm) return [r, ...matched.filter((x) => x !== r)];
  }
  return matched;
}

/**
 * Sıra dağıtımından önce çağrılır: kurala uyan sohbeti öğretmene verir (mesaj göndermez).
 * @returns {Promise<string|null>} öğretmenin kimliği; kural yoksa ya da aday daha önce atanmışsa null
 */
export async function claimAdConversation(conversation, { adClickAt = null } = {}) {
  if (!conversation?.id || conversation.is_internal) return null;
  const info = adInfoFromConversation(conversation);
  if (!info.isAd) return null;
  const routes = await listAdTeacherRoutes(conversation.institution_id, { activeOnly: true });
  const [route] = await exclusiveFirst(pickRoutes(routes, { ...info, createdAt: adClickAt || conversation.created_at || null }));
  if (!route?.assign_to_teacher) return null;
  const teacher = await loadTeacher(route.teacher_user_id);
  if (!teacher?.hasCrm) return null;
  const lead = await loadLead(conversation.lead_id);
  if (lead?.is_internal || lead?.deleted_at) return null;
  return (await assignOnce({ lead, conversation, teacherId: teacher.id })) ? teacher.id : null;
}

/**
 * Tek aday için yönlendirme. Kayıt anahtarı: ad_teacher:<lead|conv>:<öğretmen>.
 * @returns {Promise<Array<{ teacher: string, status: string, error?: string }>>}
 */
async function routeOne({ institutionId, key, info, routes, lead, conversation, now }) {
  const matched = await exclusiveFirst(pickRoutes(routes, info));
  if (!matched.length) return [];
  const results = [];
  let owner = null;
  for (const route of matched) {
    const teacher = await loadTeacher(route.teacher_user_id);
    if (!teacher) {
      results.push({ teacher: route.teacher_user_id, status: 'skipped', error: 'teacher_inactive' });
      continue;
    }

    // Aday yalnız bir öğretmenin olur (CRM erişimi olan ilk eşleşen); diğerlerine haber gitmez
    const exclusive = Boolean(route.assign_to_teacher && teacher.hasCrm);
    if (owner && owner !== teacher.id) {
      results.push({ teacher: teacher.id, status: 'skipped', error: 'exclusive_to_other' });
      continue;
    }
    if (exclusive) {
      owner = teacher.id;
      await assignOnce({ lead, conversation, teacherId: teacher.id });
    }

    if (route.notify_whatsapp === false) {
      results.push({ teacher: teacher.id, status: 'skipped', error: 'notify_off' });
      continue;
    }
    if (isAdTeacherQuietHour(now)) {
      results.push({ teacher: teacher.id, status: 'deferred', error: 'quiet_hours' });
      continue;
    }
    results.push(await sendTeacherWhatsApp({ institutionId, key, teacher, route, info, lead, conversation, now }));
  }
  return results;
}

/** Atama: sohbet ve aday öğretmene geçer. Aynı aday için yalnız ilk yönlendirmede yapılır. */
async function assignOnce({ lead, conversation, teacherId }) {
  const marker = `ad_teacher_assign:${conversation?.id ? `conv:${conversation.id}` : `lead:${lead?.id}`}`;
  const { error } = await supabaseAdmin.from('crm_staff_alert_log').insert({
    institution_id: lead?.institution_id || conversation?.institution_id || null,
    user_id: teacherId,
    event_type: 'ad_teacher_assign',
    dedupe_key: marker,
    summary: 'Reklam kuralıyla öğretmene atandı',
    status: 'sent'
  });
  if (error) return false; // daha önce atanmış (ya da elle değiştirilmiş) → dokunma
  const patch = { assigned_user_id: teacherId, is_exclusive: true };
  if (lead?.id) {
    await supabaseAdmin.from('registration_leads').update(patch).eq('id', lead.id);
    await supabaseAdmin.from('crm_conversations').update(patch).eq('lead_id', lead.id);
  }
  // Aday kartına bağı henüz yazılmamış sohbet de kapsansın
  if (conversation?.id) await supabaseAdmin.from('crm_conversations').update(patch).eq('id', conversation.id);
  return true;
}

async function sendTeacherWhatsApp({ institutionId, key, teacher, route, info, lead, conversation, now }) {
  if (!teacher.phone) return { teacher: teacher.id, status: 'skipped', error: 'teacher_no_phone' };
  const dedupeKey = `ad_teacher:${key}:${teacher.id}`;
  const contactName = lead?.parent_full_name || conversation?.contact_name || lead?.full_name || '';
  const adLabel = route.label || info.headline || (route.match_type === 'web' ? 'Web formu' : route.match_value);
  const channel = CHANNEL_TR[conversation?.channel] || (info.webText ? 'Web formu' : '');
  const link = teacher.hasCrm
    ? conversation?.id
      ? `${CRM_BASE}/crm/inbox?c=${encodeURIComponent(conversation.id)}`
      : `${CRM_BASE}/crm`
    : '';
  const text = buildTeacherMessage({
    teacherName: teacher.name,
    contactName,
    studentName: lead?.full_name && lead.full_name !== contactName ? lead.full_name : '',
    phone: lead?.phone || lead?.normalized_phone || (conversation?.channel === 'whatsapp' ? conversation?.contact_identifier : ''),
    grade: await gradeLabel(lead?.grade_program),
    adLabel,
    channel,
    snippet: info.snippet || lead?.last_inbound_snippet || conversation?.last_message_preview || '',
    link
  });

  // Önce kayıt (UNIQUE) → aynı aday aynı öğretmene iki kez gitmez. Başarısız kayıt 1 saat içinde yeniden denenir.
  let logId = null;
  const { data: ins, error: insErr } = await supabaseAdmin
    .from('crm_staff_alert_log')
    .insert({
      institution_id: institutionId,
      user_id: teacher.id,
      event_type: AD_TEACHER_EVENT,
      dedupe_key: dedupeKey,
      to_phone: teacher.phone,
      summary: `${contactName || 'Aday'} — ${adLabel}`.slice(0, 300),
      status: 'pending'
    })
    .select('id')
    .single();
  if (insErr) {
    if (String(insErr.code) !== '23505') return { teacher: teacher.id, status: 'failed', error: insErr.message };
    const { data: prev } = await supabaseAdmin
      .from('crm_staff_alert_log')
      .select('id, status, created_at')
      .eq('dedupe_key', dedupeKey)
      .maybeSingle();
    const retryable =
      prev?.status === 'failed' && now - new Date(prev.created_at).getTime() < RETRY_WINDOW_MS;
    if (!retryable) return { teacher: teacher.id, status: 'duplicate' };
    // Yarış olmasın: yalnız hâlâ "failed" ise bu çağrı üstlenir
    const { data: claimed } = await supabaseAdmin
      .from('crm_staff_alert_log')
      .update({ status: 'pending', error: null })
      .eq('id', prev.id)
      .eq('status', 'failed')
      .select('id');
    if (!claimed?.length) return { teacher: teacher.id, status: 'duplicate' };
    logId = prev.id;
  } else {
    logId = ins.id;
  }

  try {
    const { sendCrmGatewayText } = await import('./crm-gateway-send.js');
    const sent = await sendCrmGatewayText({ phone: teacher.phone, message: text });
    if (!sent.ok) throw new Error(sent.error || 'gateway_send_failed');
    await supabaseAdmin
      .from('crm_staff_alert_log')
      .update({ status: 'sent', meta_message_id: sent.sid || null, error: null })
      .eq('id', logId);
    return { teacher: teacher.id, status: 'sent' };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await supabaseAdmin.from('crm_staff_alert_log').update({ status: 'failed', error: msg.slice(0, 500) }).eq('id', logId);
    return { teacher: teacher.id, status: 'failed', error: msg };
  }
}

/** Lead'in web formu metni (sayfa adresi, kampanya, paket) */
export function webTextOfLead(lead) {
  if (!lead || !WEB_SOURCES.has(String(lead.source || ''))) return '';
  return [lead.notes, lead.interested_package].filter(Boolean).join(' ');
}

/**
 * Gelen kutusu: yeni reklam sohbeti (ya da reklam bilgisiyle gelen mesaj) sonrası çağrılır.
 * Hata akışı bozmaz.
 */
export async function routeAdConversation(conversation, { snippet = '', now = Date.now(), adClickAt = null } = {}) {
  try {
    if (!conversation?.id || conversation.is_internal) return [];
    const info = adInfoFromConversation(conversation);
    if (!info.isAd) return [];
    const inst = String(conversation.institution_id || '');
    const routes = await listAdTeacherRoutes(inst, { activeOnly: true });
    if (!routes.length) return [];
    const lead = await loadLead(conversation.lead_id);
    if (lead?.is_internal || lead?.deleted_at) return [];
    return await routeOne({
      institutionId: inst,
      // Sohbet anahtarı sabit: ilk anda aday kartı henüz bağlı olmasa da yedek görev aynı kaydı bulur
      key: `conv:${conversation.id}`,
      // Eski bir sohbet yeni bir reklama tıkladıysa tıklama anı esas alınır
      info: { ...info, snippet, createdAt: adClickAt || conversation.created_at || null },
      routes,
      lead,
      conversation,
      now
    });
  } catch (e) {
    console.warn('[ad-teacher] sohbet:', e instanceof Error ? e.message : e);
    return [];
  }
}

/** Web formu (Google / Meta reklam sayfası) adayı */
export async function routeWebLead(leadId, { now = Date.now() } = {}) {
  try {
    const lead = await loadLead(leadId);
    if (!lead || lead.is_internal || lead.deleted_at) return [];
    const webText = webTextOfLead(lead);
    if (!webText) return [];
    const routes = (await listAdTeacherRoutes(lead.institution_id, { activeOnly: true })).filter((r) => r.match_type === 'web');
    if (!routes.length) return [];
    return await routeOne({
      institutionId: String(lead.institution_id),
      key: `lead:${lead.id}`,
      info: { webText, snippet: lead.last_inbound_snippet || '', createdAt: lead.created_at },
      routes,
      lead,
      conversation: null,
      now
    });
  } catch (e) {
    console.warn('[ad-teacher] web formu:', e instanceof Error ? e.message : e);
    return [];
  }
}

/**
 * 5 dakikalık yedek: son 14 saatte gelen reklam adaylarını tarar.
 * Anında gönderim kaçtıysa, gece bekletildiyse ya da gönderim başarısız olduysa burada gider.
 */
export async function runAdTeacherRoutingJob({ now = Date.now() } = {}) {
  const out = { institutions: 0, sent: 0, failed: 0, deferred: 0, checked: 0 };
  const { data: rows, error } = await supabaseAdmin
    .from('crm_ad_teacher_routes')
    .select('institution_id')
    .eq('is_active', true);
  if (error) return { ...out, note: 'routes_table_missing' };
  const insts = [...new Set((rows || []).map((r) => String(r.institution_id)))];
  const since = new Date(now - LOOKBACK_MS).toISOString();
  const tally = (list) => {
    for (const r of list) {
      if (r.status === 'sent') out.sent += 1;
      else if (r.status === 'failed') out.failed += 1;
      else if (r.status === 'deferred') out.deferred += 1;
    }
  };

  for (const inst of insts) {
    out.institutions += 1;
    const routes = await listAdTeacherRoutes(inst, { activeOnly: true });
    if (!routes.length) continue;

    const { data: convs } = await supabaseAdmin
      .from('crm_conversations')
      .select('id, institution_id, channel, contact_name, contact_identifier, lead_id, ad_source_data, last_message_preview, is_internal, created_at')
      .eq('institution_id', inst)
      .eq('origin', 'ad')
      .eq('is_internal', false)
      .gte('created_at', since)
      .limit(300);
    for (const c of convs || []) {
      const info = { ...adInfoFromConversation(c), createdAt: c.created_at };
      if (!pickRoutes(routes, info).length) continue;
      out.checked += 1;
      tally(await routeAdConversation(c, { snippet: c.last_message_preview || '', now }));
    }

    if (routes.some((r) => r.match_type === 'web')) {
      const { data: leads } = await supabaseAdmin
        .from('registration_leads')
        .select('id')
        .eq('institution_id', inst)
        .in('source', [...WEB_SOURCES])
        .eq('is_internal', false)
        .is('deleted_at', null)
        .gte('created_at', since)
        .limit(300);
      for (const l of leads || []) {
        out.checked += 1;
        tally(await routeWebLead(l.id, { now }));
      }
    }
  }
  return out;
}

/* ───────────── Geçmiş adayların listesi (tek seferlik) ───────────── */

export const BACKLOG_EVENT = 'ad_teacher_backlog';
/** Listeye girmeyen aşamalar: kesin kayıt ve olumsuz sonuçlananlar */
export const BACKLOG_CLOSED_STAGES = new Set(['confirmed', 'lost']);
const BACKLOG_STAGE_TR = {
  new_lead: 'Yeni aday',
  first_contact_pending: 'İlk görüşme yapılacak',
  first_contact_completed: 'İlk görüşme yapıldı',
  presentation_scheduled: 'Tanıtım planlandı',
  trial_lesson_scheduled: 'Deneme dersi planlandı',
  trial_lesson_completed: 'Deneme dersi yapıldı',
  offer_sent: 'Fiyat verildi',
  considering: 'Veli düşünüyor',
  follow_up: 'Tekrar aranacak',
  payment_pending: 'Ödeme bekleniyor',
  postponed: 'Daha sonra aranacak',
  needs_identified: 'İhtiyaç belirlendi',
  program_offered: 'Program önerildi',
  spouse_discussion: 'Eşiyle görüşecek',
  registration_pending: 'Kayıt bekliyor',
  no_response: 'Cevap vermiyor',
  unreachable: 'Ulaşılamadı',
  not_interested: 'İlgilenmiyor'
};
const BACKLOG_GRADE_TR = {
  grade_2: '2. sınıf', grade_3: '3. sınıf', grade_4: '4. sınıf', grade_5: '5. sınıf', grade_6: '6. sınıf',
  grade_7: '7. sınıf', lgs: '8. sınıf', grade_9: '9. sınıf', grade_10: '10. sınıf', grade_11: '11. sınıf',
  grade_12: '12. sınıf'
};

/** Yalnız gerçek bir ad (harf içeren, e-posta olmayan); yoksa "İsimsiz" */
export function backlogName(raw) {
  // NFKC: süslü harfler (𝐸𝒹𝒶) düz harfe döner
  const s = String(raw || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!/[A-Za-zÇĞİÖŞÜçğıöşü]{2}/.test(s) || s.includes('@')) return 'İsimsiz';
  return s.slice(0, 40);
}

/** Türk cep numarası → "0532 123 45 67"; gizli numara (TR.…, IG kimliği) → '' */
export function backlogPhone(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  const n = d.length === 12 && d.startsWith('90') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : '';
  if (n.length !== 10 || !n.startsWith('5')) return '';
  return `0${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6, 8)} ${n.slice(8)}`;
}

/** "30.11" (İstanbul saatiyle; Node'un yerel ayar verisine bağlı kalmasın diye elle) */
export function ddmm(iso) {
  const [, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(iso)).split('-');
  return `${d}.${m}`;
}

/**
 * Saf: aday satırlarından öğretmene giden liste mesajı.
 * rows: [{ created_at, name, phone_raw, grade_program, stage, conversation_id }]
 * missed: hat kopukken bildirilemeyenler. Numarası gizli olanlar CRM bağlantısıyla ayrıca yazılır.
 */
export function buildBacklogMessage({ teacherName, adLabel, rows, missed = false }) {
  const kept = [];
  const hidden = [];
  let noPhone = 0;
  let closed = 0;
  for (const r of rows || []) {
    const phone = backlogPhone(r.phone_raw);
    if (!phone) {
      if (missed && r.conversation_id && !BACKLOG_CLOSED_STAGES.has(String(r.stage || ''))) hidden.push(r);
      else noPhone += 1;
      continue;
    }
    if (BACKLOG_CLOSED_STAGES.has(String(r.stage || ''))) {
      closed += 1;
      continue;
    }
    kept.push({ ...r, phone });
  }
  kept.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  hidden.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const dates = [...kept, ...hidden].map((r) => r.created_at).sort((a, b) => new Date(a) - new Date(b));
  const first = dates.length ? ddmm(dates[0]) : '';
  const last = dates.length ? ddmm(dates[dates.length - 1]) : '';
  const range = first && last ? `${first} – ${last} arasında ` : '';
  const ad = oneLine(adLabel, 80) || 'Reklamınız';
  const lines = [
    `${teacherSalutation(teacherName)}, merhaba.`,
    missed
      ? `Bildirim hattımızdaki bir kopukluk nedeniyle ${ad} üzerinden ${range}yazan şu veliler size zamanında bildirilemedi. Durumu yazanlarla görüşülmüş olabilir; aramadan önce CRM'deki yazışmaya bakınız. Lütfen sırayla arayıp görüşme sonucunu CRM'e giriniz.`
      : `${ad} üzerinden ${range}bize yazan velilerin listesi aşağıdadır. Lütfen sırayla arayıp görüşme sonucunu CRM'e giriniz.`,
    ''
  ];
  kept.forEach((r, i) => {
    const grade = BACKLOG_GRADE_TR[r.grade_program] || '';
    const stage = BACKLOG_STAGE_TR[r.stage] || '';
    lines.push(
      `${i + 1}. ${backlogName(r.name)} – ${r.phone}${grade ? ` – ${grade}` : ''}${stage ? ` – ${stage}` : ''} (${ddmm(r.created_at)})`
    );
  });
  if (hidden.length) {
    lines.push('', 'Telefon numarası görünmeyenler (CRM üzerinden yazınız):');
    for (const r of hidden) {
      lines.push(`• ${backlogName(r.name)} (${ddmm(r.created_at)}): ${CRM_BASE}/crm/inbox?c=${encodeURIComponent(r.conversation_id)}`);
    }
  }
  lines.push('', 'Bundan sonra bu reklamdan gelen her yeni veli size otomatik olarak WhatsApp\'tan bildirilecek.');
  return { text: lines.join('\n'), count: kept.length + hidden.length, skipped_no_phone: noPhone, skipped_closed: closed };
}

/** Kurala uyan, kural tanımlanmadan ÖNCE gelmiş adaylar (son 90 gün) */
async function backlogRows(route) {
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const before = route.created_at || new Date().toISOString();
  const out = [];
  if (route.match_type === 'web') {
    const { data: leads } = await supabaseAdmin
      .from('registration_leads')
      .select('id, created_at, full_name, parent_full_name, phone, normalized_phone, grade_program, stage, source, notes, interested_package, is_internal, deleted_at')
      .eq('institution_id', String(route.institution_id))
      .in('source', [...WEB_SOURCES])
      .eq('is_internal', false)
      .is('deleted_at', null)
      .gte('created_at', since)
      .lt('created_at', before)
      .limit(1000);
    for (const l of leads || []) {
      if (!routeMatches({ ...route, created_at: null }, { webText: webTextOfLead(l) })) continue;
      out.push({
        created_at: l.created_at,
        name: l.parent_full_name || l.full_name,
        phone_raw: l.phone || l.normalized_phone,
        grade_program: l.grade_program,
        stage: l.stage
      });
    }
    return out;
  }
  let q = supabaseAdmin
    .from('crm_conversations')
    .select('id, created_at, contact_name, contact_identifier, channel, lead_id, ad_source_data, is_internal')
    .eq('institution_id', String(route.institution_id))
    .eq('origin', 'ad')
    .eq('is_internal', false)
    .gte('created_at', since)
    .lt('created_at', before)
    .limit(2000);
  if (route.match_type === 'ad_id') q = q.eq('ad_source_data->>ad_id', String(route.match_value));
  const { data: convs } = await q;
  const hits = (convs || []).filter((c) => routeMatches({ ...route, created_at: null }, adInfoFromConversation(c)));
  const leadIds = [...new Set(hits.map((c) => c.lead_id).filter(Boolean))];
  const leadById = new Map();
  for (let i = 0; i < leadIds.length; i += 200) {
    const { data } = await supabaseAdmin
      .from('registration_leads')
      .select('id, full_name, parent_full_name, phone, normalized_phone, grade_program, stage, deleted_at, is_internal')
      .in('id', leadIds.slice(i, i + 200));
    for (const l of data || []) leadById.set(String(l.id), l);
  }
  const seenPhone = new Set();
  for (const c of hits) {
    const l = c.lead_id ? leadById.get(String(c.lead_id)) : null;
    if (l?.deleted_at || l?.is_internal) continue;
    const phoneRaw = l?.phone || l?.normalized_phone || (c.channel === 'whatsapp' ? c.contact_identifier : '');
    const key = backlogPhone(phoneRaw) || `conv:${c.id}`;
    if (seenPhone.has(key)) continue;
    seenPhone.add(key);
    out.push({
      created_at: c.created_at,
      name: l?.parent_full_name || c.contact_name || l?.full_name,
      phone_raw: phoneRaw,
      grade_program: l?.grade_program,
      stage: l?.stage
    });
  }
  return out;
}

export const MISSED_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

/** Saf: başarısız bildirim anahtarı → { kind: 'conv' | 'lead', id } */
export function parseAdTeacherKey(dedupeKey) {
  const m = /^ad_teacher:(conv|lead):([^:]+):/.exec(String(dedupeKey || ''));
  return m ? { kind: m[1], id: m[2] } : null;
}

/** Bu kuralın öğretmenine gönderilemeyen (failed) bildirimlerin adayları; log_id ile */
async function missedRows(route) {
  const { data: logs, error } = await supabaseAdmin
    .from('crm_staff_alert_log')
    .select('id, dedupe_key, created_at')
    .eq('institution_id', String(route.institution_id))
    .eq('user_id', String(route.teacher_user_id))
    .eq('event_type', AD_TEACHER_EVENT)
    .eq('status', 'failed')
    .gte('created_at', new Date(Date.now() - MISSED_LOOKBACK_MS).toISOString())
    .order('created_at', { ascending: true })
    .limit(150);
  if (error) throw error;
  const keys = (logs || []).map((l) => ({ log: l, key: parseAdTeacherKey(l.dedupe_key) })).filter((x) => x.key);
  const idsOf = (kind) => [...new Set(keys.filter((x) => x.key.kind === kind).map((x) => x.key.id))];
  const convIds = idsOf('conv');
  const { data: convs } = convIds.length
    ? await supabaseAdmin
        .from('crm_conversations')
        .select('id, created_at, contact_name, contact_identifier, channel, lead_id, ad_source_data, is_internal, assigned_user_id')
        .in('id', convIds)
    : { data: [] };
  const convById = new Map((convs || []).map((c) => [String(c.id), c]));
  const leadIds = [...new Set([...idsOf('lead'), ...(convs || []).map((c) => c.lead_id).filter(Boolean).map(String)])];
  const { data: leads } = leadIds.length
    ? await supabaseAdmin
        .from('registration_leads')
        .select(
          'id, created_at, full_name, parent_full_name, phone, normalized_phone, grade_program, stage, source, notes, interested_package, deleted_at, is_internal, assigned_user_id'
        )
        .in('id', leadIds)
    : { data: [] };
  const leadById = new Map((leads || []).map((l) => [String(l.id), l]));
  const rows = [];
  let takenOver = 0;
  for (const { log, key } of keys) {
    const c = key.kind === 'conv' ? convById.get(key.id) : null;
    const l = key.kind === 'lead' ? leadById.get(key.id) : c?.lead_id ? leadById.get(String(c.lead_id)) : null;
    if (!c && !l) continue;
    if (c?.is_internal || l?.deleted_at || l?.is_internal) continue;
    const info = c ? adInfoFromConversation(c) : { webText: webTextOfLead(l) };
    if (!routeMatches({ ...route, is_active: true, created_at: null }, info)) continue;
    // Öğretmene atanan aday sonradan başkasına geçtiyse iki kişi aynı veliyi aramasın
    const owner = c ? c.assigned_user_id : l?.assigned_user_id;
    if (route.assign_to_teacher && owner && String(owner) !== String(route.teacher_user_id)) {
      takenOver += 1;
      continue;
    }
    rows.push({
      log_id: log.id,
      conversation_id: c?.id || null,
      created_at: c?.created_at || l.created_at,
      name: l?.parent_full_name || c?.contact_name || l?.full_name,
      phone_raw: l?.phone || l?.normalized_phone || (c?.channel === 'whatsapp' ? c.contact_identifier : ''),
      grade_program: l?.grade_program,
      stage: l?.stage
    });
  }
  return { rows, takenOver };
}

/** Önizleme: hat kopukken bildirilemeyenler (hiçbir şey göndermez) */
export async function previewRouteMissed(institutionId, routeId) {
  const route = await loadRoute(institutionId, routeId);
  if (!route) return { error: 'Kural bulunamadı' };
  const teacher = await loadTeacher(route.teacher_user_id);
  if (!teacher) return { error: 'Öğretmen bulunamadı ya da pasif' };
  const { rows, takenOver } = await missedRows(route);
  const built = buildBacklogMessage({ teacherName: teacher.name, adLabel: route.label || route.match_value, rows, missed: true });
  return {
    ...built,
    skipped_taken_over: takenOver,
    teacher_name: teacher.name,
    teacher_has_phone: Boolean(teacher.phone),
    total: rows.length
  };
}

/**
 * Gönder: tek mesaj. Önce başarısız kayıtlar üstlenilir (failed → pending); böylece 5 dakikalık görev
 * ya da ikinci bir tıklama aynı veliyi tekrar göndermez. Gönderim olmazsa kayıtlar eski haline döner.
 */
export async function sendRouteMissed(institutionId, routeId) {
  const route = await loadRoute(institutionId, routeId);
  if (!route) return { error: 'Kural bulunamadı' };
  const teacher = await loadTeacher(route.teacher_user_id);
  if (!teacher) return { error: 'Öğretmen bulunamadı ya da pasif' };
  if (!teacher.phone) return { error: 'Öğretmenin telefonu kayıtlı değil' };
  const { rows } = await missedRows(route);
  if (!rows.length) return { error: 'Bildirilmemiş aday yok' };
  const { data: claimed, error: claimErr } = await supabaseAdmin
    .from('crm_staff_alert_log')
    .update({ status: 'pending' })
    .in('id', rows.map((r) => r.log_id))
    .eq('status', 'failed')
    .select('id');
  if (claimErr) throw claimErr;
  const mine = new Set((claimed || []).map((r) => String(r.id)));
  const ids = [...mine];
  const release = (patch) => supabaseAdmin.from('crm_staff_alert_log').update(patch).in('id', ids);
  const built = buildBacklogMessage({
    teacherName: teacher.name,
    adLabel: route.label || route.match_value,
    rows: rows.filter((r) => mine.has(String(r.log_id))),
    missed: true
  });
  if (!built.count) {
    if (ids.length) await release({ status: 'failed' });
    return { error: 'Gönderilecek aday yok' };
  }
  let sent;
  try {
    const { sendCrmGatewayText } = await import('./crm-gateway-send.js');
    sent = await sendCrmGatewayText({ phone: teacher.phone, message: built.text });
  } catch (e) {
    sent = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (!sent.ok) {
    const msg = String(sent.error || 'gateway_send_failed');
    await release({ status: 'failed', error: msg.slice(0, 500) });
    return { error: `WhatsApp mesajı gönderilemedi: ${msg}` };
  }
  await release({ status: 'sent', meta_message_id: sent.sid || null, error: null });
  return { ok: true, count: built.count, teacher_name: teacher.name };
}

async function loadRoute(institutionId, routeId) {
  const { data } = await supabaseAdmin
    .from('crm_ad_teacher_routes')
    .select('*')
    .eq('id', String(routeId))
    .eq('institution_id', String(institutionId))
    .maybeSingle();
  return data || null;
}

/** Önizleme: gönderilecek metin ve sayılar (hiçbir şey göndermez) */
export async function previewRouteBacklog(institutionId, routeId) {
  const route = await loadRoute(institutionId, routeId);
  if (!route) return { error: 'Kural bulunamadı' };
  const teacher = await loadTeacher(route.teacher_user_id);
  if (!teacher) return { error: 'Öğretmen bulunamadı ya da pasif' };
  const rows = await backlogRows(route);
  const built = buildBacklogMessage({ teacherName: teacher.name, adLabel: route.label || route.match_value, rows });
  return { ...built, teacher_name: teacher.name, teacher_has_phone: Boolean(teacher.phone), total: rows.length };
}

/** Gönder: önizlemeyle aynı metin; aynı kural için günde bir kez */
export async function sendRouteBacklog(institutionId, routeId, { now = Date.now() } = {}) {
  const route = await loadRoute(institutionId, routeId);
  if (!route) return { error: 'Kural bulunamadı' };
  const teacher = await loadTeacher(route.teacher_user_id);
  if (!teacher) return { error: 'Öğretmen bulunamadı ya da pasif' };
  if (!teacher.phone) return { error: 'Öğretmenin telefonu kayıtlı değil' };
  const rows = await backlogRows(route);
  const built = buildBacklogMessage({ teacherName: teacher.name, adLabel: route.label || route.match_value, rows });
  if (!built.count) return { error: 'Gönderilecek aday yok' };
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(now));
  const { data: logRow, error: insErr } = await supabaseAdmin
    .from('crm_staff_alert_log')
    .insert({
      institution_id: String(institutionId),
      user_id: teacher.id,
      event_type: BACKLOG_EVENT,
      dedupe_key: `${BACKLOG_EVENT}:${route.id}:${day}`,
      to_phone: teacher.phone,
      summary: `Geçmiş aday listesi — ${built.count} kişi — ${route.label || route.match_value}`.slice(0, 300),
      status: 'pending'
    })
    .select('id')
    .single();
  if (insErr) {
    if (String(insErr.code) === '23505') return { error: 'Bu liste bugün bu öğretmene zaten gönderildi' };
    throw insErr;
  }
  try {
    const { sendCrmGatewayText } = await import('./crm-gateway-send.js');
    const sent = await sendCrmGatewayText({ phone: teacher.phone, message: built.text });
    if (!sent.ok) throw new Error(sent.error || 'gateway_send_failed');
    await supabaseAdmin.from('crm_staff_alert_log').update({ status: 'sent', meta_message_id: sent.sid || null }).eq('id', logRow.id);
    return { ok: true, count: built.count, teacher_name: teacher.name };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Başarısız kayıt silinir ki aynı gün yeniden denenebilsin
    await supabaseAdmin.from('crm_staff_alert_log').delete().eq('id', logRow.id);
    return { error: `WhatsApp mesajı gönderilemedi: ${msg}` };
  }
}
