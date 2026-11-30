import { FormEvent, useEffect, useState } from 'react';
import {
  analyzeTrendVideo,
  fetchTrendAiStatus,
  fetchTrendDashboard,
  readJson,
  submitTrendIdea,
  toggleTrendFavorite,
  type TrendAccountSummary,
  type TrendAnalysis,
  type TrendContentConnection,
  type TrendDashboard,
  type TrendVideoCard
} from './api';
import ContentPanel from './ContentPanel';
import { filterContentCards, VIEW_FILTERS, WINDOW_FILTERS } from './filters';
import NotificationPrefs from './NotificationPrefs';
import { formatCount, formatWhen, platformLabel } from './format';
import VideoCard from './VideoCard';

function Notice({ children }: { children: string }) {
  return <p className="rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-950">{children}</p>;
}

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-11 shrink-0 rounded-full px-3 text-sm font-semibold ${active ? 'bg-orange-500 text-white' : 'border border-black/10 bg-white text-black'}`}
    >
      {children}
    </button>
  );
}

function AccountRow({ account }: { account: TrendAccountSummary }) {
  return (
    <article className="rounded-2xl border border-black/10 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold text-black">{account.name}</h3>
        {account.isAd ? <span className="rounded-full bg-black px-2 py-0.5 text-xs text-orange-400">Reklam videosu</span> : null}
      </div>
      <p className="mt-1 text-sm text-slate-700">
        {platformLabel(account.platform)} · Takipçi: {formatCount(account.followers)}
        {account.followerGroup ? ` · Grup ${account.followerGroup}` : ' · Grup yok'}
      </p>
      <p className="mt-1 text-sm text-slate-500">Eklenme: {formatWhen(account.createdAt)}</p>
      {account.profileUrl ? (
        <a href={account.profileUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-orange-700">
          Profili aç
        </a>
      ) : null}
    </article>
  );
}

function VideoList({
  cards,
  empty,
  pendingId,
  analyzeId,
  onFavorite,
  onAnalyze
}: {
  cards: TrendVideoCard[];
  empty: string;
  pendingId: string | null;
  analyzeId: string | null;
  onFavorite: (postId: string) => void;
  onAnalyze: (postId: string) => void;
}) {
  if (!cards.length) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {cards.map((card) => (
        <VideoCard
          key={card.id}
          card={card}
          pending={pendingId === card.id || analyzeId === card.id}
          onFavorite={onFavorite}
          onAnalyze={onAnalyze}
        />
      ))}
    </div>
  );
}

export default function TeacherBoard() {
  const [branch, setBranch] = useState('all');
  const [thresholdId, setThresholdId] = useState<string | null>(null);
  const [windowId, setWindowId] = useState<string | null>(null);
  const [data, setData] = useState<TrendDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [ideaError, setIdeaError] = useState<string | null>(null);
  const [ideaOk, setIdeaOk] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [connection, setConnection] = useState<TrendContentConnection | null>(null);
  const [analysis, setAnalysis] = useState<TrendAnalysis | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analyzeId, setAnalyzeId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchTrendAiStatus()
      .then(async (res) => {
        const body = await readJson<TrendContentConnection>(res);
        if (!cancelled && res.ok && body) setConnection(body);
      })
      .catch(() => {
        if (!cancelled) setConnection(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchTrendDashboard(branch)
      .then(async (res) => {
        const body = await readJson<TrendDashboard>(res);
        if (cancelled) return;
        if (!res.ok || !body) {
          setError('Pano okunamadı. Kart üretilmedi.');
          setData(null);
          return;
        }
        setData(body);
        setError(null);
      })
      .catch(() => {
        if (!cancelled) setError('Pano okunamadı. Kart üretilmedi.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [branch, reload]);

  async function onFavorite(postId: string) {
    setPendingId(postId);
    try {
      const res = await toggleTrendFavorite(postId);
      const body = await readJson<{ message?: string }>(res);
      if (!res.ok) setError(body?.message || 'Favori yazılamadı.');
      else setReload((value) => value + 1);
    } catch {
      setError('Favori yazılamadı.');
    } finally {
      setPendingId(null);
    }
  }

  async function onAnalyze(postId: string) {
    setAnalyzeId(postId);
    setAnalyzeError(null);
    try {
      const res = await analyzeTrendVideo(postId);
      const body = await readJson<{
        status?: string;
        label?: string;
        stored?: boolean;
        message?: string;
        analysis?: TrendAnalysis | null;
      }>(res);
      if (body?.status === 'pending' || body?.label === 'bağlantı bekleniyor') {
        setAnalysis(null);
        setAnalyzeError('Bağlantı bekleniyor. Fikir kaydedilmedi.');
        return;
      }
      if (!res.ok || !body?.stored || !body.analysis) {
        setAnalysis(null);
        setAnalyzeError(body?.message || 'Fikir kaydedilmedi.');
        return;
      }
      setAnalysis(body.analysis);
      setReload((value) => value + 1);
    } catch {
      setAnalysis(null);
      setAnalyzeError('Fikir kaydedilmedi.');
    } finally {
      setAnalyzeId(null);
    }
  }

  async function onIdea(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIdeaError(null);
    setIdeaOk(null);
    const form = new FormData(event.currentTarget);
    try {
      const res = await submitTrendIdea({
        title: String(form.get('title') || ''),
        body: String(form.get('body') || ''),
        branchSlug: branch !== 'all' ? branch : null
      });
      const body = await readJson<{ message?: string }>(res);
      if (!res.ok) {
        setIdeaError(body?.message || 'Fikir yazılamadı.');
        return;
      }
      setIdeaOk('Fikir kaydedildi.');
      setReload((value) => value + 1);
      event.currentTarget.reset();
    } catch {
      setIdeaError('Fikir yazılamadı.');
    }
  }

  const sections = data?.sections;
  const schemaMissing = data?.schemaState === 'not_ready' || data?.reason === 'schema_not_ready';
  const unavailable = data?.reason === 'unavailable' || data?.schemaState === 'unavailable';

  return (
    <div className="space-y-5">
      {loading ? <p className="text-sm text-slate-500">Pano okunuyor…</p> : null}
      {error ? <Notice>{error}</Notice> : null}
      {schemaMissing ? (
        <Notice>Trend Radar tabloları henüz bağlı değil. Branş, hesap ve video listeleri boş bırakıldı.</Notice>
      ) : null}
      {unavailable && !sections ? <Notice>Pano okunamadı. Örnek kart üretilmedi.</Notice> : null}
      {data?.reason === 'no_branches' ? (
        <Notice>Henüz branş atanmadı. Yönetici branş bağlayınca hesaplar burada görünür.</Notice>
      ) : null}

      <NotificationPrefs />

      <ContentPanel
        connection={connection}
        schemaState={data?.schemaState}
        pending={analyzeId != null}
        error={analyzeError}
        result={analysis}
        saved={data?.analyses}
      />

      {data?.branches && data.branches.length ? (
        <div className="flex gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setBranch('all')}
            className={`min-h-11 shrink-0 rounded-full px-3 text-sm font-semibold ${branch === 'all' ? 'bg-black text-white' : 'border border-black/10 bg-white text-black'}`}
          >
            Tümü
          </button>
          {data.branches.map((item) => (
            <button
              key={item.slug}
              type="button"
              onClick={() => setBranch(item.slug)}
              className={`min-h-11 shrink-0 rounded-full px-3 text-sm font-semibold ${branch === item.slug ? 'bg-orange-500 text-white' : 'border border-black/10 bg-white text-black'}`}
            >
              {item.kind === 'ad_creative' ? 'Reklam videosu' : item.name}
            </button>
          ))}
        </div>
      ) : null}

      {data?.cards ? (
        <section className="space-y-3">
          <div>
            <h2 className="text-base font-semibold text-black">Eşik ve süre</h2>
            <p className="text-sm text-slate-500">Görüntüleme eşiği bir filtredir. Viral kararı değildir.</p>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            <FilterChip active={thresholdId == null} onClick={() => setThresholdId(null)}>
              Tüm eşikler
            </FilterChip>
            {VIEW_FILTERS.map((item) => (
              <FilterChip key={item.id} active={thresholdId === item.id} onClick={() => setThresholdId(item.id)}>
                {item.label}
              </FilterChip>
            ))}
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            <FilterChip active={windowId == null} onClick={() => setWindowId(null)}>
              Tüm süreler
            </FilterChip>
            {WINDOW_FILTERS.map((item) => (
              <FilterChip key={item.id} active={windowId === item.id} onClick={() => setWindowId(item.id)}>
                {item.label}
              </FilterChip>
            ))}
          </div>
          {thresholdId || windowId ? (
            <VideoList
              cards={filterContentCards(data.cards, thresholdId, windowId)}
              empty="Bu eşikte ölçülmüş video yok."
              pendingId={pendingId}
              analyzeId={analyzeId}
              onFavorite={onFavorite}
              onAnalyze={onAnalyze}
            />
          ) : (
            <p className="text-sm text-slate-500">Eşik veya süre seçilmedi.</p>
          )}
        </section>
      ) : null}

      {sections && data?.reason !== 'no_branches' ? (
        <>
          <section className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-black">Takip edilen hesaplar</h2>
              <p className="text-sm text-slate-500">Seçili branşa bağlı hesaplar.</p>
            </div>
            {sections.followedAccounts.length ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {sections.followedAccounts.map((account) => (
                  <AccountRow key={account.id} account={account} />
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500">Bu branşta hesap yok.</p>
            )}
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-black">Yeni hesaplar</h2>
              <p className="text-sm text-slate-500">Son 7 günde eklenenler.</p>
            </div>
            {sections.newAccounts.length ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {sections.newAccounts.map((account) => (
                  <AccountRow key={account.id} account={account} />
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500">Son 7 günde eklenen hesap yok.</p>
            )}
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-black">100 bin ve üzeri görüntüleme</h2>
              <p className="text-sm text-slate-500">Bu bir filtredir. Viral kararı değildir.</p>
            </div>
            <VideoList
              cards={sections.views100k}
              empty="100 bin görüntülemeye ulaşmış video yok."
              pendingId={pendingId}
              analyzeId={analyzeId}
              onFavorite={onFavorite}
              onAnalyze={onAnalyze}
            />
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-black">Yükselen</h2>
              <p className="text-sm text-slate-500">İki ölçüm arasında görüntüleme artışı. Tek ölçüm buraya girmez.</p>
            </div>
            <VideoList cards={sections.rising} empty="Yükselen video yok." pendingId={pendingId}
              analyzeId={analyzeId} onFavorite={onFavorite} onAnalyze={onAnalyze} />
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-black">En çok görüntülenen</h2>
              <p className="text-sm text-slate-500">Görüntümesi olmayan videolar sıralanmaz.</p>
            </div>
            <VideoList
              cards={sections.mostViewed}
              empty="Ölçülmüş görüntümesi olan video yok."
              pendingId={pendingId}
              analyzeId={analyzeId}
              onFavorite={onFavorite}
              onAnalyze={onAnalyze}
            />
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-black">Haftalık</h2>
              <p className="text-sm text-slate-500">Yayın tarihi son 7 gün. Tarihi olmayan video burada yok.</p>
            </div>
            <VideoList cards={sections.weekly} empty="Bu hafta yayın tarihi olan video yok." pendingId={pendingId}
              analyzeId={analyzeId} onFavorite={onFavorite} onAnalyze={onAnalyze} />
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-black">Favoriler</h2>
            </div>
            <VideoList cards={sections.favorites} empty="Favori video yok." pendingId={pendingId}
              analyzeId={analyzeId} onFavorite={onFavorite} onAnalyze={onAnalyze} />
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-black">İçerik fikirleri</h2>
              <p className="text-sm text-slate-500">Buraya yazılan fikir sizin notunuzdur. Otomatik fikir üretilmez.</p>
            </div>
            {sections.ideas.length ? (
              <div className="grid grid-cols-1 gap-3">
                {sections.ideas.map((idea) => (
                  <article key={idea.id} className="rounded-2xl border border-black/10 bg-white p-4">
                    <h3 className="font-semibold text-black">{idea.title}</h3>
                    {idea.body ? <p className="mt-1 text-sm text-slate-700">{idea.body}</p> : null}
                    <p className="mt-2 text-xs text-slate-500">{formatWhen(idea.createdAt)}</p>
                  </article>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500">İçerik fikri yok.</p>
            )}
            {data?.schemaState === 'ok' ? (
              <form className="grid gap-3 rounded-2xl border border-black/10 bg-white p-4" onSubmit={onIdea}>
                <label className="text-sm text-slate-700">
                  Fikir başlığı
                  <input name="title" required className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
                </label>
                <label className="text-sm text-slate-700">
                  Not
                  <textarea name="body" rows={3} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
                </label>
                {ideaError ? <p className="text-sm text-orange-800">{ideaError}</p> : null}
                {ideaOk ? <p className="text-sm text-black">{ideaOk}</p> : null}
                <button type="submit" className="min-h-11 rounded-xl bg-orange-500 px-4 text-sm font-semibold text-white">
                  Fikri kaydet
                </button>
              </form>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}
