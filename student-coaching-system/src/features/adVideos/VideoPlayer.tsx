import { useEffect, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { resolveApiUrl } from '../../lib/session';
import { adVideosApi } from './api';

/**
 * Videoyu panelde oynatır (Drive dosyası sunucu üzerinden parça parça gelir;
 * izleyenin Google hesabı gerekmez). Drive dosya kimliği yoksa Drive bağlantısı gösterilir.
 */
export default function VideoPlayer({
  submissionId,
  driveUrl,
  playable = true,
  className = ''
}: {
  submissionId: string | null | undefined;
  driveUrl?: string | null;
  playable?: boolean;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setSrc(null);
    setErr(null);
    if (!submissionId || !playable) return;
    let alive = true;
    adVideosApi
      .streamUrl(submissionId)
      .then((r) => {
        if (!alive) return;
        if (r.url) setSrc(resolveApiUrl(r.url));
        else setErr(r.reason || 'Bu video panelde oynatılamıyor.');
      })
      .catch((e) => alive && setErr(e instanceof Error ? e.message : 'Video açılamadı'));
    return () => {
      alive = false;
    };
  }, [submissionId, playable]);

  const driveLink = driveUrl ? (
    <a href={driveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:underline">
      Drive’da aç <ExternalLink className="h-3.5 w-3.5" />
    </a>
  ) : null;

  if (!submissionId || !playable) {
    return <div className={`rounded-xl bg-slate-100 p-4 text-center text-sm text-slate-600 ${className}`}>Bu video panelde oynatılamıyor. {driveLink}</div>;
  }
  return (
    <div className={className}>
      <div className="relative w-full overflow-hidden rounded-xl bg-black">
        {src ? (
          <video
            src={src}
            controls
            playsInline
            preload="metadata"
            className="mx-auto max-h-[70vh] w-full bg-black"
            onError={() => setErr('Video oynatılamadı; Drive’da açmayı deneyin.')}
          />
        ) : (
          <div className="flex aspect-video items-center justify-center text-slate-400">
            {err ? <span className="px-4 text-center text-sm text-rose-300">{err}</span> : <Loader2 className="h-6 w-6 animate-spin" />}
          </div>
        )}
      </div>
      {err && driveLink ? <div className="mt-1">{driveLink}</div> : null}
    </div>
  );
}
