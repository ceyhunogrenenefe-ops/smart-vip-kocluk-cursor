import { authorizeVercelOrCronSecret, rejectUnauthorizedCron } from '../api/_lib/cron-auth.js';
import {
  syncExtraInstagramAccountsFromGraph,
  syncInstagramConversationsFromGraph,
  syncInstitutionInstagramAccountsFromGraph
} from '../api/_lib/instagram-conversations-sync.js';
import { recordCronRun } from '../api/_lib/cron-run-log.js';
import { refreshMissingSocialProfiles } from '../api/_lib/social-profile.js';

/** IG DM backfill — webhook kaçırılan reklam / DM’leri Graph Conversations ile CRM’e alır. */
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const auth = authorizeVercelOrCronSecret(req);
  if (rejectUnauthorizedCron(res, auth)) return;

  try {
    const result = await syncInstagramConversationsFromGraph({
      apply: true,
      limit: 25,
      messagesPerThread: 25
    });
    // Ek Instagram hesapları (varsa) — ana hesabın sonucunu etkilemez
    try {
      result.extra_accounts = await syncExtraInstagramAccountsFromGraph({ apply: true, limit: 15, messagesPerThread: 15 });
    } catch (e) {
      result.extra_accounts = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    // Kurumların kendi bağladığı Instagram hesapları — ana hesabın sonucunu etkilemez
    try {
      result.institution_accounts = await syncInstitutionInstagramAccountsFromGraph({
        apply: true,
        limit: 15,
        messagesPerThread: 15
      });
    } catch (e) {
      result.institution_accounts = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    // FAZ 1: ismi / kullanıcı adı eksik konuşmaları yeniden dene (senkron başarısız olsa da çalışır)
    try {
      result.profiles = await refreshMissingSocialProfiles({ limit: 15 });
    } catch (e) {
      result.profiles = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    // Meta istek sınırı yüzünden PDF alamayanlara telafi (yalnız son 23 saat, kişi başı bir kez)
    try {
      const { limitYuzundenKalanPdfleriGonder } = await import('../api/_lib/ig-takip-akisi.js');
      result.follow_gate_recovery = await limitYuzundenKalanPdfleriGonder({ limit: 10 });
    } catch (e) {
      result.follow_gate_recovery = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    // Anahtar kelime yazıp hiç yanıt alamamış Instagram yorumlarına telafi (saatte bir, son 6,5 gün)
    try {
      const { telafiZamaniMi, yanitsizYorumlariIsle } = await import('../api/_lib/ig-yorum-telafi.js');
      if (telafiZamaniMi()) result.comment_recovery = await yanitsizYorumlariIsle({ limit: 15 });
    } catch (e) {
      result.comment_recovery = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    // Facebook'ta PDF isteyip yanıt alamamış yorumlar (kişi başı tek mesaj)
    try {
      const { yanitsizFbYorumlariIsle } = await import('../api/_lib/fb-yorum-otomasyonu.js');
      result.facebook_comments = await yanitsizFbYorumlariIsle({ limit: 10 });
    } catch (e) {
      result.facebook_comments = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    // Güncellenen PDF'i eski alıcılara bir kez gönder (tanımlı kampanyalar, son 23 saat)
    try {
      const { guncelPdfleriGonder } = await import('../api/_lib/ig-guncel-pdf.js');
      result.pdf_update = await guncelPdfleriGonder({ limit: 15 });
    } catch (e) {
      result.pdf_update = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    // PDF'ten X saat sonra tek takip mesajı (otomasyonda açıksa)
    try {
      const { takipMesajlariniGonder } = await import('../api/_lib/ig-takip-mesaji.js');
      result.followup = await takipMesajlariniGonder({ limit: 15 });
    } catch (e) {
      result.followup = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    await recordCronRun({ jobKey: 'crm_instagram_sync', ok: Boolean(result?.ok), detail: result }).catch(
      () => {}
    );
    return res.status(result?.ok ? 200 : 502).json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[cron-crm-instagram-sync] fatal', msg);
    await recordCronRun({ jobKey: 'crm_instagram_sync', ok: false, detail: { error: msg } }).catch(() => {});
    return res.status(500).json({ ok: false, error: msg });
  }
}
