import { FormEvent, useEffect, useState } from 'react';
import { fetchTrendRadarStatus, submitManualAccount, type TrendRadarStatus } from '../features/trendRadar/api';

const PLATFORM_LABEL: Record<string, string> = {
  instagram: 'Instagram',
  tiktok: 'TikTok',
  youtube: 'YouTube'
};

function platformLabel(status: string) {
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
  const [formError, setFormError] = useState<string | null>(null);
  const [formOk, setFormOk] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => attachManifest(), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchTrendRadarStatus()
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) {
          setError(res.status === 403 ? 'Bu sayfa için yetkiniz yok.' : 'Durum okunamadı.');
          setStatus(null);
          return;
        }
        setStatus(body as TrendRadarStatus);
        setError(null);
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

  async function onManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFormOk(null);
    const form = new FormData(event.currentTarget);
    const branches = String(form.get('branches') || '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const followersRaw = String(form.get('followers') || '').trim();
    const high = form.get('highPerforming') === 'on';
    setSaving(true);
    try {
      const res = await submitManualAccount({
        name: String(form.get('name') || ''),
        platform: String(form.get('platform') || ''),
        profileUrl: String(form.get('profileUrl') || ''),
        username: String(form.get('username') || ''),
        followers: followersRaw === '' ? null : Number(followersRaw),
        branches,
        subcategory: String(form.get('subcategory') || ''),
        description: String(form.get('description') || ''),
        highPerforming: high ? true : null,
        dataOrigin: 'manual'
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(body.message || 'Kayıt yazılmadı.');
        return;
      }
      setFormOk('Hesap kaydedildi. Canlı metrik çekilmedi.');
      event.currentTarget.reset();
    } catch {
      setFormError('Kayıt yazılmadı.');
    } finally {
      setSaving(false);
    }
  }

  const accountCount = status?.counts?.accounts;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6">
      <header className="rounded-3xl bg-black px-5 py-6 text-white shadow-sm">
        <p className="text-xs font-semibold tracking-[0.22em] text-orange-400">ONLINE VIP</p>
        <h1 className="mt-1 text-2xl font-semibold">Trend Radar</h1>
        <p className="mt-2 max-w-2xl text-sm text-white/80">
          Branş ve reklam hesapları burada toplanacak. Resmi API bağlı değilse metrik boş kalır.
          100.000 görüntüleme tek başına viral sayılmaz.
        </p>
      </header>

      {loading ? <p className="text-sm text-slate-500">Durum okunuyor…</p> : null}
      {error ? (
        <p className="rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-950">{error}</p>
      ) : null}

      {status ? (
        <>
          <section className="grid gap-3 sm:grid-cols-3">
            {status.platforms.map((platform) => (
              <article key={platform.platform} className="rounded-2xl border border-black/10 bg-white p-4">
                <p className="text-sm font-semibold text-black">{PLATFORM_LABEL[platform.platform] || platform.platform}</p>
                <p className="mt-1 text-sm text-orange-700">{platformLabel(platform.status)}</p>
                <p className="mt-2 text-xs text-slate-500">Metrik: yok</p>
              </article>
            ))}
          </section>

          <section className="rounded-2xl border border-black/10 bg-white p-4 text-sm text-slate-700">
            <p>
              Başlangıç havuzu: grup başına {status.poolCapPerGroup} hesap (A 500 bin ve üzeri, B 50 bin–499.999, C 50 bin altı).
            </p>
            <p className="mt-2">
              {status.schemaState === 'ok' && accountCount != null
                ? `Kayıtlı hesap: ${accountCount}. Bu sayı veritabanı kaydıdır, platform canlı metriği değildir.`
                : 'Hesap sayısı yok. Şema henüz bağlı değil ya da okunamadı.'}
            </p>
            <p className="mt-2 text-slate-500">
              Keşif işi kapalı. Video listesi bu fazda gösterilmez; örnek kart üretilmez.
            </p>
          </section>

          {status.canManageAccounts ? (
            <section className="rounded-2xl border border-black/10 bg-white p-4">
              <h2 className="text-base font-semibold text-black">Elle hesap</h2>
              <p className="mt-1 text-sm text-slate-500">
                Takipçi boş bırakılırsa grup yazılmaz. Yüksek performans kutusu işaretlenmezse boş kalır.
              </p>
              <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={onManual}>
                <label className="text-sm text-slate-700">
                  Ad
                  <input name="name" required className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
                </label>
                <label className="text-sm text-slate-700">
                  Platform
                  <select name="platform" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2">
                    <option value="instagram">Instagram</option>
                    <option value="tiktok">TikTok</option>
                    <option value="youtube">YouTube</option>
                  </select>
                </label>
                <label className="text-sm text-slate-700 sm:col-span-2">
                  Profil adresi
                  <input name="profileUrl" type="url" required placeholder="https://" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
                </label>
                <label className="text-sm text-slate-700">
                  Kullanıcı adı
                  <input name="username" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
                </label>
                <label className="text-sm text-slate-700">
                  Takipçi
                  <input name="followers" inputMode="numeric" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
                </label>
                <label className="text-sm text-slate-700 sm:col-span-2">
                  Branş kodları
                  <input name="branches" placeholder="lise-matematik, reklam-basarili-reklam-videolari" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
                </label>
                <label className="text-sm text-slate-700 sm:col-span-2">
                  Alt kategori veya sektör
                  <input name="subcategory" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
                </label>
                <label className="text-sm text-slate-700 sm:col-span-2">
                  Açıklama
                  <textarea name="description" rows={3} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2">
                  <input name="highPerforming" type="checkbox" className="h-4 w-4 accent-orange-500" />
                  Yüksek performans (elle)
                </label>
                {formError ? <p className="text-sm text-orange-800 sm:col-span-2">{formError}</p> : null}
                {formOk ? <p className="text-sm text-black sm:col-span-2">{formOk}</p> : null}
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 sm:col-span-2"
                >
                  {saving ? 'Kaydediliyor…' : 'Hesabı kaydet'}
                </button>
              </form>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
