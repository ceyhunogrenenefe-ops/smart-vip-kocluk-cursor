/**
 * Öğretmenlere TEK SEFERLİK WhatsApp duyurusu (listede açıkça tanımlı olanlar).
 *
 * Ders hatırlatmasıyla aynı hattan çıkar. Kişi başına bir kez (crm_ig_send_locks
 * kilidi); `bitis` geçince hiçbir şey yapılmaz. Kilit alınamıyorsa gönderilmez.
 */
import { errorMessage } from './error-msg.js';
import { gonderimHakkiAl, gonderimIncelemeyeAl, gonderimSonucu } from './ig-gonderim-kilidi.js';
import { insertWhatsAppAutomationLog } from './message-log.js';
import { normalizePhoneToE164 } from './phone-whatsapp.js';
import { LGS8_ETUT_ZOOM_URL } from './primary-4567-zoom.js';
import {
  dispatchTeacherReminder,
  loadTeacherReminderSettings,
  loadTeachersById,
  resolveTeacherReminderSession
} from './teacher-lesson-reminder-job.js';
import { waitAutoSendGap } from './whatsapp-gateway-send.js';

export const OGRETMEN_DUYURU_KIND = 'ogretmen_tek_duyuru';

export const DUYURULAR = [
  {
    id: 'etut-matematik-20261228',
    bitis: '2026-12-28T17:30:00Z',
    teacherIds: [
      '02457178-95d9-4623-92c9-bb96eac7f94b',
      '3e11fb9b-be46-430c-a540-214228448ed8',
      '6e37a6a6-af83-449d-a0f4-94ea9c5fec0e',
      '04667952-b49e-4a03-ba4c-b79c199c2405',
      '00fc081d-2223-4979-adbf-fb331fceedb4',
      '3cb5dfcf-2080-4aa8-8338-14bf4e0b95f2',
      '17bc8392-cad2-493e-b1ab-3aef66d14f69',
      '7d1bf82d-8527-489b-ba87-72b53e89952a'
    ],
    metin: `Sayın öğretmenlerimiz,

Şu anda etütte olan öğrencilerimizin matematik soruları var. Doğan Hocamız müsait olmadığı için soruların çözümünde bir öğretmenimizin öğrencilerimize eşlik etmesini rica ediyoruz.

7 ve 8. sınıf etüt linki:
${LGS8_ETUT_ZOOM_URL}

Müsait olan öğretmenimiz etüde katılmadan önce bu mesaja "Ben giriyorum" yazabilir mi?

Teşekkür ederiz.
Online VIP Dershane`
  }
];

export function acikDuyurular(simdi = Date.now(), liste = DUYURULAR) {
  return liste.filter((d) => Date.parse(d.bitis) > simdi);
}

export async function tekDuyurulariGonder({ simdi = Date.now(), butceMs = 40000 } = {}) {
  const acik = acikDuyurular(simdi);
  if (!acik.length) return { inactive: true };
  const settings = await loadTeacherReminderSettings();
  if (settings.channel !== 'meta') {
    const oturum = await resolveTeacherReminderSession(settings);
    if (!oturum.sessionId) return { error: 'Bağlı WhatsApp hattı yok' };
    settings.resolvedSessionId = oturum.sessionId;
  }
  const sonuc = { sent: 0, failed: 0, skipped: 0 };
  const basla = Date.now();
  for (const d of acik) {
    const kisiler = await loadTeachersById(d.teacherIds);
    for (const id of d.teacherIds) {
      if (Date.now() - basla > butceMs) return { ...sonuc, devam: true };
      const phone = normalizePhoneToE164(kisiler.get(id)?.phone || '');
      const dedupKey = `${OGRETMEN_DUYURU_KIND}:${d.id}:${id}`;
      const hak = phone
        ? await gonderimHakkiAl({ dedupKey, automationId: null, igUserId: null, step: OGRETMEN_DUYURU_KIND })
        : { alindi: false };
      if (!hak.alindi || hak.kilitYok) {
        sonuc.skipped += 1;
        continue;
      }
      if (sonuc.sent + sonuc.failed > 0) await waitAutoSendGap();
      let r;
      try {
        r = await dispatchTeacherReminder({ phone, text: d.metin, settings });
      } catch (e) {
        r = { ok: false, error: errorMessage(e) };
      }
      if (r.ok) {
        sonuc.sent += 1;
        await gonderimSonucu({ dedupKey, status: 'sent' });
      } else {
        sonuc.failed += 1;
        await gonderimIncelemeyeAl({ dedupKey, error: r.error || 'Gönderilemedi' });
      }
      await insertWhatsAppAutomationLog({
        studentId: null,
        relatedId: id,
        kind: OGRETMEN_DUYURU_KIND,
        message: d.metin,
        status: r.ok ? 'sent' : 'failed',
        logCode: r.ok ? null : r.errorCode || 'SEND_FAILED',
        error: r.ok ? null : r.error || 'Gönderilemedi',
        phone,
        meta_message_id: r.sid || r.meta_message_id || null
      });
    }
  }
  return sonuc;
}
