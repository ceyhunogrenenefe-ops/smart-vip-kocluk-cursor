/**
 * "Sınava gir" gönderim kaydı.
 *
 * Optik cevaplar doğrudan Edesis'e gidiyor ve sistemde hiç saklanmıyordu.
 * Edesis gönderimi kabul edip değerlendirmede düşürdüğünde ya da istek yarıda
 * kaldığında cevaplar kayboluyordu (ör. Poyraz Tüylü: 13 deneme, Edesis'te 0 sonuç).
 *
 * Artık her gönderim `edesis_exam_submissions` tablosuna yazılır; cron sonucu
 * Edesis'te oluşmayan gönderimleri kontrol eder ve yeniden gönderir.
 * Tablo yoksa (migration çalışmamışsa) her şey sessizce atlanır; gönderim akışı bozulmaz.
 */

import { supabaseAdmin } from './supabase-admin.js';

const TABLE = 'edesis_exam_submissions';
const MAX_ATTEMPTS = 4;

function tableMissing(error) {
  const code = String(error?.code || '');
  const msg = String(error?.message || '');
  return code === '42P01' || code === 'PGRST205' || /does not exist|schema cache/i.test(msg);
}

export async function recordSubmissionStart({
  institutionId,
  studentId,
  edesisStudentId,
  examId,
  kitapcikTuru,
  kitapcikTuruSay,
  dersCevaplari,
  submittedBy
}) {
  try {
    const { data, error } = await supabaseAdmin
      .from(TABLE)
      .insert({
        institution_id: institutionId || null,
        student_id: studentId || null,
        edesis_student_id: String(edesisStudentId),
        edesis_exam_id: String(examId),
        kitapcik_turu: kitapcikTuru || null,
        kitapcik_turu_say: kitapcikTuruSay || null,
        ders_cevaplari: dersCevaplari,
        status: 'pending',
        submitted_by: submittedBy || null
      })
      .select('id')
      .single();
    if (error) {
      if (!tableMissing(error)) console.warn('[edesis-submission-log] insert', error.message);
      return null;
    }
    return data?.id || null;
  } catch (e) {
    console.warn('[edesis-submission-log] insert', e instanceof Error ? e.message : e);
    return null;
  }
}

export async function recordSubmissionOutcome(id, patch = {}) {
  if (!id) return;
  try {
    const row = { ...patch, updated_at: new Date().toISOString() };
    const { error } = await supabaseAdmin.from(TABLE).update(row).eq('id', id);
    if (error && !tableMissing(error)) console.warn('[edesis-submission-log] update', error.message);
  } catch (e) {
    console.warn('[edesis-submission-log] update', e instanceof Error ? e.message : e);
  }
}

/** Gönderim sonucunu tabloya yazılacak alanlara çevirir. */
export function outcomeFromIngest({ ingest, job, localImport }) {
  if (ingest?.conflict) {
    return { status: 'conflict', http_status: 409, message: ingest.message || null };
  }
  if (!ingest?.ok) {
    return {
      status: 'rejected',
      http_status: ingest?.httpStatus || null,
      message: String(ingest?.rejected?.[0]?.reason || ingest?.message || '').slice(0, 500) || null,
      rejected: ingest?.rejected || null
    };
  }
  const state = String(job?.state || '');
  const confirmed = Number(localImport?.imported || 0) > 0;
  return {
    status: confirmed ? 'result_confirmed' : state === 'Failed' ? 'failed' : 'accepted',
    http_status: 202,
    job_id: ingest.jobId || null,
    job_state: state || null,
    message: String(job?.message || ingest.message || '').slice(0, 500) || null,
    rejected: ingest.rejected?.length ? ingest.rejected : null,
    ...(confirmed ? { result_confirmed_at: new Date().toISOString() } : {})
  };
}

/**
 * Sonucu Edesis'te oluşmamış gönderimleri kontrol et, gerekirse yeniden gönder.
 * - exam_results'ta sonuç varsa → result_confirmed
 * - Edesis'te sonuç varsa (canlı kontrol) → result_confirmed
 * - Yoksa ve son denemeden 20 dk geçtiyse → replace=true ile yeniden gönder (en çok 4 deneme)
 */
export async function reconcileEdesisSubmissions({
  submit,
  pollJob,
  hasEdesisResult,
  budgetMs = 30_000,
  limit = 25,
  onlyId = ''
} = {}) {
  const started = Date.now();
  let q = supabaseAdmin
    .from(TABLE)
    .select('*')
    .is('result_confirmed_at', null)
    .in('status', ['pending', 'accepted', 'failed', 'rejected', 'error'])
    .gte('created_at', new Date(Date.now() - 45 * 86400_000).toISOString())
    .order('created_at', { ascending: true })
    .limit(limit);
  if (onlyId) q = supabaseAdmin.from(TABLE).select('*').eq('id', onlyId).limit(1);
  const { data, error } = await q;
  if (error) {
    if (tableMissing(error)) return { ok: true, skipped: 'table_missing' };
    throw error;
  }
  const out = { ok: true, checked: 0, confirmed: 0, resent: 0, gaveUp: 0, items: [] };
  for (const row of data || []) {
    if (Date.now() - started > budgetMs) break;
    out.checked += 1;
    const item = { id: row.id, student_id: row.student_id, exam: row.edesis_exam_id };
    try {
      const localId = row.student_id ? `edesis-${row.edesis_exam_id}-${row.student_id}` : '';
      let found = false;
      if (localId) {
        const { data: ex } = await supabaseAdmin.from('exam_results').select('id').eq('id', localId).maybeSingle();
        found = Boolean(ex?.id);
      }
      if (!found && hasEdesisResult) {
        found = await hasEdesisResult(row.edesis_exam_id, row.edesis_student_id).catch(() => false);
      }
      if (found) {
        await recordSubmissionOutcome(row.id, {
          status: 'result_confirmed',
          result_confirmed_at: new Date().toISOString()
        });
        out.confirmed += 1;
        item.action = 'confirmed';
        out.items.push(item);
        continue;
      }
      const lastAt = new Date(row.last_attempt_at || row.created_at).getTime();
      const dueMs = onlyId ? 0 : 20 * 60_000;
      if (Date.now() - lastAt < dueMs) {
        item.action = 'wait';
        out.items.push(item);
        continue;
      }
      if (Number(row.attempts || 1) >= MAX_ATTEMPTS && !onlyId) {
        await recordSubmissionOutcome(row.id, { status: 'gave_up' });
        out.gaveUp += 1;
        item.action = 'gave_up';
        out.items.push(item);
        continue;
      }
      const ingest = await submit(row.edesis_exam_id, {
        replace: true,
        results: [
          {
            ogrenciId: Number(row.edesis_student_id),
            kitapcikTuru: row.kitapcik_turu,
            ...(row.kitapcik_turu_say ? { kitapcikTuruSay: row.kitapcik_turu_say } : {}),
            dersCevaplari: row.ders_cevaplari
          }
        ]
      });
      let job = null;
      if (ingest?.ok && ingest.jobId && pollJob) {
        job = await pollJob(row.edesis_exam_id, ingest.jobId).catch(() => null);
      }
      const patch = outcomeFromIngest({ ingest, job, localImport: null });
      await recordSubmissionOutcome(row.id, {
        ...patch,
        attempts: Number(row.attempts || 1) + 1,
        last_attempt_at: new Date().toISOString()
      });
      out.resent += 1;
      item.action = 'resent';
      item.result = patch.status;
      item.message = patch.message;
      out.items.push(item);
    } catch (e) {
      item.action = 'error';
      item.error = e instanceof Error ? e.message : String(e);
      out.items.push(item);
    }
  }
  return out;
}
