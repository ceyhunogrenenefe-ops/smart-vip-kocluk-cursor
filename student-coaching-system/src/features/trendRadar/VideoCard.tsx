import type { TrendVideoCard } from './api';
import { formatCount, formatWhen, platformLabel } from './format';

export default function VideoCard({
  card,
  pending,
  onFavorite,
  onAnalyze
}: {
  card: TrendVideoCard;
  pending?: boolean;
  onFavorite: (postId: string) => void;
  onAnalyze?: (postId: string) => void;
}) {
  const score =
    card.trendScore == null ? 'Skor yok' : `${formatCount(card.trendScore)}${card.reliability == null ? '' : ` · güven %${Math.round(card.reliability * 100)}`}`;

  return (
    <article className="overflow-hidden rounded-2xl border border-black/10 bg-white">
      <div className="aspect-video bg-black">
        {card.thumbnailUrl ? (
          <img src={card.thumbnailUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-white/70">Görsel yok</div>
        )}
      </div>
      <div className="space-y-2 p-4">
        <div className="flex flex-wrap gap-2">
          {card.isAd ? <span className="rounded-full bg-black px-2 py-0.5 text-xs text-orange-400">Reklam videosu</span> : null}
          {card.reaches100k ? (
            <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs text-orange-950">100 bin+</span>
          ) : null}
          {card.isViral ? <span className="rounded-full bg-orange-500 px-2 py-0.5 text-xs font-semibold text-white">Viral</span> : null}
        </div>
        <h3 className="text-base font-semibold text-black">{card.title || 'Başlıksız video'}</h3>
        <p className="text-sm text-slate-700">
          {card.accountName || 'Hesap yok'} · {platformLabel(card.platform)}
        </p>
        <p className="text-sm text-slate-700">Takipçi: {formatCount(card.followers)}</p>
        <p className="text-sm text-slate-700">
          Görüntüleme: {formatCount(card.views)} · Beğeni: {formatCount(card.likes)} · Yorum: {formatCount(card.comments)}
        </p>
        <p className="text-sm text-slate-700">Tarih: {formatWhen(card.publishedAt)}</p>
        <p className="text-sm text-slate-700">Trend skoru: {score}</p>
        <div className="flex flex-wrap gap-2 pt-1">
          <a
            href={card.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center rounded-xl bg-black px-3 text-sm font-semibold text-white"
          >
            Orijinali aç
          </a>
          <button
            type="button"
            disabled={pending}
            onClick={() => onFavorite(card.id)}
            className="inline-flex min-h-11 items-center rounded-xl border border-orange-500 px-3 text-sm font-semibold text-orange-700 disabled:opacity-60"
          >
            {card.isFavorite ? 'Favoride' : 'Favori'}
          </button>
          {onAnalyze ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => onAnalyze(card.id)}
              className="inline-flex min-h-11 items-center rounded-xl bg-orange-500 px-3 text-sm font-semibold text-white disabled:opacity-60"
            >
              İçerik üret
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
