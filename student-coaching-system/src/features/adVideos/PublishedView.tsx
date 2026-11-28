import { useEffect, useMemo, useState } from 'react';
import { Clapperboard, Loader2, MessageCircle, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { AppModal } from '../../components/ui/AppModal';
import { matchesSearch } from '../../lib/turkishSearch';
import { adVideosApi, type PublishedVideo } from './api';
import { fmtDateTime } from './format';
import CommentsPanel from './CommentsPanel';
import VideoPlayer from './VideoPlayer';

/** Yayındaki videolar — giriş yapan tüm personel izler ve yorum yapar */
export default function PublishedView({ openId, onOpen }: { openId: string | null; onOpen: (id: string | null) => void }) {
  const [videos, setVideos] = useState<PublishedVideo[] | null>(null);
  const [q, setQ] = useState('');

  useEffect(() => {
    adVideosApi
      .published()
      .then((r) => setVideos(r.videos))
      .catch((e) => {
        toast.error(e.message);
        setVideos([]);
      });
  }, []);

  const list = useMemo(() => (videos || []).filter((v) => matchesSearch(`${v.title} ${v.teacher_name} ${v.theme || ''}`, q)), [videos, q]);
  const active = (videos || []).find((v) => v.id === openId) || null;

  return (
    <div className="space-y-3">
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Video veya öğretmen ara"
          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
        />
      </div>
      {!videos ? (
        <div className="flex justify-center py-12 text-slate-400">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : list.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((v) => (
            <li key={v.id}>
              <button
                type="button"
                onClick={() => onOpen(v.id)}
                className="flex h-full w-full flex-col rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:border-indigo-300"
              >
                <span className="mb-3 flex aspect-video w-full items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white">
                  <Clapperboard className="h-8 w-8 opacity-90" />
                </span>
                <span className="line-clamp-2 font-semibold text-slate-900">{v.title}</span>
                <span className="mt-0.5 text-xs text-slate-500">
                  {v.teacher_name} · {fmtDateTime(v.published_at)}
                </span>
                <span className="mt-2 inline-flex items-center gap-1 text-xs text-slate-500">
                  <MessageCircle className="h-3.5 w-3.5" /> {v.comment_count} yorum
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-12 text-center text-sm text-slate-500">
          Henüz yayında video yok. Öğretmen kurguyu onayladığında burada görünür.
        </div>
      )}

      <AppModal open={Boolean(active)} onClose={() => onOpen(null)} panelClassName="sm:max-w-3xl">
        {active ? (
          <>
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <h3 className="truncate text-base font-semibold text-slate-900">{active.title}</h3>
                <p className="text-xs text-slate-500">
                  {active.teacher_name} · {fmtDateTime(active.published_at)}
                </p>
              </div>
              <button type="button" onClick={() => onOpen(null)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100" aria-label="Kapat">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              <VideoPlayer submissionId={active.edit_submission_id} driveUrl={active.drive_url} playable={active.playable} />
              {active.idea ? <p className="whitespace-pre-wrap text-sm text-slate-700">{active.idea}</p> : null}
              <CommentsPanel
                taskId={active.id}
                onCountChange={(n) => setVideos((vs) => (vs || []).map((x) => (x.id === active.id ? { ...x, comment_count: n } : x)))}
              />
            </div>
          </>
        ) : null}
      </AppModal>
    </div>
  );
}
