import { useEffect, useState } from 'react';
import AdminPool from '../features/trendRadar/AdminPool';
import AdminReport from '../features/trendRadar/AdminReport';
import { fetchTrendRadarStatus, readJson, type TrendRadarStatus } from '../features/trendRadar/api';
import { platformLabel } from '../features/trendRadar/format';
import TeacherBoard from '../features/trendRadar/TeacherBoard';

function connectionLabel(status: string) {
  if (status === 'pending') return 'Bağlantı bekleniyor';
  if (status === 'configured_fetch_not_enabled') return 'Anahtar var, toplama kapalı';
  if (status === 'configured') return 'Anahtar tanımlı';
  return 'Durum bilinmiyor';
}

function attachManifest() {
  const link = document.createElement('link');
  link.rel = 'manifest';
  link.href = '/trend-radar.webmanifest';
  link.setAttribute('data-trend-radar-manifest', '1');
  document.head.appendChild(link);
  return () => link.remove();
}

export default function TrendRadarPage() {
  const [status, setStatus] = useState<TrendRadarStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'pool' | 'board' | 'report'>('pool');

  useEffect(() => attachManifest(), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchTrendRadarStatus()
      .then(async (res) => {
        const body = await readJson<TrendRadarStatus>(res);
        if (cancelled) return;
        if (!res.ok || !body) {
          setError(res.status === 403 ? 'Bu sayfa için yetkiniz yok.' : 'Durum okunamadı.');
          setStatus(null);
          return;
        }
        setStatus(body);
        setError(null);
        if (!body.canManageAccounts) setTab('board');
      })
      .catch(() => {
        if (!cancelled) setError('Durum okunamadı.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const accountCount = status?.counts?.accounts;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6">
      <header className="rounded-3xl bg-black px-5 py-6 text-white shadow-sm">
        <p className="text-xs font-semibold tracking-[0.22em] text-orange-400">ONLINE VIP</p>
        <h1 className="mt-1 text-2xl font-semibold">Trend Radar</h1>
        <p className="mt-2 max-w-2xl text-sm text-white/80">
          Branş hesapları ve reklam videoları. Resmi API bağlı değilse canlı metrik boş kalır. 100.000 görüntüleme tek başına viral sayılmaz.
        </p>
      </header>

      {loading ? <p className="text-sm text-slate-500">Durum okunuyor…</p> : null}
      {error ? <p className="rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-950">{error}</p> : null}

      {status ? (
        <>
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {status.platforms.map((platform) => (
              <article key={platform.platform} className="rounded-2xl border border-black/10 bg-white p-4">
                <p className="text-sm font-semibold text-black">{platformLabel(platform.platform)}</p>
                <p className="mt-1 text-sm text-orange-700">{connectionLabel(platform.status)}</p>
                <p className="mt-2 text-xs text-slate-500">Canlı metrik: yok. Zamanlanmış iş kapalı.</p>
              </article>
            ))}
          </section>

          <section className="rounded-2xl border border-black/10 bg-white p-4 text-sm text-slate-700">
            <p>
              Başlangıç havuzu: grup başına {status.poolCapPerGroup} aktif hesap. A 500 bin ve üzeri, B 50 bin–499.999, C 50 bin altı.
            </p>
            <p className="mt-2">
              {status.schemaState === 'ok' && accountCount != null
                ? `Kayıtlı hesap: ${accountCount}. Bu sayı veritabanı kaydıdır, platform canlı metriği değildir.`
                : 'Hesap sayısı yok. Şema henüz bağlı değil ya da okunamadı.'}
            </p>
          </section>

          {status.canManageAccounts ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setTab('pool')}
                className={`min-h-11 rounded-full px-4 text-sm font-semibold ${tab === 'pool' ? 'bg-black text-white' : 'border border-black/10 bg-white'}`}
              >
                Havuz
              </button>
              <button
                type="button"
                onClick={() => setTab('board')}
                className={`min-h-11 rounded-full px-4 text-sm font-semibold ${tab === 'board' ? 'bg-orange-500 text-white' : 'border border-black/10 bg-white'}`}
              >
                Pano
              </button>
              <button
                type="button"
                onClick={() => setTab('report')}
                className={`min-h-11 rounded-full px-4 text-sm font-semibold ${tab === 'report' ? 'bg-orange-500 text-white' : 'border border-black/10 bg-white'}`}
              >
                Rapor
              </button>
            </div>
          ) : null}

          {status.canManageAccounts && tab === 'pool' ? <AdminPool /> : null}
          {status.canManageAccounts && tab === 'report' ? <AdminReport /> : null}
          {!status.canManageAccounts || tab === 'board' ? <TeacherBoard /> : null}
        </>
      ) : null}
    </div>
  );
}
