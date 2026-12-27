/**
 * Öğretmenin kurumsal WhatsApp'a gönderdiği tanıtım videosunu, YÖNETİCİ onayıyla
 * herkese açık profil sayfasına koyar. CRM medyası kapalı depoda kalır; yalnız
 * seçilen videonun kopyası `teacher-profiles` deposuna yazılır.
 */
import { randomUUID } from 'crypto';
import { supabaseAdmin } from './supabase-admin.js';
import { CRM_MEDIA_BUCKET, archiveMessageMedia, messageMediaInfo } from './crm-inbound-media.js';
import { PLATFORM_PRIMARY_INSTITUTION_ID } from './quota-enforce.js';
import { pushSiteSync, writeAuditLog } from './teacher-profile.js';

const PROFILE_BUCKET = process.env.TEACHER_PROFILE_BUCKET || 'teacher-profiles';
const last10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

/** Sohbetin telefonu TEK bir öğretmene aitse onun yayındaki profili; değilse null. */
export async function findTeacherByConversation(conv) {
  const phone = last10(conv?.contact_identifier);
  if (String(conv?.channel || '') !== 'whatsapp' || phone.length !== 10) return null;
  const { data: profiles, error } = await supabaseAdmin
    .from('teacher_profiles')
    .select('*')
    .is('deleted_at', null)
    .not('published_snapshot', 'is', null);
  if (error) throw error;
  const ids = (profiles || []).map((p) => p.user_id).filter(Boolean);
  if (!ids.length) return null;
  const { data: users, error: uErr } = await supabaseAdmin
    .from('users')
    .select('id, phone, institution_id')
    .in('id', ids);
  if (uErr) throw uErr;
  // Başvuru formundan gelen öğretmenin kurumu boştur; onlar sitenin sahibi olan ana kurumundur
  const owners = new Set(
    (users || [])
      .filter((u) => last10(u.phone) === phone && String(u.institution_id || PLATFORM_PRIMARY_INSTITUTION_ID) === String(conv.institution_id || ''))
      .map((u) => String(u.id))
  );
  const matches = (profiles || []).filter((p) => owners.has(String(p.user_id)));
  return matches.length === 1 ? matches[0] : null;
}

/** Yeni video birinci (tanıtım) videonun yerine geçer; öğretmenin öbür videoları kalır. */
export function withIntroVideo(payload, url) {
  const old = Array.isArray(payload?.videos) ? payload.videos : [];
  return { ...payload, video_url: url, videos: [{ id: 'v-1', url, title: 'Tanıtım' }, ...old.slice(1)] };
}

export async function teacherVideoTarget(msg, conv) {
  if (msg?.sender_type !== 'lead' || messageMediaInfo(msg)?.type !== 'video') {
    throw fail(400, 'not_a_video', 'Bu mesajda kişiden gelen bir video yok.');
  }
  if (messageMediaInfo(msg).ext !== 'mp4') {
    throw fail(415, 'unsupported_video', 'Yalnız MP4 video profile konabilir.');
  }
  const profile = await findTeacherByConversation(conv);
  if (!profile) throw fail(404, 'teacher_not_found', 'Bu telefon numarasına ait yayında bir öğretmen profili yok.');
  if (profile.status !== 'published' || !profile.is_active) {
    throw fail(409, 'profile_closed', 'Bu öğretmenin profili kapalı.');
  }
  return profile;
}

/** Yetki denetimi ÇAĞIRANA aittir. `profileId`, kullanıcının ekranda onayladığı profildir. */
export async function publishTeacherVideo({ msg, conv, profileId, actorId }) {
  const profile = await teacherVideoTarget(msg, conv);
  if (String(profile.id) !== String(profileId || '')) {
    throw fail(409, 'profile_changed', 'Öğretmen eşleşmesi değişti, yeniden deneyin.');
  }
  const source = await archiveMessageMedia(msg);
  const path = `${profile.id}/video/${randomUUID()}.mp4`;
  const { error: copyErr } = await supabaseAdmin.storage
    .from(CRM_MEDIA_BUCKET)
    .copy(source, path, { destinationBucket: PROFILE_BUCKET });
  if (copyErr) throw new Error(`Video kopyalanamadı: ${copyErr.message}`);
  const url = supabaseAdmin.storage.from(PROFILE_BUCKET).getPublicUrl(path).data.publicUrl;

  const next = withIntroVideo({ videos: profile.videos }, url);
  const { data: updated, error } = await supabaseAdmin
    .from('teacher_profiles')
    .update({
      ...next,
      published_snapshot: withIntroVideo(profile.published_snapshot, url),
      updated_at: new Date().toISOString()
    })
    .eq('id', profile.id)
    .select('*')
    .maybeSingle();
  if (error || !updated) {
    await supabaseAdmin.storage.from(PROFILE_BUCKET).remove([path]);
    throw error || fail(404, 'teacher_not_found', 'Profil bulunamadı.');
  }
  // Açık taslak eski videoyu geri getirmesin
  const { data: drafts } = await supabaseAdmin
    .from('teacher_profile_revisions')
    .select('id, payload')
    .eq('profile_id', profile.id)
    .in('status', ['draft', 'pending_approval']);
  for (const d of drafts || []) {
    await supabaseAdmin
      .from('teacher_profile_revisions')
      .update({ payload: withIntroVideo(d.payload || {}, url) })
      .eq('id', d.id);
  }
  await writeAuditLog({
    profileId: profile.id,
    actorUserId: actorId,
    action: 'intro_video_from_crm',
    previousValue: {
      video_url: profile.video_url,
      videos: profile.videos,
      snapshot_video_url: profile.published_snapshot?.video_url ?? null,
      snapshot_videos: profile.published_snapshot?.videos ?? null
    },
    newValue: { video_url: url, message_id: msg.id }
  });
  const sync = await pushSiteSync(updated);
  return { name: updated.display_name, slug: updated.slug, video_url: url, sync };
}
