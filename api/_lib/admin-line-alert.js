/**
 * Süper admin WhatsApp hattı (panelin QR oturumu) koparsa kuruma ACİL e-posta.
 *
 * 5 dakikada bir çalışır. Hat kısa süreli kopup kendi kendine bağlanabildiği için ilk kopuk
 * okumada yalnız not alınır; ikinci okumada da kopuksa e-posta gider. Hat bağlanınca
 * durum sıfırlanır, sonraki kopuşta yeniden e-posta gider. Kopuk kaldıkça günde bir hatırlatılır.
 *
 * Durum `cron_run_log` tablosunda (job_key = admin_line_alert) yalnız DEĞİŞİNCE yazılır:
 *   up → suspect → sending → notified   (e-posta gitmezse: failed → sonraki turda yeniden)
 * Son satırın detail.phase değeri 'test' yapılırsa bir sonraki tur DENEME e-postası atar.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { publicAppOrigin, sendTransactionalEmail } from './send-email.js';
import { getGatewaySessionStatus } from './whatsapp-gateway-send.js';
import { crmGatewaySessionIds, resolveCrmGatewaySessions } from './crm-gateway-send.js';

export const JOB_KEY = 'admin_line_alert';
const DEFAULT_TO = 'info@onlinevipdershane.com';
/** Gönderirken süreç yarıda kesilirse bu süreden sonra yeniden denenir */
const SENDING_STALE_MS = 4 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Hat kopuk kaldıkça son e-postadan bu kadar sonra yeniden hatırlatılır */
const REMIND_MS = DAY_MS;

const alertRecipient = () => process.env.ADMIN_LINE_ALERT_EMAIL?.trim() || DEFAULT_TO;

/**
 * Saf: son kayıt + hattın şu anki hali → ne yapılacak
 * @param {{ phase?: string, at?: string|number } | null} last
 * @returns {'none'|'mark_up'|'mark_suspect'|'send'|'send_test'}
 */
export function nextStep(last, connected, now = Date.now()) {
  const phase = last?.phase || null;
  if (phase === 'test') return 'send_test';
  if (connected) return phase === 'up' ? 'none' : 'mark_up';
  if (phase === 'suspect' || phase === 'failed') return 'send';
  if (phase === 'notified') return now - new Date(last.at).getTime() >= REMIND_MS ? 'send' : 'none';
  if (phase === 'sending') return now - new Date(last.at).getTime() >= SENDING_STALE_MS ? 'send' : 'none';
  return 'mark_suspect';
}

/** Saf: gateway durumunun Türkçe açıklaması */
export function reasonText(status) {
  switch (String(status || '')) {
    case 'vps_unreachable':
      return 'WhatsApp sunucusu yanıt vermiyor. Bu durumda öbür hatlar da çalışmıyor olabilir.';
    case 'logged_out':
    case 'idle':
    case 'qr_ready':
      return 'WhatsApp oturumu kapanmış. Telefondan QR kod ile yeniden bağlanması gerekiyor.';
    case 'connecting':
    case 'reconnecting':
      return 'Hat yeniden bağlanmaya çalışıyor ama henüz bağlanamadı.';
    default:
      return 'Hattın bağlı olduğu doğrulanamadı.';
  }
}

/** Saf: e-posta içeriği */
export function buildLineAlertEmail({ status, since, backup = false, test = false, origin, now = Date.now() }) {
  const when = new Date(since || Date.now()).toLocaleString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    dateStyle: 'long',
    timeStyle: 'short'
  });
  const days = since ? Math.floor((now - new Date(since).getTime()) / DAY_MS) : 0;
  const url = `${origin}/coach-whatsapp-settings`;
  const subject = test
    ? 'DENEME: ACİL WhatsApp uyarısı çalışıyor'
    : days >= 1
      ? `ACİL: Süper admin WhatsApp hattı ${days} gündür kopuk`
      : 'ACİL: Süper admin WhatsApp hattı koptu';
  const lines = test
    ? [
        'Bu bir denemedir, hatta bir sorun yok.',
        'Süper admin WhatsApp hattı koparsa bu adrese "ACİL" başlıklı bir e-posta gelecek.'
      ]
    : [
        'Paneldeki süper admin WhatsApp hattı bağlı değil.',
        `Fark edildiği saat: ${when}`,
        `Durum: ${reasonText(status)}`,
        backup
          ? 'Öğretmen ve temsilci bildirimleri şimdilik aynı numaranın yedek oturumundan gidiyor. Yine de hattı yeniden bağlayın.'
          : 'Hat bağlanana kadar reklamdan gelen adaylar öğretmenlere, uyarılar temsilcilere WhatsApp ile gitmez.',
        'Yapılacak: panele süper admin olarak girip "WhatsApp merkezi" sayfasından hattı yeniden bağlayın.'
      ];
  const text = `${lines.join('\n\n')}\n\n${url}`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1e293b;max-width:560px">
<h2 style="color:${test ? '#0f766e' : '#b91c1c'};margin:0 0 12px">${subject}</h2>
${lines.map((l) => `<p style="margin:0 0 10px">${l}</p>`).join('\n')}
<p style="margin:16px 0 0"><a href="${url}">WhatsApp merkezini aç</a></p>
</div>`;
  return { subject, text, html };
}

async function readLast() {
  const { data, error } = await supabaseAdmin
    .from('cron_run_log')
    .select('ran_at, detail')
    .eq('job_key', JOB_KEY)
    .order('ran_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  const row = data?.[0];
  return row ? { ...(row.detail || {}), at: row.ran_at } : null;
}

/** Kayıt yazılamazsa hata verir: durum tutulamıyorsa her 5 dakikada e-posta atılmasın. */
async function writePhase(phase, extra = {}) {
  const { error } = await supabaseAdmin
    .from('cron_run_log')
    .insert({ job_key: JOB_KEY, ok: phase !== 'failed', detail: { phase, ...extra } });
  if (error) throw error;
}

/** Hatlardan biri bağlıysa bağlı sayılır; hiç süper admin yoksa null */
async function readLine() {
  const ids = await crmGatewaySessionIds();
  if (!ids.length) return null;
  let status = 'unknown';
  for (const id of ids) {
    const st = await getGatewaySessionStatus(id);
    if (st.ok) return { connected: true, status: 'connected' };
    status = st.status || status;
  }
  return { connected: false, status };
}

const defaultDeps = {
  readLast,
  writePhase,
  readLine,
  hasBackup: async () => (await resolveCrmGatewaySessions()).backup,
  sendEmail: sendTransactionalEmail
};

export async function runAdminLineAlertJob(deps = {}) {
  const d = { ...defaultDeps, ...deps };
  const line = await d.readLine();
  if (!line) return { skipped: 'no_super_admin' };
  const last = await d.readLast();
  const step = nextStep(last, line.connected);
  const out = { connected: line.connected, status: line.status, step };

  if (step === 'mark_up') await d.writePhase('up');
  if (step === 'mark_suspect') await d.writePhase('suspect', { status: line.status, since: new Date().toISOString() });
  if (step !== 'send' && step !== 'send_test') return out;

  const test = step === 'send_test';
  const since = last?.since || last?.at || new Date().toISOString();
  const backup = test ? false : await d.hasBackup().catch(() => false);
  const mail = buildLineAlertEmail({ status: line.status, since, backup, test, origin: publicAppOrigin() });
  // Önce kayıt, sonra gönderim: kayıt yazılamıyorsa e-posta da gitmez (tekrar tekrar gitmesin).
  await d.writePhase(test ? 'up' : 'sending', { status: line.status, since, test });
  try {
    const sent = await d.sendEmail({ to: alertRecipient(), ...mail });
    if (!test) await d.writePhase('notified', { status: line.status, since, email_id: sent?.id || null });
    return { ...out, emailed: true, email_id: sent?.id || null };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await d.writePhase(test ? 'up' : 'failed', { status: line.status, since, error: error.slice(0, 300) });
    return { ...out, emailed: false, error };
  }
}
