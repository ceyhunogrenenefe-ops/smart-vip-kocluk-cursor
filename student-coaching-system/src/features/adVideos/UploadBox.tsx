import { useEffect, useRef, useState } from 'react';
import { ExternalLink, FileVideo, Link2, Loader2, Pause, Play, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { adVideosApi, type AdVideoMe, type UploadKind } from './api';
import { fmtBytes } from './format';
import { UploadAborted, uploadResumable } from './resumableUpload';

const field = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100';

type UploadState = { phase: 'idle' | 'uploading' | 'paused' | 'finalizing' | 'error'; sent: number; total: number; error?: string };

/** Ham (öğretmen) veya kurgu (yönetici/kurgu ekibi) videosunu Drive'a yükler ya da Drive bağlantısıyla teslim eder */
export default function UploadBox({
  taskId,
  kind,
  me,
  shootDate,
  canSubmit,
  buttonLabel,
  onDone,
  onBusyChange
}: {
  taskId: string;
  kind: UploadKind;
  me: AdVideoMe | null;
  /** Ham teslimde gönderilecek çekim tarihi (yoksa undefined) */
  shootDate?: string;
  canSubmit: boolean;
  buttonLabel: string;
  onDone: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState<{ file_name: string; size_bytes: number } | null>(null);
  const [up, setUp] = useState<UploadState>({ phase: 'idle', sent: 0, total: 0 });
  const [linkUrl, setLinkUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const sessionRef = useRef<{ id: string; uri: string; chunk: number } | null>(null);
  const uploadEnabled = Boolean(me?.upload.enabled);

  useEffect(() => {
    if (!uploadEnabled) return;
    adVideosApi
      .uploadPending(taskId, kind)
      .then((p) => setPending(p.session))
      .catch(() => setPending(null));
    return () => abortRef.current?.abort();
  }, [taskId, kind, uploadEnabled]);

  useEffect(() => {
    onBusyChange?.(up.phase === 'uploading' || up.phase === 'finalizing');
  }, [up.phase, onBusyChange]);

  const start = async () => {
    if (!file) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!['mp4', 'mov', 'm4v'].includes(ext)) return toast.error('Yalnız MP4 veya MOV video yüklenebilir');
    setUp({ phase: 'uploading', sent: 0, total: file.size });
    try {
      if (!sessionRef.current) {
        const s = await adVideosApi.uploadStart({ id: taskId, kind, file_name: file.name, mime_type: file.type, size: file.size, actual_shoot_date: shootDate });
        sessionRef.current = { id: s.session_id, uri: s.session_uri, chunk: s.chunk_bytes };
        if (s.resumed) toast.message('Yarım kalan yükleme kaldığı yerden sürüyor');
      }
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      await uploadResumable(file, sessionRef.current.uri, {
        chunkBytes: sessionRef.current.chunk,
        signal: ctrl.signal,
        onProgress: (p) => setUp((u) => ({ ...u, phase: 'uploading', sent: p.sent, total: p.total }))
      });
      setUp((u) => ({ ...u, phase: 'finalizing' }));
      let lastErr: unknown = null;
      for (let i = 0; i < 5; i += 1) {
        try {
          await adVideosApi.uploadFinalize(sessionRef.current.id);
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          if ((e as { status?: number }).status !== 409) break;
          await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
        }
      }
      if (lastErr) throw lastErr;
      toast.success(kind === 'edit' ? 'Kurgu yüklendi, öğretmenin onayına gitti' : 'Video Drive’a kaydedildi ve teslim edildi');
      sessionRef.current = null;
      setFile(null);
      setPending(null);
      setUp({ phase: 'idle', sent: 0, total: 0 });
      onDone();
    } catch (e) {
      if (e instanceof UploadAborted) {
        setUp((u) => ({ ...u, phase: 'paused' }));
        return;
      }
      const msg = e instanceof Error ? e.message : 'Yükleme başarısız';
      if (/süresi doldu/.test(msg)) sessionRef.current = null;
      setUp((u) => ({ ...u, phase: 'error', error: msg }));
    }
  };

  const submitLink = async () => {
    setBusy(true);
    try {
      await adVideosApi.submitLink(taskId, linkUrl.trim(), shootDate, kind);
      toast.success(kind === 'edit' ? 'Kurgu eklendi, öğretmenin onayına gitti' : 'Video teslim edildi');
      setLinkUrl('');
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Teslim edilemedi');
    } finally {
      setBusy(false);
    }
  };

  const pct = up.total ? Math.floor((up.sent / up.total) * 100) : 0;

  if (!uploadEnabled) {
    return (
      <div className="space-y-2">
        <p className="text-xs text-slate-600">
          Videoyu kurumun Drive klasörüne yükleyin, ardından videonun <b>dosya bağlantısını</b> buraya ekleyin.
          {me?.upload.link_folder_url ? (
            <>
              {' '}
              <a href={me.upload.link_folder_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-indigo-700 hover:underline">
                Drive klasörünü aç <ExternalLink className="h-3 w-3" />
              </a>
            </>
          ) : null}
        </p>
        <input value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://drive.google.com/file/d/…" inputMode="url" className={field} />
        <button
          type="button"
          disabled={busy || !linkUrl.trim() || !canSubmit}
          onClick={() => void submitLink()}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          <Link2 className="h-4 w-4" /> Bağlantıyla gönder
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {pending && up.phase === 'idle' ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Yarım kalan yükleme var: <b>{pending.file_name}</b> ({fmtBytes(pending.size_bytes)}). Aynı dosyayı seçerseniz kaldığı yerden devam eder.
        </p>
      ) : null}
      <input
        type="file"
        accept="video/mp4,video/quicktime,.mp4,.mov,.m4v"
        disabled={up.phase === 'uploading' || up.phase === 'finalizing'}
        onChange={(e) => {
          setFile(e.target.files?.[0] || null);
          sessionRef.current = null;
          setUp({ phase: 'idle', sent: 0, total: 0 });
        }}
        className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-600 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white"
      />
      {file ? (
        <p className="flex items-center gap-2 text-xs text-slate-600">
          <FileVideo className="h-4 w-4" /> {file.name} · {fmtBytes(file.size)}
        </p>
      ) : null}
      {up.phase !== 'idle' ? (
        <div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
            <div className="h-full rounded-full bg-indigo-600 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-xs text-slate-600">
            {up.phase === 'finalizing'
              ? 'Drive kaydı doğrulanıyor…'
              : `%${pct} · ${fmtBytes(up.sent)} / ${fmtBytes(up.total)}${up.phase === 'paused' ? ' · duraklatıldı' : ''}`}
          </p>
          {up.phase === 'error' ? <p className="mt-1 text-xs font-medium text-rose-700">{up.error}</p> : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {up.phase === 'uploading' ? (
          <button type="button" onClick={() => abortRef.current?.abort()} className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700">
            <Pause className="h-4 w-4" /> Duraklat
          </button>
        ) : (
          <button
            type="button"
            disabled={!file || up.phase === 'finalizing' || !canSubmit}
            onClick={() => void start()}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {up.phase === 'finalizing' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : up.phase === 'paused' || up.phase === 'error' ? (
              <Play className="h-4 w-4" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            {up.phase === 'paused' || up.phase === 'error' ? 'Devam et' : buttonLabel}
          </button>
        )}
      </div>
      <p className="text-xs text-slate-500">MP4 veya MOV. Video Drive’a kaydedilmeden gönderilmiş sayılmaz; yükleme sırasında bu pencereyi kapatmayın.</p>
    </div>
  );
}
