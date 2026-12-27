import { useCallback, useEffect, useState } from 'react';
import { Download, Loader2, Play } from 'lucide-react';
import CrmTeacherVideoButton from './CrmTeacherVideoButton';
import { crmMediaLink, type CrmMediaLink, type CrmMessage } from '../../lib/crmInboxApi';

const LABELS: Record<string, string> = {
  image: 'Fotoğraf',
  video: 'Video',
  audio: 'Sesli mesaj',
  voice: 'Sesli mesaj',
  document: 'Belge',
  sticker: 'Çıkartma'
};

/** WhatsApp medya mesajının türü; dosyası yoksa (ya da açık bağlantısı varsa) null. */
export function whatsappMediaType(m: CrmMessage): string | null {
  const type = String(m.message_type || '').toLowerCase();
  if (!LABELS[type] || /^https?:\/\//i.test(String(m.media_url || ''))) return null;
  const media = m.payload?.[type] as { id?: unknown } | undefined;
  return media?.id ? type : null;
}

/** "[Video]" gibi, dosyanın kendisi görünürken gereksiz kalan etiket mi? */
export function isMediaPlaceholder(m: CrmMessage, type: string) {
  return m.body === `[${LABELS[type]}]`;
}

/**
 * WhatsApp'tan gelen dosya. Adres mesajla birlikte gelmez: açılınca sunucudan
 * yetki denetimli, 10 dakikalık bağlantı istenir.
 */
export default function CrmMediaAttachment({
  m,
  type,
  mine,
  teacherVideo = false
}: {
  m: CrmMessage;
  type: string;
  mine: boolean;
  /** Kurum içi sohbette yönetici: video öğretmenin profil sayfasına konabilir */
  teacherVideo?: boolean;
}) {
  const isPicture = type === 'image' || type === 'sticker';
  const [link, setLink] = useState<CrmMediaLink | null>(null);
  const [busy, setBusy] = useState<'open' | 'download' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retried, setRetried] = useState(false);

  const load = useCallback(async () => {
    setBusy('open');
    setError(null);
    try {
      setLink((await crmMediaLink(m.id)).data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Dosya açılamadı');
    } finally {
      setBusy(null);
    }
  }, [m.id]);

  // Fotoğraf kendiliğinden görünür; video, ses ve belge tıklanınca yüklenir
  useEffect(() => {
    if (isPicture) void load();
  }, [isPicture, load]);

  /** Bağlantının süresi dolmuşsa bir kez yenilenir */
  const onMediaError = () => {
    setLink(null);
    if (retried) {
      setError('Dosya gösterilemedi. İndirmeyi deneyin.');
      return;
    }
    setRetried(true);
    void load();
  };

  const openDocument = async () => {
    // Sekme tıklama anında açılmalı; yoksa tarayıcı engelliyor
    const tab = window.open('', '_blank');
    setBusy('open');
    setError(null);
    try {
      const { data } = await crmMediaLink(m.id);
      if (tab) {
        tab.opener = null;
        tab.location.href = data.url;
      } else window.location.href = data.url;
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : 'Dosya açılamadı');
    } finally {
      setBusy(null);
    }
  };

  const download = async () => {
    setBusy('download');
    setError(null);
    try {
      const { data } = await crmMediaLink(m.id, true);
      const a = document.createElement('a');
      a.href = data.url;
      a.download = data.filename;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Dosya indirilemedi');
    } finally {
      setBusy(null);
    }
  };

  const filename = (m.payload?.[type] as { filename?: string } | undefined)?.filename;
  const btn = `inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium disabled:opacity-60 ${
    mine ? 'bg-emerald-700 text-white hover:bg-emerald-800' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
  }`;

  return (
    <div className="mb-1 space-y-1">
      {link && isPicture ? (
        <a href={link.url} target="_blank" rel="noopener noreferrer" className="block">
          <img
            src={link.url}
            alt={LABELS[type]}
            onError={onMediaError}
            className="max-h-52 w-full rounded-lg object-contain"
          />
        </a>
      ) : null}
      {link && type === 'video' ? (
        <video src={link.url} controls playsInline onError={onMediaError} className="max-h-72 w-full rounded-lg bg-black" />
      ) : null}
      {link && (type === 'audio' || type === 'voice') ? (
        <audio src={link.url} controls onError={onMediaError} className="w-60 max-w-full" />
      ) : null}
      {type === 'document' && filename ? <p className="break-all text-xs font-medium">{filename}</p> : null}
      <div className="flex flex-wrap gap-1">
        {!link ? (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void (type === 'document' ? openDocument() : load())}
            className={btn}
          >
            {busy === 'open' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            {LABELS[type]} aç
          </button>
        ) : null}
        <button type="button" disabled={busy !== null} onClick={() => void download()} className={btn}>
          {busy === 'download' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          İndir
        </button>
      </div>
      {teacherVideo && type === 'video' && !mine ? <CrmTeacherVideoButton messageId={m.id} btn={btn} /> : null}
      {error ? <p className={`text-[11px] ${mine ? 'text-emerald-50' : 'text-rose-600'}`}>{error}</p> : null}
    </div>
  );
}
