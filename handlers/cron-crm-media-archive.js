import { authorizeVercelOrCronSecret, rejectUnauthorizedCron } from '../api/_lib/cron-auth.js';
import { runMediaArchiveJob } from '../api/_lib/crm-inbound-media.js';
import { recordCronRun } from '../api/_lib/cron-run-log.js';

/** WhatsApp'tan gelen medyanın kaçan / önceden gelmiş olanlarını depoya alır (10 dk'da bir). */
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const auth = authorizeVercelOrCronSecret(req);
  if (rejectUnauthorizedCron(res, auth)) return;

  try {
    const result = await runMediaArchiveJob();
    await recordCronRun({ jobKey: 'crm_media_archive', ok: true, detail: result }).catch(() => {});
    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[cron-crm-media-archive]', msg);
    await recordCronRun({ jobKey: 'crm_media_archive', ok: false, detail: { error: msg } }).catch(() => {});
    return res.status(500).json({ ok: false, error: msg });
  }
}
