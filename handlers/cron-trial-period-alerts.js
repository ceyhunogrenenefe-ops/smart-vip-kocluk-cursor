import { authorizeVercelOrCronSecret, rejectUnauthorizedCron } from '../api/_lib/cron-auth.js';
import { recordCronRun } from '../api/_lib/cron-run-log.js';
import { runTrialPeriodAlerts } from '../api/_lib/trial-lesson-report.js';

/** Günlük: deneme süresi dolan (3 farklı günde katılan) öğrenciler → admin + süper admin WhatsApp */
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const auth = authorizeVercelOrCronSecret(req);
  if (rejectUnauthorizedCron(res, auth)) return;
  try {
    const result = await runTrialPeriodAlerts();
    await recordCronRun({
      jobKey: 'trial_period_alerts',
      ok: true,
      detail: { checked: result.checked, due: result.due, alerted: result.alerted }
    });
    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[cron-trial-period-alerts] fatal', msg);
    await recordCronRun({ jobKey: 'trial_period_alerts', ok: false, detail: { error: msg } });
    return res.status(500).json({ ok: false, error: msg });
  }
}
