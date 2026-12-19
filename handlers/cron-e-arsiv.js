/**
 * Cron: ödemesi alınmış ama e-Arşiv faturası kesilmemiş siparişleri faturalar
 * (ilk deneme ödeme anında yapılır; bu iş kaçanları ve hataları tekrar dener).
 * Nilvera ayarlı değilse hiçbir şey yapmaz.
 */
import { authorizeVercelOrCronSecret } from '../api/_lib/cron-auth.js';
import { recordCronRun } from '../api/_lib/cron-run-log.js';
import { processPendingInvoices } from '../api/_lib/e-arsiv.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const auth = authorizeVercelOrCronSecret(req);
  if (!auth.ok) return res.status(401).json({ error: 'Unauthorized cron' });

  try {
    const out = await processPendingInvoices({ limit: 15 });
    if (out.enabled) {
      await recordCronRun({
        jobKey: 'e_arsiv',
        ok: true,
        processed: out.processed,
        messages_sent: out.issued ?? 0,
        messages_failed: out.failed ?? 0,
        detail: { live: out.live, manual: out.manual, skipped: out.skipped }
      });
    }
    return res.status(200).json({ ok: true, ...out });
  } catch (e) {
    await recordCronRun({ jobKey: 'e_arsiv', ok: false, error: String(e?.message || e) });
    return res.status(500).json({ error: String(e?.message || e) });
  }
}
