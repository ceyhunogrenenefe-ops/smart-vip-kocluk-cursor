/**
 * Kayıt Takibi — WhatsApp / Instagram mesaj ingest
 * Telefon (WA) veya Instagram scoped id ile lead eşler; yoksa yeni lead açabilir.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { instagramAttachmentSummary, whatsappInboundBody } from './crm-inbound-labels.js';
import { upsertCrmMessage, extractAdSourceData, toMetaWaContactId } from './crm-inbox.js';
import {
  inferGradeProgramFromText,
  isKnownGradeProgram,
  normalizeTrPhone,
  phoneLookupVariants,
  shouldReplaceGradeProgram
} from './registration-tracking-utils.js';
import { normalizeInstagramMessagingEvent } from './instagram-messaging-normalize.js';
import { normalizeInstagramCommentChange } from './instagram-comments-normalize.js';
import { normalizeFacebookFeedCommentChange } from './facebook-comments-normalize.js';
import { autoMarkLeadInternal } from './crm-internal-contacts.js';
import { connectedInstitutionIds, isPlatformInstitutionId, resolveMetaConnection } from './crm-meta-connection.js';

function snippetOf(text, max = 140) {
  const s = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function isoFromWebhookTs(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return new Date().toISOString();
  // Meta: WA saniye; Instagram messaging çoğu zaman milisaniye
  const ms = n > 1e12 ? n : n * 1000;
  return new Date(ms).toISOString();
}

/** Panelde kullanılan ana kurum (Online Vip Dershane Ders ve Koçluk) */
const PRIMARY_REGISTRATION_INSTITUTION_ID = '73323d75-eea1-4552-8bba-d50555423589';

export async function resolveDefaultInstitutionId() {
  const envId = String(
    process.env.REGISTRATION_INBOUND_INSTITUTION_ID ||
      process.env.META_WHATSAPP_DEFAULT_INSTITUTION_ID ||
      process.env.DEFAULT_INSTITUTION_ID ||
      ''
  ).trim();
  if (envId) return envId;

  // Env yoksa: önce bilinen Online VIP kurumunu doğrula (yanlış kuruma lead yazmasın)
  try {
    const { data: primary } = await supabaseAdmin
      .from('institutions')
      .select('id')
      .eq('id', PRIMARY_REGISTRATION_INSTITUTION_ID)
      .maybeSingle();
    if (primary?.id) return primary.id;
  } catch {
    /* fallback */
  }

  try {
    const { data: byName } = await supabaseAdmin
      .from('institutions')
      .select('id, name')
      .ilike('name', '%Online Vip%')
      .limit(5);
    const preferred = (byName || []).find((r) => /dershane/i.test(String(r.name || ''))) || byName?.[0];
    if (preferred?.id) return preferred.id;
  } catch {
    /* fallback */
  }

  // Son çare: herhangi bir kurum (created_at yoksa / sıralama patlarsa)
  const attempts = [
    () => supabaseAdmin.from('institutions').select('id').order('created_at', { ascending: true }).limit(1),
    () => supabaseAdmin.from('institutions').select('id').eq('is_active', true).limit(1),
    () => supabaseAdmin.from('institutions').select('id').limit(1)
  ];
  for (const run of attempts) {
    try {
      const { data, error } = await run();
      if (error) continue;
      const id = data?.[0]?.id || null;
      if (id) return id;
    } catch {
      /* sonraki fallback */
    }
  }
  console.warn(
    '[channel-ingest] institution çözülemedi — Vercel env REGISTRATION_INBOUND_INSTITUTION_ID ayarlayın'
  );
  return null;
}

/**
 * Kurumda bulunamayan kişi başka kurumlarda aranabilir mi?
 * Yalnız platform kurumu için (eski kayıtlar), o da müşteri kurumlarına bakmadan.
 * Müşteri kurumunda hayır: aksi halde mesaj ana kurumun kaydına yazılırdı.
 */
async function crossInstitutionLead(institutionId, find) {
  if (!institutionId || !isPlatformInstitutionId(institutionId)) return null;
  let customers;
  try {
    customers = await connectedInstitutionIds();
  } catch (e) {
    console.warn('[channel-ingest] müşteri kurumları okunamadı:', e?.message || e);
    return null;
  }
  return find([...customers].filter((id) => !isPlatformInstitutionId(id)));
}

function scopeLeadQuery(q, institutionId, excludeInstitutionIds) {
  if (institutionId) return q.eq('institution_id', institutionId);
  if (excludeInstitutionIds?.length) {
    // Kurumsuz (NULL) eski kayıtlar elenmesin
    return q.or(`institution_id.is.null,institution_id.not.in.(${excludeInstitutionIds.join(',')})`);
  }
  return q;
}

export async function findLeadByPhone(normalizedPhone, institutionId, { includeAlternate = true, excludeInstitutionIds = null } = {}) {
  if (!normalizedPhone) return null;
  const variants = phoneLookupVariants(normalizedPhone);
  if (!variants.length) return null;

  const orParts = [];
  for (const v of variants) {
    orParts.push(`normalized_phone.eq.${v}`);
    if (includeAlternate) orParts.push(`normalized_alternate_phone.eq.${v}`);
    orParts.push(`phone.eq.${v}`);
  }

  let q = supabaseAdmin
    .from('registration_leads')
    .select('id, institution_id, full_name, primary_status, stage, grade_program, notes')
    .is('deleted_at', null)
    .or(orParts.join(','))
    .order('updated_at', { ascending: false })
    .limit(8);
  q = scopeLeadQuery(q, institutionId, excludeInstitutionIds);

  const { data, error } = await q;
  if (error) {
    // Eski şemada alternate kolonu yoksa sorgunun tamamı düşmesin
    if (includeAlternate && /normalized_alternate_phone|column/i.test(error.message || '')) {
      return findLeadByPhone(normalizedPhone, institutionId, { includeAlternate: false, excludeInstitutionIds });
    }
    throw error;
  }
  if (!data?.length) {
    return crossInstitutionLead(institutionId, (exclude) =>
      findLeadByPhone(normalizedPhone, null, { includeAlternate, excludeInstitutionIds: exclude })
    );
  }
  const tracking = data.find((l) => l.primary_status === 'tracking');
  return tracking || data[0];
}

async function findLeadByInstagramId(igId, institutionId, excludeInstitutionIds = null) {
  if (!igId) return null;
  let q = supabaseAdmin
    .from('registration_leads')
    .select('id, institution_id, full_name, primary_status, stage, grade_program, notes')
    .is('deleted_at', null)
    .eq('instagram_scoped_id', String(igId))
    .order('updated_at', { ascending: false })
    .limit(3);
  q = scopeLeadQuery(q, institutionId, excludeInstitutionIds);

  const { data, error } = await q;
  if (error) {
    if (/instagram_scoped_id|column/i.test(error.message || '')) return null;
    throw error;
  }
  if (!data?.length) {
    return crossInstitutionLead(institutionId, (exclude) => findLeadByInstagramId(igId, null, exclude));
  }
  return data?.[0] || null;
}

async function findLeadByFacebookId(psid, institutionId, excludeInstitutionIds = null) {
  if (!psid) return null;
  const id = String(psid);
  try {
    let q = supabaseAdmin
      .from('registration_leads')
      .select('id, institution_id, full_name, primary_status, stage, grade_program, notes')
      .is('deleted_at', null)
      .eq('facebook_psid', id)
      .order('updated_at', { ascending: false })
      .limit(3);
    q = scopeLeadQuery(q, institutionId, excludeInstitutionIds);
    const { data, error } = await q;
    if (error) {
      if (/facebook_psid|column/i.test(error.message || '')) {
        return findLeadByInstagramId(`fb:${id}`, institutionId, excludeInstitutionIds);
      }
      throw error;
    }
    if (data?.[0]) return data[0];
    const other = await crossInstitutionLead(institutionId, (exclude) => findLeadByFacebookId(psid, null, exclude));
    if (other) return other;
  } catch (e) {
    if (/facebook_psid|column/i.test(e?.message || '')) {
      return findLeadByInstagramId(`fb:${id}`, institutionId, excludeInstitutionIds);
    }
    throw e;
  }
  return findLeadByInstagramId(`fb:${id}`, institutionId, excludeInstitutionIds);
}

/** Tekillik kısıtı ihlali mi? (aynı kişi için ikinci kayıt denemesi) */
export function isDuplicateLeadError(error) {
  const code = String(error?.code || '').trim();
  if (code === '23505') return true;
  const msg = String(error?.message || '');
  return /duplicate key|unique constraint|registration_leads_(instagram|phone)_unq/i.test(msg);
}

/** Kısıt reddettiğinde: kaydı açan diğer isteğin lead'ini bul. */
async function findExistingLeadForInbound({ institutionId, instagramScopedId, normalizedPhone }) {
  try {
    let q = supabaseAdmin
      .from('registration_leads')
      .select('id, institution_id')
      .eq('institution_id', institutionId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .limit(1);
    const igId = String(instagramScopedId || '').trim();
    const phone = String(normalizedPhone || '').trim();
    if (igId) q = q.eq('instagram_scoped_id', igId);
    else if (phone) q = q.eq('normalized_phone', phone);
    else return null;
    const { data } = await q;
    return data?.[0] || null;
  } catch {
    return null;
  }
}

/**
 * Aynı kişi için açılmış ikinci lead'i ilkine birleştirir.
 *
 * Neden gerekiyor: aynı anda gelen iki webhook (ya da webhook + senkron) "bu
 * kişinin lead'i var mı?" kontrolünü İKİSİ DE boş bulup ikisi de kayıt açıyor.
 * Sahada 2–121 milisaniye arayla açılmış 35 çift kayıt vardı. Konuşma yalnız
 * birine bağlanıyor; diğeri Pipeline'da görünüp Gelen Kutusu'nda görünmüyor.
 *
 * En ESKİ kayıt kalır. Yenisinin mesajları ve konuşmaları kalana taşınır,
 * kendisi soft-delete edilir — veri silinmez, yalnız listelerden çıkar.
 *
 * @returns {Promise<string>} kalan (asıl) lead id
 */
export async function mergeDuplicateInboundLead({
  institutionId,
  leadId,
  instagramScopedId,
  normalizedPhone
}) {
  const id = String(leadId || '').trim();
  if (!id || !institutionId) return id;
  try {
    let q = supabaseAdmin
      .from('registration_leads')
      .select('id, created_at')
      .eq('institution_id', institutionId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .limit(10);

    const igId = String(instagramScopedId || '').trim();
    const phone = String(normalizedPhone || '').trim();
    if (igId) q = q.eq('instagram_scoped_id', igId);
    else if (phone) q = q.eq('normalized_phone', phone);
    else return id;

    const { data, error } = await q;
    if (error || !Array.isArray(data) || data.length < 2) return id;

    const keeper = data[0];
    const keeperId = String(keeper.id);
    const extras = data.slice(1).map((r) => String(r.id));
    if (!extras.length) return keeperId;

    for (const extraId of extras) {
      if (extraId === keeperId) continue;
      // Kayıtları kaybetme: konuşma ve mesajlar kalan lead'e taşınır
      await supabaseAdmin
        .from('crm_conversations')
        .update({ lead_id: keeperId })
        .eq('lead_id', extraId)
        .then(() => null, () => null);
      await supabaseAdmin
        .from('registration_channel_messages')
        .update({ lead_id: keeperId })
        .eq('lead_id', extraId)
        .then(() => null, () => null);
      await supabaseAdmin
        .from('registration_leads')
        .update({
          deleted_at: new Date().toISOString(),
          notes: `Aynı kişi için ikinci kez açıldı; ${keeperId} kaydına birleştirildi.`
        })
        .eq('id', extraId)
        .then(() => null, () => null);
      console.info('[channel-ingest] cift lead birlestirildi', { kalan: keeperId, birlesen: extraId });
    }
    return keeperId;
  } catch (e) {
    console.warn('[channel-ingest] lead birlestirme:', e?.message || e);
    return id;
  }
}

export async function createLeadFromInbound({
  institutionId,
  channel,
  phone,
  normalizedPhone,
  contactName,
  instagramScopedId,
  firstMessage,
  source,
  gradeProgram,
  email,
  notes,
  interestedPackage
}) {
  const auto =
    String(process.env.REGISTRATION_INBOUND_AUTO_LEAD || '1').trim() !== '0' &&
    String(process.env.REGISTRATION_INBOUND_AUTO_LEAD || '1').toLowerCase() !== 'false';
  if (!auto || !institutionId) return null;

  const name =
    String(contactName || '').trim() ||
    (channel === 'instagram' ? 'Instagram Lead' : channel === 'facebook' ? 'Facebook Lead' : 'WhatsApp Lead');
  const parts = name.split(/\s+/).filter(Boolean);
  const firstName = parts[0] || 'Lead';
  const lastName =
    parts.slice(1).join(' ') ||
    (channel === 'instagram' ? 'IG' : channel === 'facebook' ? 'FB' : 'WA');
  const now = new Date().toISOString();

  const inferred = inferGradeProgramFromText(
    [firstMessage, notes, interestedPackage, contactName].filter(Boolean).join('\n')
  );
  const resolvedGrade =
    (gradeProgram && isKnownGradeProgram(gradeProgram) && gradeProgram !== 'unspecified'
      ? gradeProgram
      : null) ||
    inferred ||
    'unspecified';

  const row = {
    institution_id: institutionId,
    first_name: firstName.slice(0, 80),
    last_name: lastName.slice(0, 80),
    parent_full_name: name.slice(0, 160),
    phone: phone || null,
    normalized_phone: normalizedPhone || null,
    grade_program: resolvedGrade,
    primary_status: 'tracking',
    stage: 'new_lead',
    temperature: 'warm',
    source:
      source ||
      (channel === 'instagram'
        ? 'instagram_inbound'
        : channel === 'facebook'
          ? 'facebook_inbound'
          : 'whatsapp_inbound'),
    email: email || null,
    interested_package: interestedPackage || null,
    notes: notes || (firstMessage ? `İlk mesaj: ${snippetOf(firstMessage, 200)}` : null)
    // first/last_contact_at yalnız temsilci iletişiminde dolar (gelen mesaj iletişim sayılmaz)
  };
  if (instagramScopedId) row.instagram_scoped_id = String(instagramScopedId);
  if (channel === 'facebook' && instagramScopedId) {
    row.facebook_psid = String(instagramScopedId);
    delete row.instagram_scoped_id;
  }

  let { data, error } = await supabaseAdmin.from('registration_leads').insert(row).select('id, institution_id').maybeSingle();
  if (error && /email|interested_package|column/i.test(error.message || '')) {
    delete row.email;
    delete row.interested_package;
    ({ data, error } = await supabaseAdmin.from('registration_leads').insert(row).select('id, institution_id').maybeSingle());
  }
  if (error && /facebook_psid|column/i.test(error.message || '') && channel === 'facebook') {
    delete row.facebook_psid;
    row.instagram_scoped_id = `fb:${instagramScopedId}`;
    ({ data, error } = await supabaseAdmin.from('registration_leads').insert(row).select('id, institution_id').maybeSingle());
  }
  /**
   * Tekillik kısıtı (registration_leads_instagram_unq / _phone_unq) yarışı
   * kaybeden isteği reddeder. Bu bir HATA DEĞİL: kaydı diğer istek açtı.
   * Mevcut kaydı bulup onu döndür — yoksa mesaj lead'siz kalırdı.
   */
  if (error && isDuplicateLeadError(error)) {
    const mevcut = await findExistingLeadForInbound({
      institutionId,
      instagramScopedId: row.instagram_scoped_id || row.facebook_psid || instagramScopedId,
      normalizedPhone
    });
    if (mevcut) {
      console.info('[channel-ingest] cift kayit engellendi, mevcut lead kullanildi', { lead_id: mevcut.id });
      return mevcut;
    }
  }

  if (error) {
    console.warn('[channel-ingest] auto lead create failed:', error.message || error);
    return null;
  }

  /**
   * Yarış durumu: aynı anda gelen ikinci webhook da kayıt açmış olabilir.
   * Hemen tekilleştir; kalan kayıt id'si döner.
   */
  if (data?.id) {
    const kalan = await mergeDuplicateInboundLead({
      institutionId,
      leadId: data.id,
      instagramScopedId: row.instagram_scoped_id || row.facebook_psid || instagramScopedId,
      normalizedPhone
    });
    if (kalan && kalan !== data.id) return { ...data, id: kalan };
  }
  // FAZ 2: yeni aday otomatik dağıtım (kayıtlı öğrenci/veli numarası dağıtılmaz)
  try {
    const { isInternalPhone } = await import('./crm-internal-contacts.js');
    const internal =
      (channel === 'whatsapp' || channel === 'phone') && (await isInternalPhone(normalizedPhone || phone));
    if (data?.id && !internal) {
      const { assignLeadIfUnassigned } = await import('./crm-assignment.js');
      await assignLeadIfUnassigned(data.id, institutionId);
    }
  } catch (e) {
    console.warn('[channel-ingest] auto assign:', e instanceof Error ? e.message : e);
  }
  return data;
}

/**
 * @param {object} msg
 * @param {'whatsapp'|'instagram'} msg.channel
 * @param {'inbound'|'outbound'} [msg.direction]
 * @param {string} [msg.phone]
 * @param {string} [msg.externalContactId]
 * @param {string} [msg.contactName]
 * @param {string} [msg.body]
 * @param {string} [msg.messageType]
 * @param {string} [msg.externalMessageId]
 * @param {string|number} [msg.timestamp]
 * @param {object} [msg.payload]
 * @param {string} [msg.institutionId]
 */
export async function ingestRegistrationChannelMessage(msg) {
  const channel =
    msg.channel === 'instagram' || msg.channel === 'facebook' ? msg.channel : 'whatsapp';
  const direction = msg.direction === 'outbound' ? 'outbound' : 'inbound';
  const body = msg.body != null ? String(msg.body) : null;
  const externalMessageId = msg.externalMessageId ? String(msg.externalMessageId) : null;
  const phoneRaw = msg.phone != null ? String(msg.phone) : null;
  const normalizedPhone = normalizeTrPhone(phoneRaw);
  const externalContactId = msg.externalContactId ? String(msg.externalContactId) : null;
  const contactName = msg.contactName ? String(msg.contactName).trim() : null;
  const occurredAt = isoFromWebhookTs(msg.timestamp);
  let institutionId = msg.institutionId || (await resolveDefaultInstitutionId());

  if (externalMessageId) {
    try {
      const { data: dup } = await supabaseAdmin
        .from('registration_channel_messages')
        .select('id, lead_id')
        .eq('channel', channel)
        .eq('external_message_id', externalMessageId)
        .maybeSingle();
      if (dup?.id) return { skipped: true, reason: 'duplicate', lead_id: dup.lead_id || null };
    } catch (e) {
      if (/registration_channel_messages|does not exist|schema cache/i.test(e?.message || '')) {
        console.warn('[channel-ingest] table missing — run SQL migration');
        return { skipped: true, reason: 'table_missing' };
      }
    }
  }

  let lead = null;
  try {
    lead =
      channel === 'whatsapp'
        ? await findLeadByPhone(normalizedPhone, institutionId)
        : channel === 'facebook'
          ? await findLeadByFacebookId(externalContactId, institutionId)
          : await findLeadByInstagramId(externalContactId, institutionId);

    if (!lead && direction === 'inbound') {
      if (!institutionId) {
        console.warn('[channel-ingest] auto-lead atlandı — institution_id yok');
      } else {
        lead = await createLeadFromInbound({
          institutionId,
          channel,
          phone: phoneRaw,
          normalizedPhone,
          contactName,
          instagramScopedId:
            channel === 'instagram' || channel === 'facebook' ? externalContactId : null,
          firstMessage: body,
          source: msg.leadSource || null,
          gradeProgram: msg.gradeProgram || null,
          email: msg.email || null,
          notes: msg.leadNotes || null,
          interestedPackage: msg.interestedPackage || null
        });
      }
    }
  } catch (e) {
    // Lead eşleme/oluşturma patlasa bile mesaj satırını yazmayı dene (teşhis için)
    console.warn('[channel-ingest] lead resolve/create:', e instanceof Error ? e.message : e);
  }

  if (lead?.institution_id) institutionId = lead.institution_id;

  const insertRow = {
    institution_id: institutionId,
    lead_id: lead?.id || null,
    channel,
    direction,
    phone: phoneRaw,
    normalized_phone: normalizedPhone,
    external_contact_id: externalContactId,
    contact_name: contactName,
    body,
    message_type: String(msg.messageType || 'text').slice(0, 40),
    external_message_id: externalMessageId,
    payload: msg.payload || null,
    occurred_at: occurredAt
  };

  let saved = null;
  try {
    const { data, error } = await supabaseAdmin.from('registration_channel_messages').insert(insertRow).select('*').maybeSingle();
    if (error) {
      if (/duplicate|unique/i.test(error.message || '')) return { skipped: true, reason: 'duplicate' };
      if (/registration_channel_messages|schema cache|does not exist/i.test(error.message || '')) {
        console.warn('[channel-ingest] table missing — run SQL migration');
        return { skipped: true, reason: 'table_missing' };
      }
      throw error;
    }
    saved = data;
  } catch (e) {
    if (/registration_channel_messages|does not exist/i.test(e?.message || '')) {
      return { skipped: true, reason: 'table_missing' };
    }
    throw e;
  }

  if (lead?.id && direction === 'inbound' && channel === 'whatsapp') {
    // Mevcut öğrenci / veli numarası → kurum içi (pipeline ve raporlara girmez)
    await autoMarkLeadInternal(lead.id, normalizedPhone || phoneRaw);
  }

  if (lead?.id && direction === 'inbound') {
    // FAZ 3: müşteri yeniden yazdı → bekleyen otomatik takipler yeniden değerlendirilsin
    try {
      const { flagFollowUpsForReview } = await import('./crm-follow-up.js');
      await flagFollowUpsForReview(lead.id, occurredAt);
    } catch (e) {
      console.warn('[channel-ingest] follow-up review:', e instanceof Error ? e.message : e);
    }
    const snip = snippetOf(body);
    const inferredGrade = inferGradeProgramFromText(
      [body, lead.notes, lead.last_inbound_snippet].filter(Boolean).join('\n')
    );
    const leadPatch = {
      last_inbound_channel: msg.leadInboundChannel || channel,
      last_inbound_snippet: snip,
      last_inbound_at: occurredAt,
      updated_at: new Date().toISOString()
    };
    if (shouldReplaceGradeProgram(lead.grade_program, inferredGrade)) {
      leadPatch.grade_program = inferredGrade;
    }
    if (channel === 'instagram' && externalContactId) {
      leadPatch.instagram_scoped_id = externalContactId;
    }
    if (channel === 'facebook' && externalContactId) {
      leadPatch.facebook_psid = externalContactId;
    }
    try {
      await supabaseAdmin.from('registration_leads').update(leadPatch).eq('id', lead.id);
    } catch (e) {
      if (/last_inbound_|instagram_scoped|facebook_psid/i.test(e?.message || '')) {
        await supabaseAdmin
          .from('registration_leads')
          .update({ updated_at: new Date().toISOString() })
          .eq('id', lead.id);
      } else {
        console.warn('[channel-ingest] lead patch:', e instanceof Error ? e.message : e);
      }
    }

    try {
      await supabaseAdmin.from('registration_interactions').insert({
        lead_id: lead.id,
        institution_id: institutionId,
        interaction_type: channel === 'whatsapp' ? 'whatsapp' : 'other',
        interaction_at: occurredAt,
        title:
          String(msg.messageType || '') === 'website_form' || msg.leadInboundChannel === 'website'
            ? 'Website formu'
            : channel === 'instagram'
              ? 'Gelen Instagram'
              : channel === 'facebook'
                ? 'Gelen Facebook'
                : 'Gelen WhatsApp',
        description: body,
        result: null,
        created_by: null
      });
    } catch (e) {
      console.warn('[channel-ingest] interaction insert:', e instanceof Error ? e.message : e);
    }
  }


  // Mirror into CRM unified inbox (best-effort; table may be absent)
  try {
    const contactIdentifier =
      channel === 'instagram' || channel === 'facebook'
        ? externalContactId || null
        : toMetaWaContactId(phoneRaw || normalizedPhone || externalContactId) ||
          phoneRaw ||
          normalizedPhone ||
          externalContactId ||
          null;
    if (contactIdentifier && direction === 'inbound') {
      await upsertCrmMessage({
        channel,
        contactIdentifier,
        contactName,
        body,
        messageType: String(msg.messageType || 'text'),
        messageId: externalMessageId,
        timestamp: msg.timestamp,
        direction: 'inbound',
        senderType: 'lead',
        institutionId,
        leadId: lead?.id || null,
        adSourceData: extractAdSourceData({
          channel,
          message: channel === 'whatsapp' ? msg.payload : null,
          messagingEvent: channel === 'instagram' || channel === 'facebook' ? msg.payload : null,
          // Facebook yorumu "normal mesaj" sayılmasın (kaynak: PDF · Yorum)
          isComment: channel === 'facebook' && msg.messageType === 'comment'
        }),
        payload: msg.payload || null
      });
    } else if (contactIdentifier && direction === 'outbound') {
      await upsertCrmMessage({
        channel,
        contactIdentifier,
        contactName,
        body,
        messageType: String(msg.messageType || 'text'),
        messageId: externalMessageId,
        timestamp: msg.timestamp,
        direction: 'outbound',
        senderType: 'agent',
        senderId: msg.senderId || null,
        institutionId,
        leadId: lead?.id || null,
        payload: msg.payload || null
      });
    }
  } catch (e) {
    console.warn('[channel-ingest] crm mirror:', e instanceof Error ? e.message : e);
  }

  return { ok: true, lead_id: lead?.id || null, message: saved };
}

/** WhatsApp Cloud API value.messages → ingest */
export async function ingestWhatsAppCloudMessages(value, { institutionId = null } = {}) {
  const messages = Array.isArray(value?.messages) ? value.messages : [];
  if (!messages.length) return { processed: 0 };

  const contacts = Array.isArray(value?.contacts) ? value.contacts : [];
  const nameByWaId = new Map();
  for (const c of contacts) {
    const waId = String(c?.wa_id || '').trim();
    const name = c?.profile?.name ? String(c.profile.name).trim() : '';
    if (waId && name) nameByWaId.set(waId, name);
  }

  let processed = 0;
  for (const m of messages) {
    const from = String(m?.from || '').trim();
    if (!from) continue;
    const type = String(m?.type || 'text').toLowerCase();
    const { body: textBody } = whatsappInboundBody(m);

    await ingestRegistrationChannelMessage({
      channel: 'whatsapp',
      direction: 'inbound',
      phone: from,
      externalContactId: from,
      contactName: nameByWaId.get(from) || null,
      body: textBody,
      messageType: type,
      externalMessageId: m?.id ? String(m.id) : null,
      timestamp: m?.timestamp,
      payload: m,
      institutionId
    });
    processed += 1;
  }
  return { processed };
}

/** Instagram / Facebook Messaging API entry.messaging[] (+ standby / ads referral) → ingest */
export async function ingestInstagramMessagingEvents(
  messagingEvents,
  { channel = 'instagram', institutionId = null } = {}
) {
  const events = Array.isArray(messagingEvents) ? messagingEvents : [];
  const ch = channel === 'facebook' ? 'facebook' : 'instagram';
  // Kurumun kendi hesabı: kişinin profili ancak o hesabın anahtarıyla okunur
  let profileToken = null;
  if (institutionId && !isPlatformInstitutionId(institutionId)) {
    const conn = await resolveMetaConnection(institutionId).catch(() => null);
    profileToken = String(conn?.instagram?.token || '').trim() || null;
  }
  let processed = 0;
  for (const ev of events) {
    const norm = normalizeInstagramMessagingEvent(ev);
    if (norm.isEcho) continue;
    if (!norm.senderId || !norm.hasInboundContent) continue;

    // FAZ 1: yeni aday "Instagram Lead" yerine gerçek adla açılsın (önbellekli, hata olursa null)
    const { lookupSocialProfile, applyLeadProfile } = await import('./social-profile.js');
    const profile = await lookupSocialProfile(norm.senderId, {
      channel: ch,
      ...(profileToken ? { token: profileToken } : {})
    }).catch(() => null);
    const profileName = profile?.name || (profile?.username ? `@${profile.username}` : null);

    await ingestRegistrationChannelMessage({
      channel: ch,
      direction: 'inbound',
      externalContactId: norm.senderId,
      contactName: profileName,
      body: norm.text || instagramAttachmentSummary(ev?.message).body || '[Medya / ek]',
      messageType: norm.messageType,
      externalMessageId: norm.messageId,
      timestamp: ev?.timestamp,
      payload: ev,
      institutionId
    });
    if (profile && (profile.name || profile.username || profile.profile_pic)) {
      await applyLeadProfile({ scopedId: norm.senderId }, profile).catch(() => null);
    }
    processed += 1;
  }
  return { processed };
}

/** Instagram comments / live_comments webhook changes → kayıt takibi */
export async function ingestInstagramCommentChanges(changes, { institutionId = null } = {}) {
  const list = Array.isArray(changes) ? changes : [];
  let processed = 0;
  for (const change of list) {
    const norm = normalizeInstagramCommentChange(change);
    if (!norm?.hasInboundContent || !norm.fromId) continue;
    await ingestRegistrationChannelMessage({
      channel: 'instagram',
      direction: 'inbound',
      externalContactId: norm.fromId,
      contactName: norm.fromUsername || null,
      body: norm.text,
      messageType: 'comment',
      externalMessageId: norm.commentId ? `ig_comment:${norm.commentId}` : null,
      timestamp: change?.value?.timestamp || null,
      payload: change,
      institutionId
    });
    processed += 1;
  }
  return { processed };
}

/** LGS / belirsiz varsayılanını mesaj özetinden düzelt (cron, sınırlı). */

/** Facebook Page feed comments → kayıt takibi (PSID = Messenger contact) */
export async function ingestFacebookCommentChanges(changes, { institutionId = null } = {}) {
  const list = Array.isArray(changes) ? changes : [];
  let processed = 0;
  for (const change of list) {
    const norm = normalizeFacebookFeedCommentChange(change);
    if (!norm?.hasInboundContent || !norm.fromId) continue;
    await ingestRegistrationChannelMessage({
      channel: 'facebook',
      direction: 'inbound',
      externalContactId: norm.fromId,
      contactName: norm.fromName || null,
      body: norm.text,
      messageType: 'comment',
      externalMessageId: norm.commentId ? `fb_comment:${norm.commentId}` : null,
      timestamp: change?.value?.created_time || null,
      payload: change,
      institutionId
    });
    processed += 1;
  }
  return { processed };
}

export async function reclassifyLeadGradesFromSnippets({ institutionId = null, limit = 250 } = {}) {
  let q = supabaseAdmin
    .from('registration_leads')
    .select('id, grade_program, notes, last_inbound_snippet')
    .is('deleted_at', null)
    .eq('primary_status', 'tracking')
    .in('grade_program', ['lgs', 'unspecified'])
    .order('updated_at', { ascending: false })
    .limit(Math.min(400, Math.max(20, Number(limit) || 250)));
  if (institutionId) q = q.eq('institution_id', institutionId);
  const { data, error } = await q;
  if (error) throw error;
  let updated = 0;
  for (const lead of data || []) {
    const inferred = inferGradeProgramFromText(
      [lead.last_inbound_snippet, lead.notes].filter(Boolean).join('\n')
    );
    if (!shouldReplaceGradeProgram(lead.grade_program, inferred)) continue;
    const { error: uErr } = await supabaseAdmin
      .from('registration_leads')
      .update({ grade_program: inferred, updated_at: new Date().toISOString() })
      .eq('id', lead.id);
    if (!uErr) updated += 1;
  }
  return { scanned: (data || []).length, updated };
}

/** Yönetici teşhis: tablo / kurum / son mesajlar */
export async function diagnoseRegistrationInbound(institutionId) {
  const resolvedInstitutionId = institutionId || (await resolveDefaultInstitutionId());
  const autoLead =
    String(process.env.REGISTRATION_INBOUND_AUTO_LEAD || '1').trim() !== '0' &&
    String(process.env.REGISTRATION_INBOUND_AUTO_LEAD || '1').toLowerCase() !== 'false';

  let tableOk = false;
  let tableError = null;
  let recentMessages = [];
  let messageCount = null;
  try {
    const { count, error: countErr } = await supabaseAdmin
      .from('registration_channel_messages')
      .select('id', { count: 'exact', head: true });
    if (countErr) throw countErr;
    tableOk = true;
    messageCount = count;

    let q = supabaseAdmin
      .from('registration_channel_messages')
      .select('id, lead_id, channel, direction, phone, body, occurred_at, created_at, institution_id')
      .order('created_at', { ascending: false })
      .limit(10);
    if (resolvedInstitutionId) q = q.eq('institution_id', resolvedInstitutionId);
    const { data, error } = await q;
    if (error) throw error;
    recentMessages = data || [];
  } catch (e) {
    tableError = e instanceof Error ? e.message : String(e);
    if (/registration_channel_messages|does not exist|schema cache/i.test(tableError || '')) {
      tableOk = false;
    }
  }

  let recentInboundLeads = [];
  try {
    let q = supabaseAdmin
      .from('registration_leads')
      .select('id, full_name, stage, source, phone, last_inbound_snippet, last_inbound_at, institution_id')
      .is('deleted_at', null)
      .or('source.ilike.%whatsapp%,source.ilike.%instagram%,source.ilike.%facebook%,last_inbound_at.not.is.null')
      .order('created_at', { ascending: false })
      .limit(10);
    if (resolvedInstitutionId) q = q.eq('institution_id', resolvedInstitutionId);
    const { data } = await q;
    recentInboundLeads = data || [];
  } catch {
    /* kolon yoksa sessiz */
  }

  return {
    table_ok: tableOk,
    table_error: tableError,
    message_count: messageCount,
    institution_id: resolvedInstitutionId,
    institution_from_env: Boolean(
      String(
        process.env.REGISTRATION_INBOUND_INSTITUTION_ID ||
          process.env.META_WHATSAPP_DEFAULT_INSTITUTION_ID ||
          process.env.DEFAULT_INSTITUTION_ID ||
          ''
      ).trim()
    ),
    auto_lead_enabled: autoLead,
    recent_messages: recentMessages,
    recent_inbound_leads: recentInboundLeads,
    hints: [
      !tableOk
        ? 'SQL migration eksik veya tablo adı uyuşmuyor — 2026-09-05-registration-channel-messages.sql çalıştırın.'
        : null,
      !resolvedInstitutionId
        ? 'Kurum bulunamadı — Vercel REGISTRATION_INBOUND_INSTITUTION_ID = paneldeki institutions.id'
        : null,
      tableOk && messageCount === 0
        ? 'Tablo boş: Meta webhook messages aboneliği / Cloud API numarasına yazılan mesaj gelmiyor olabilir (QR gateway ayrı kanal).'
        : null,
      tableOk && (recentMessages || []).some((m) => !m.lead_id)
        ? 'lead_id boş mesajlar var — auto-lead / institution_id kontrol edin.'
        : null
    ].filter(Boolean)
  };
}

/** Yönetici: Meta beklemeden sahte inbound (Gelen leadler smoke test) */
export async function simulateRegistrationInbound({
  institutionId,
  phone,
  body,
  contactName,
  channel = 'whatsapp'
} = {}) {
  const inst = institutionId || (await resolveDefaultInstitutionId());
  if (!inst) {
    return { ok: false, error: 'institution_missing', hint: 'REGISTRATION_INBOUND_INSTITUTION_ID veya institutions satırı gerekli' };
  }
  const digits = String(phone || '905559990042').replace(/\D/g, '') || '905559990042';
  const text = body || `Panel test inbound ${new Date().toISOString()}`;
  const externalMessageId = `wamid.PANEL_TEST_${Date.now()}`;
  const result = await ingestRegistrationChannelMessage({
    channel: channel === 'instagram' || channel === 'facebook' ? channel : 'whatsapp',
    direction: 'inbound',
    phone: digits,
    externalContactId:
      channel === 'instagram'
        ? `ig_test_${Date.now()}`
        : channel === 'facebook'
          ? `fb_test_${Date.now()}`
          : digits,
    contactName: contactName || 'Panel Test Lead',
    body: text,
    messageType: 'text',
    externalMessageId,
    timestamp: Math.floor(Date.now() / 1000),
    institutionId: inst,
    payload: { source: 'panel_simulate' }
  });
  return { ok: true, institution_id: inst, result };
}
