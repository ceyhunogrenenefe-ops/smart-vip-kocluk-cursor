import { authorizeVercelOrCronSecret, rejectUnauthorizedCron } from '../api/_lib/cron-auth.js';
import { runTeacherLessonReminderJob } from '../api/_lib/teacher-lesson-reminder-job.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const auth = authorizeVercelOrCronSecret(req);
  if (rejectUnauthorizedCron(res, auth)) return;

  try {
    const result = await runTeacherLessonReminderJob({ triggeredBy: 'teacher-lesson-reminders' });
    // Tek seferlik öğretmen duyurusu; hatası ders hatırlatmasını etkilemez
    let duyuru = null;
    try {
      const { tekDuyurulariGonder } = await import('../api/_lib/ogretmen-tek-duyuru.js');
      duyuru = await tekDuyurulariGonder();
    } catch (e) {
      duyuru = { error: e instanceof Error ? e.message : String(e) };
      console.warn('[ogretmen-tek-duyuru]', duyuru.error);
    }
    return res.status(200).json({ ...result, duyuru });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[cron-teacher-lesson-reminders] fatal', msg);
    const { recordCronRun } = await import('../api/_lib/cron-run-log.js');
    await recordCronRun({ jobKey: 'teacher_lesson_reminders', ok: false, detail: { error: msg } });
    return res.status(500).json({ ok: false, error: msg });
  }
}
