import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarCheck, CheckCircle2, ExternalLink, History, Loader2, Pencil, RotateCcw, Scissors, ThumbsUp, Trash2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { AppModal } from '../../components/ui/AppModal';
import { adVideosApi, type AdVideoDetail, type AdVideoMe, type AdVideoSubmission } from './api';
import { EVENT_LABELS, STATUS_META, fmtBytes, fmtDateTime, fmtDay, todayKey } from './format';
import TaskFormModal from './TaskFormModal';
import UploadBox from './UploadBox';
import VideoPlayer from './VideoPlayer';

type Props = {
  taskId: string | null;
  me: AdVideoMe | null;
  onClose: () => void;
  onChanged: () => void;
};

const field = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100';

export function StatusBadge({ status }: { status: string }) {
  const m = STATUS_META[status] || STATUS_META.planned;
  return <span className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${m.cls}`}>{m.label}</span>;
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
      <dt className="shrink-0 text-xs font-semibold text-slate-500 sm:w-40">{k}</dt>
      <dd className="min-w-0 whitespace-pre-wrap break-words text-sm text-slate-800">{v || '—'}</dd>
    </div>
  );
}

const REVIEW_LABEL: Record<string, string> = {
  approved: 'Onaylandı',
  revision_requested: 'Düzeltme istendi',
  superseded: 'Yenisi yüklendi',
  pending: 'İnceleme bekliyor',
  teacher_approved: 'Öğretmen onayladı',
  teacher_changes: 'Öğretmen değişiklik istedi'
};

function SubmissionLine({ s }: { s: AdVideoSubmission }) {
  return (
    <li className="flex flex-col gap-1 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-900">
          {s.kind === 'edit' ? 'Kurgu' : 'Ham'} · v{s.version}{' '}
          {s.is_revision ? <span className="text-xs font-normal text-amber-700">({s.kind === 'edit' ? 'yeni kurgu' : 'düzeltme'})</span> : null}
        </p>
        <p className="text-xs text-slate-500">
          {fmtDateTime(s.uploaded_at)} · {s.source === 'drive_upload' ? 'Drive’a yüklendi' : 'Drive bağlantısı'}
          {s.size_bytes ? ` · ${fmtBytes(s.size_bytes)}` : ''}
        </p>
        {s.review_note ? <p className="mt-0.5 whitespace-pre-wrap text-xs text-amber-800">Not: {s.review_note}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="text-xs text-slate-500">{REVIEW_LABEL[s.review_status] || s.review_status}</span>
        <a href={s.drive_url} target="_blank" rel="noreferrer" className="rounded-lg p-1.5 text-indigo-700 hover:bg-indigo-50" title="Drive’da aç">
          <ExternalLink className="h-4 w-4" />
        </a>
      </div>
    </li>
  );
}

export default function TaskDetailModal({ taskId, me, onClose, onChanged }: Props) {
  const [d, setD] = useState<AdVideoDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [shootDate, setShootDate] = useState(todayKey());
  const [submitShootDate, setSubmitShootDate] = useState(todayKey());
  const [reviewNote, setReviewNote] = useState('');
  const [teacherNote, setTeacherNote] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const load = useCallback(async () => {
    if (!taskId) return;
    setLoading(true);
    try {
      const r = await adVideosApi.get(taskId);
      setD(r);
      setShootDate(r.task.actual_shoot_date || todayKey());
      setSubmitShootDate(r.task.actual_shoot_date || todayKey());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Görev açılamadı');
      onCloseRef.current();
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    setD(null);
    setReviewNote('');
    setTeacherNote('');
    void load();
  }, [load]);

  const refresh = async () => {
    await load();
    onChanged();
  };

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'İşlem başarısız');
    } finally {
      setBusy(false);
    }
  };

  const task = d?.task;
  const needsShootDate = Boolean(task && !task.actual_shoot_date);
  const isReviewer = Boolean(me?.access.reviewer);
  const subs = d?.submissions || [];
  const currentRaw = subs.find((s) => s.id === task?.current_submission_id) || subs.find((s) => (s.kind || 'raw') === 'raw') || null;
  const currentEdit = subs.find((s) => s.id === task?.current_edit_id) || subs.find((s) => s.kind === 'edit') || null;

  return (
    <AppModal open={Boolean(taskId)} onClose={uploading ? undefined : onClose} panelClassName="sm:max-w-3xl">
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-slate-900">{task?.title || 'Video'}</h3>
          {task ? (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <StatusBadge status={task.status} />
              {task.is_overdue ? <StatusBadge status="overdue" /> : null}
              {task.origin === 'self' ? <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">Öğretmenin kendi videosu</span> : null}
              {isReviewer ? <span>{task.teacher_name}</span> : null}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {d?.can.manage ? (
            <button type="button" onClick={() => setEditOpen(true)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" title="Düzenle">
              <Pencil className="h-4 w-4" />
            </button>
          ) : null}
          {d?.can.delete ? (
            <button
              type="button"
              title="Sil"
              className="rounded-lg p-2 text-rose-500 hover:bg-rose-50"
              onClick={() => {
                if (!task || !window.confirm('Bu video kaydı silinsin mi?')) return;
                void run(() => adVideosApi.remove(task.id), 'Silindi').then(onClose);
              }}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          ) : null}
          <button type="button" onClick={onClose} disabled={uploading} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100" aria-label="Kapat">
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        {loading || !task || !d ? (
          <div className="flex justify-center py-16 text-slate-400">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        ) : (
          <>
            {task.status === 'revision_requested' && task.review_note ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-xs font-semibold text-amber-900">Yeniden çekim / düzeltme notu · {fmtDateTime(task.review_note_at)}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-amber-950">{task.review_note}</p>
              </div>
            ) : null}
            {task.status === 'edit_revision' && task.teacher_note ? (
              <div className="rounded-xl border border-orange-200 bg-orange-50 p-3">
                <p className="text-xs font-semibold text-orange-900">Öğretmenin kurgu notu · {fmtDateTime(task.teacher_note_at)}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-orange-950">{task.teacher_note}</p>
              </div>
            ) : null}

            {/* ---------- Öğretmen: kurgu onayı */}
            {d.can.teacher_decide && currentEdit ? (
              <section className="space-y-3 rounded-2xl border border-violet-200 bg-violet-50/40 p-3">
                <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Scissors className="h-4 w-4 text-violet-600" /> Kurgulanmış videonuz onayınızda
                </h4>
                <VideoPlayer submissionId={currentEdit.id} driveUrl={currentEdit.drive_url} playable={Boolean(currentEdit.drive_file_id)} />
                <textarea value={teacherNote} onChange={(e) => setTeacherNote(e.target.value)} rows={2} placeholder="Değişiklik isteyecekseniz ne değişmeli? (onayda isteğe bağlı)" className={field} />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void run(() => adVideosApi.teacherDecide(task.id, 'approve', teacherNote), 'Onaylandı, video yayında')}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    <ThumbsUp className="h-4 w-4" /> Onaylıyorum
                  </button>
                  <button
                    type="button"
                    disabled={busy || !teacherNote.trim()}
                    onClick={() => void run(() => adVideosApi.teacherDecide(task.id, 'changes', teacherNote), 'Değişiklik isteğiniz kurgu ekibine iletildi')}
                    className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
                  >
                    <RotateCcw className="h-4 w-4" /> Değişiklik iste
                  </button>
                </div>
              </section>
            ) : null}

            {task.status === 'published' && currentEdit ? (
              <section className="space-y-2">
                <h4 className="text-sm font-semibold text-emerald-800">Yayındaki kurgu · {fmtDateTime(task.published_at)}</h4>
                <VideoPlayer submissionId={currentEdit.id} driveUrl={currentEdit.drive_url} playable={Boolean(currentEdit.drive_file_id)} />
              </section>
            ) : null}

            <dl className="space-y-2.5">
              <Row k="Video fikri / konusu" v={task.idea} />
              <Row k="Tema" v={task.theme} />
              <Row k="Çekim notu / senaryo" v={task.shoot_note} />
              {task.reference_url ? (
                <Row
                  k="Örnek video"
                  v={
                    <a href={task.reference_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-indigo-700 hover:underline">
                      Bağlantıyı aç <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  }
                />
              ) : null}
              {task.planned_shoot_at ? <Row k="Planlanan çekim" v={fmtDateTime(task.planned_shoot_at)} /> : null}
              {task.due_at ? <Row k="Son teslim" v={<span className={task.is_overdue ? 'font-semibold text-rose-700' : ''}>{fmtDateTime(task.due_at)}</span>} /> : null}
              <Row k="Gerçekleşen çekim" v={fmtDay(task.actual_shoot_date)} />
              <Row k="İlk teslim" v={fmtDateTime(task.first_submitted_at)} />
              <Row k="Son yükleme" v={fmtDateTime(task.last_uploaded_at)} />
              {task.edit_submitted_at ? <Row k="Kurgu yüklendi" v={fmtDateTime(task.edit_submitted_at)} /> : null}
              {task.published_at ? <Row k="Yayına çıktı" v={fmtDateTime(task.published_at)} /> : null}
            </dl>

            {/* ---------- Öğretmen: çekim kaydı */}
            {d.can.mark_shot ? (
              <section className="rounded-2xl border border-slate-200 p-3">
                <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <CalendarCheck className="h-4 w-4 text-sky-600" /> Çekim kaydı
                </h4>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input type="date" value={shootDate} max={todayKey()} onChange={(e) => setShootDate(e.target.value)} className={`${field} sm:max-w-[200px]`} />
                  <button
                    type="button"
                    disabled={busy || !shootDate}
                    onClick={() => void run(() => adVideosApi.markShot(task.id, shootDate), 'Çekim tarihi kaydedildi')}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
                  >
                    <CheckCircle2 className="h-4 w-4" /> {task.actual_shoot_date ? 'Tarihi güncelle' : 'Çektim'}
                  </button>
                </div>
                <p className="mt-1 text-xs text-slate-500">Videoyu henüz yüklemediyseniz de çekimi kaydedebilirsiniz.</p>
              </section>
            ) : null}

            {/* ---------- Öğretmen: ham video teslimi */}
            {d.can.submit ? (
              <section className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-3">
                <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Upload className="h-4 w-4 text-indigo-600" />
                  {task.first_submitted_at ? 'Yeni ham video yükle' : 'Videoyu yükle'}
                </h4>
                {needsShootDate ? (
                  <label className="mb-3 block">
                    <span className="mb-1 block text-xs font-semibold text-slate-600">Gerçekleşen çekim tarihi *</span>
                    <input type="date" value={submitShootDate} max={todayKey()} onChange={(e) => setSubmitShootDate(e.target.value)} className={`${field} sm:max-w-[200px]`} />
                  </label>
                ) : null}
                <UploadBox
                  taskId={task.id}
                  kind="raw"
                  me={me}
                  shootDate={needsShootDate ? submitShootDate : undefined}
                  canSubmit={!needsShootDate || Boolean(submitShootDate)}
                  buttonLabel="Yükle ve gönder"
                  onDone={() => void refresh()}
                  onBusyChange={setUploading}
                />
              </section>
            ) : null}

            {/* ---------- İnceleyici: ham video */}
            {currentRaw && isReviewer ? (
              <section className="space-y-3 rounded-2xl border border-slate-200 p-3">
                <h4 className="text-sm font-semibold text-slate-900">Öğretmenin yüklediği ham video · v{currentRaw.version}</h4>
                <VideoPlayer submissionId={currentRaw.id} driveUrl={currentRaw.drive_url} playable={Boolean(currentRaw.drive_file_id)} />
                {d.can.review ? (
                  <div className="space-y-2">
                    <textarea value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} rows={2} placeholder="Yeniden çekim isteyecekseniz açıklama (zorunlu)" className={field} />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void run(() => adVideosApi.review(task.id, 'approve', reviewNote), 'Ham video onaylandı, kurguya geçti')}
                        className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-4 w-4" /> Ham uygun, kurguya al
                      </button>
                      <button
                        type="button"
                        disabled={busy || !reviewNote.trim()}
                        onClick={() => void run(() => adVideosApi.review(task.id, 'revision', reviewNote), 'Öğretmenden yeniden çekim istendi')}
                        className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
                      >
                        <RotateCcw className="h-4 w-4" /> Yeniden çekim iste
                      </button>
                    </div>
                  </div>
                ) : null}
              </section>
            ) : null}

            {/* ---------- İnceleyici: kurgu yükle */}
            {d.can.upload_edit ? (
              <section className="rounded-2xl border border-violet-200 bg-violet-50/40 p-3">
                <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Scissors className="h-4 w-4 text-violet-600" /> {currentEdit ? 'Yeni kurgu yükle' : 'Kurguyu yükle ve öğretmene gönder'}
                </h4>
                {task.status === 'edit_review' ? <p className="mb-2 text-xs text-slate-600">Son kurgu öğretmenin onayında. Yeni kurgu yüklerseniz onun yerini alır.</p> : null}
                <UploadBox
                  taskId={task.id}
                  kind="edit"
                  me={me}
                  canSubmit
                  buttonLabel="Kurguyu yükle"
                  onDone={() => void refresh()}
                  onBusyChange={setUploading}
                />
              </section>
            ) : null}

            {isReviewer && currentEdit && task.status !== 'published' && !d.can.teacher_decide ? (
              <section className="space-y-2">
                <h4 className="text-sm font-semibold text-slate-900">Son kurgu · v{currentEdit.version}</h4>
                <VideoPlayer submissionId={currentEdit.id} driveUrl={currentEdit.drive_url} playable={Boolean(currentEdit.drive_file_id)} />
              </section>
            ) : null}

            {/* ---------- Geçmiş */}
            <section>
              <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
                <History className="h-4 w-4 text-slate-500" /> Yükleme geçmişi
              </h4>
              {subs.length ? (
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {subs.map((s) => (
                    <SubmissionLine key={s.id} s={s} />
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">Henüz yükleme yok.</p>
              )}
              {d.events.length ? (
                <ol className="mt-3 space-y-1.5 border-l-2 border-slate-200 pl-3">
                  {d.events.map((e) => (
                    <li key={e.id} className="text-xs text-slate-600">
                      <span className="font-medium text-slate-800">{EVENT_LABELS[e.kind] || e.kind}</span> · {fmtDateTime(e.created_at)}
                      {e.actor_name ? ` · ${e.actor_name}` : ''}
                      {e.note ? <span className="block whitespace-pre-wrap text-slate-500">{e.note}</span> : null}
                    </li>
                  ))}
                </ol>
              ) : null}
            </section>
          </>
        )}
      </div>
      {d?.can.manage ? <TaskFormModal open={editOpen} task={task} onClose={() => setEditOpen(false)} onSaved={() => void refresh()} /> : null}
    </AppModal>
  );
}
