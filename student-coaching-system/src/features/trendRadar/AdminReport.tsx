import { useEffect, useState } from 'react';
import { downloadWeeklyReport, fetchAdminSummary, readJson } from './api';
import { formatCount, formatWhen, platformLabel } from './format';

type Mix = { name?: string; slug?: string; count: number };
type Pool = { A: number; B: number; C: number } | null;
type AccountRow = { id: string; name: string | null; platform: string | null; createdAt?: string; followers?: number | null; velocityPerHour?: number };
type BranchRow = { slug: string; views: number; videos: number };
type ErrorRow = { jobKind: string | null; platform: string | null; error: string | null; finishedAt: string | null };
type Connection = { platform: string; status: string };

type Summary = {
  available: boolean;
  platformMix: Mix[] | null;
  branchMix: Mix[] | null;
  followerPool: Pool;
  videoCount: number | null;
  views100k: number | null;
  views500k: number | null;
  fastestAccounts: AccountRow[] | null;
  bestBranches: BranchRow[] | null;
  latestAccounts: AccountRow[] | null;
  connections: Connection[] | null;
  collectionErrors: ErrorRow[] | null;
};

function connectionLabel(status: string) {
  if (status === 'pending') return 'Bağlantı bekleniyor';
  if (status === 'configured_fetch_not_enabled') return 'Anahtar var, toplama kapalı';
  if (status === 'configured') return 'Anahtar tanımlı';
  return 'Durum bilinmiyor';
}

function Count({ label, value }: { label: string; value: number | null }) {
  return (
    <article className="rounded-2xl border border-black/10 bg-white p-4">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-black">{value == null ? 'Kayıt yok' : formatCount(value)}</p>
    </article>
  );
}

export default function AdminReport() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [schemaState, setSchemaState] = useState<string>('ok');
  const [message, setMessage] = useState('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let gone = false;
    fetchAdminSummary().then(async (res) => {
      const json = await readJson<{ schemaState?: string; summary: Summary | null; message?: string }>(res);
      if (gone) return;
      if (!res.ok || !json) {
        setMessage(res.status === 403 ? 'Bu rapor yöneticilere açıktır.' : 'Özet okunamadı.');
        setSummary(null);
        return;
      }
      setSchemaState(json.schemaState || 'ok');
      setSummary(json.summary);
    });
    return () => {
      gone = true;
    };
  }, []);

  async function download() {
    setDownloading(true);
    setMessage('');
    const result = await downloadWeeklyReport();
    setDownloading(false);
    if (!result.ok) setMessage(result.message || 'Dosya üretilmedi.');
  }

  const missing = schemaState !== 'ok' || summary?.available === false;

  return (
    <div className="space-y-5">
      <section className="rounded-3xl border border-black/10 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-black">Yönetim özeti</h2>
            <p className="text-sm text-slate-500">Kayıtlı satırlardan. Canlı platform sayısı üretilmez.</p>
          </div>
          <button
            type="button"
            onClick={download}
            disabled={downloading || missing}
            className="min-h-11 rounded-full bg-orange-500 px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            {downloading ? 'Hazırlanıyor…' : 'Haftalık CSV'}
          </button>
        </div>
        {missing ? <p className="mt-3 text-sm text-orange-800">Şema bağlı değil ya da özet okunamadı. Sayı üretilmedi.</p> : null}
        {message ? <p className="mt-3 text-sm text-slate-600">{message}</p> : null}
      </section>

      {summary?.available ? (
        <>
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Count label="Video" value={summary.videoCount} />
            <Count label="100 bin ve üzeri" value={summary.views100k} />
            <Count label="500 bin ve üzeri" value={summary.views500k} />
          </section>
          <p className="text-xs text-slate-500">100 bin ve 500 bin birer filtredir. Viral kararı değildir.</p>

          <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <List title="Platform dağılımı" empty="Hesap yok." rows={summary.platformMix?.map((row) => `${platformLabel(row.name)}: ${formatCount(row.count)}`) || null} />
            <List title="Branş dağılımı" empty="Branş bağı yok." rows={summary.branchMix?.map((row) => `${row.slug}: ${formatCount(row.count)}`) || null} />
            <article className="rounded-2xl border border-black/10 bg-white p-4">
              <h3 className="text-sm font-semibold text-black">Takipçi havuzu</h3>
              {summary.followerPool ? (
                <p className="mt-2 text-sm text-slate-700">
                  A {formatCount(summary.followerPool.A)} · B {formatCount(summary.followerPool.B)} · C {formatCount(summary.followerPool.C)}
                </p>
              ) : (
                <p className="mt-2 text-sm text-slate-500">Havuzda hesap yok.</p>
              )}
            </article>
            <article className="rounded-2xl border border-black/10 bg-white p-4">
              <h3 className="text-sm font-semibold text-black">API bağlantısı</h3>
              <ul className="mt-2 space-y-1 text-sm text-slate-700">
                {(summary.connections || []).map((item) => (
                  <li key={item.platform}>
                    {platformLabel(item.platform)}: {connectionLabel(item.status)}
                  </li>
                ))}
              </ul>
            </article>
          </section>

          <List
            title="En hızlı hesaplar"
            empty="İki ölçümden hız çıkan hesap yok."
            rows={summary.fastestAccounts?.map((row) => `${row.name || 'Adsız'} · ${platformLabel(row.platform)} · ${row.velocityPerHour?.toFixed(1)} / saat`) || null}
          />
          <List
            title="En iyi branşlar"
            empty="Ölçülmüş görüntüleme yok."
            rows={summary.bestBranches?.map((row) => `${row.slug} · ${formatCount(row.views)} görüntüleme · ${formatCount(row.videos)} video`) || null}
          />
          <List
            title="Son hesaplar"
            empty="Tarihi olan hesap yok."
            rows={summary.latestAccounts?.map((row) => `${row.name || 'Adsız'} · ${platformLabel(row.platform)} · ${formatWhen(row.createdAt)}`) || null}
          />
          <List
            title="Toplama hataları"
            empty="Toplama hatası yok."
            rows={
              summary.collectionErrors == null
                ? null
                : summary.collectionErrors.map((row) => `${row.jobKind || 'iş'} · ${platformLabel(row.platform)} · ${row.error || 'hata'}`)
            }
          />
        </>
      ) : null}
    </div>
  );
}

function List({ title, rows, empty }: { title: string; rows: string[] | null; empty: string }) {
  return (
    <section className="rounded-2xl border border-black/10 bg-white p-4">
      <h3 className="text-sm font-semibold text-black">{title}</h3>
      {rows == null ? <p className="mt-2 text-sm text-slate-500">Kayıt yok.</p> : null}
      {rows && rows.length === 0 ? <p className="mt-2 text-sm text-slate-500">{empty}</p> : null}
      {rows && rows.length ? (
        <ul className="mt-2 space-y-1 text-sm text-slate-700">
          {rows.map((row) => (
            <li key={row}>{row}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
