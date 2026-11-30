import React, { useState } from 'react';
import { ExternalLink, Megaphone } from 'lucide-react';

/**
 * Sohbetin hangi reklamdan / gönderiden geldiğini okunur gösterir.
 * Veri: crm_conversations.ad_source_data (Meta referral alanları).
 *  - WhatsApp: headline, body (reklam metni), source_url (gönderi), image_url, media_type, ad_id
 *  - Instagram/Facebook: ads_context_data { ad_title, post_id, photo_url }, headline, ad_id
 */

type AdData = Record<string, unknown> | null | undefined;

function str(v: unknown): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
}

export type AdSourceSummary = {
  isAd: boolean;
  title: string;
  text: string;
  postUrl: string;
  imageUrl: string;
  mediaType: string;
  adId: string;
  postId: string;
  platform: string;
};

export function adSourceSummary(data: AdData): AdSourceSummary | null {
  if (!data || typeof data !== 'object') return null;
  const ctx = (data.ads_context_data && typeof data.ads_context_data === 'object'
    ? data.ads_context_data
    : {}) as Record<string, unknown>;
  const sourceType = str(data.source_type);
  const adId = str(data.ad_id) || str(data.source_id);
  const isAd = sourceType.startsWith('ad') || Boolean(adId) || Boolean(str(ctx.ad_title));
  const url = str(data.source_url);
  return {
    isAd,
    title: str(ctx.ad_title) || str(data.headline),
    text: str(data.body),
    postUrl: /^https?:\/\//i.test(url) ? url : '',
    imageUrl: str(data.image_url) || str(ctx.photo_url) || str(data.thumbnail_url),
    mediaType: str(data.media_type),
    adId,
    postId: str(ctx.post_id),
    platform: str(data.source_platform)
  };
}

const MEDIA_LABEL: Record<string, string> = {
  video: 'Video reklam',
  image: 'Görsel reklam',
  photo: 'Görsel reklam',
  carousel: 'Kaydırmalı reklam'
};

const PLATFORM_LABEL: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  whatsapp: 'WhatsApp'
};

/** Sohbet listesinde küçük "Reklam" rozeti; üzerine gelince reklam başlığı görünür. */
export function CrmAdChip({ data }: { data: AdData }) {
  const s = adSourceSummary(data);
  if (!s?.isAd) return null;
  return (
    <span
      className="inline-flex max-w-[11rem] items-center gap-1 truncate rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-800"
      title={s.title ? `Reklam: ${s.title}` : 'Reklamdan geldi'}
    >
      <Megaphone className="h-3 w-3 shrink-0" />
      <span className="truncate">{s.title ? `Reklam · ${s.title}` : 'Reklam'}</span>
    </span>
  );
}

/** Detay panelinde reklam kartı + istenirse ham teknik alanlar. */
export default function CrmAdSourceCard({ data }: { data: AdData }) {
  const [showRaw, setShowRaw] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const s = adSourceSummary(data);
  const raw = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;

  if (!s || !raw || !Object.keys(raw).length) {
    return <p className="mt-1 text-xs text-slate-400">Kaynak verisi yok</p>;
  }

  return (
    <div className="mt-1 space-y-2">
      {s.isAd ? (
        <div className="overflow-hidden rounded-lg border border-violet-200 bg-violet-50/60">
          <div className="flex items-center gap-1.5 border-b border-violet-100 px-2.5 py-1.5 text-[11px] font-semibold text-violet-900">
            <Megaphone className="h-3.5 w-3.5" />
            Reklamdan geldi
            {s.mediaType || s.platform ? (
              <span className="font-normal text-violet-700">
                · {[MEDIA_LABEL[s.mediaType.toLowerCase()] || '', PLATFORM_LABEL[s.platform] || '']
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            ) : null}
          </div>
          <div className="flex gap-2 p-2.5">
            {s.imageUrl && !imgFailed ? (
              <img
                src={s.imageUrl}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="h-16 w-16 shrink-0 rounded-md border border-violet-100 object-cover"
              />
            ) : null}
            <div className="min-w-0 flex-1 space-y-1">
              {s.title ? <p className="text-xs font-semibold leading-snug text-slate-900">{s.title}</p> : null}
              {s.text ? (
                <p className="line-clamp-4 whitespace-pre-line text-[11px] leading-snug text-slate-600" title={s.text}>
                  {s.text}
                </p>
              ) : null}
              {!s.title && !s.text ? (
                <p className="text-[11px] text-slate-500">Reklam başlığı gelmedi.</p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-violet-100 px-2.5 py-1.5">
            {s.postUrl ? (
              <a
                href={s.postUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md bg-violet-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-violet-700"
              >
                <ExternalLink className="h-3 w-3" />
                Gönderiyi aç
              </a>
            ) : (
              <span className="text-[11px] text-slate-500">Gönderi bağlantısı gelmedi</span>
            )}
            {s.adId ? (
              <span className="text-[10px] text-slate-500" title="Meta Reklam Yöneticisi'nde bu kimlikle aranabilir">
                Reklam no: <span className="font-mono">{s.adId}</span>
              </span>
            ) : null}
            {!s.adId && s.postId ? (
              <span className="text-[10px] text-slate-500">
                Gönderi no: <span className="font-mono">{s.postId}</span>
              </span>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="text-xs text-slate-600">Organik mesaj (reklamdan gelmedi).</p>
      )}

      <button
        type="button"
        onClick={() => setShowRaw((v) => !v)}
        className="text-[10px] font-medium text-slate-400 hover:text-slate-600"
      >
        {showRaw ? 'Teknik ayrıntıları gizle' : 'Teknik ayrıntılar'}
      </button>
      {showRaw ? (
        <dl className="space-y-1 text-xs text-slate-700">
          {Object.entries(raw).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-2">
              <dt className="text-slate-500">{k}</dt>
              <dd className="max-w-[55%] truncate text-right font-medium" title={typeof v === 'object' ? JSON.stringify(v) : String(v)}>
                {typeof v === 'object' ? JSON.stringify(v) : String(v)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
