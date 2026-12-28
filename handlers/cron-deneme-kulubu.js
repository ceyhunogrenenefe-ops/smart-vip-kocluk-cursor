import { authorizeVercelOrCronSecret } from '../api/_lib/cron-auth.js';
import { recordCronRun } from '../api/_lib/cron-run-log.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import { runClubSweep } from '../api/_lib/deneme-kulubu-kayit.js';

/** Kaçan deneme kulübü kayıtlarını işler, bekleyen personel mesajlarını gönderir. */
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!authorizeVercelOrCronSecret(req).ok) return res.status(401).json({ error: 'Unauthorized cron' });
  try {
    const out = await runClubSweep();
    if (out.processed || out.stuck || out.notified) {
      await recordCronRun({ jobKey: 'deneme_kulubu', ok: true, messages_sent: out.notified, detail: out });
    }
    return res.status(200).json(out);
  } catch (e) {
    const msg = errorMessage(e);
    await recordCronRun({ jobKey: 'deneme_kulubu', ok: false, detail: { error: msg } });
    return res.status(500).json({ ok: false, error: msg });
  }
}
