import type { TrendAnalysis, TrendContentConnection } from './api';
import { formatWhen } from './format';

function Notice({ children }: { children: string }) {
  return <p className="rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-950">{children}</p>;
}

function Lines({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-black">{title}</h3>
      {items.length ? (
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-slate-500">Yok</p>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <p className="text-sm text-slate-700">
      <span className="font-semibold text-black">{label}: </span>
      {value || '—'}
    </p>
  );
}

export function AnalysisView({ analysis }: { analysis: TrendAnalysis }) {
  return (
    <article className="space-y-3 rounded-2xl border border-black/10 bg-white p-4">
      {analysis.createdAt ? <p className="text-xs text-slate-500">{formatWhen(analysis.createdAt)}</p> : null}
      <Lines title="Olgu" items={analysis.facts || []} />
      <Lines title="Varsayım" items={analysis.assumptions || []} />
      <Field label="Konu" value={analysis.topic} />
      <Field label="Kitle" value={analysis.audience} />
      <Field label="Branş" value={analysis.branch} />
      <Field label="Format" value={analysis.format} />
      <Field label="Açılış kancası" value={analysis.openingHook} />
      <Field label="Anlatım" value={analysis.narrativeStyle} />
      <Field label="Eğitim değeri" value={analysis.educationalValue} />
      <Field label="İzleyiciye fayda" value={analysis.viewerBenefit} />
      <Lines title="Ne işe yarayabilir" items={analysis.whatCanWork || []} />
      <Lines title="Özgün benzer fikirler" items={analysis.similarIdeas || []} />
      <Lines title="Aynı konuda 5 fikir" items={analysis.ideas || []} />
      <Lines title="İlk 3 saniye" items={analysis.openingLines || []} />
      <div>
        <h3 className="text-sm font-semibold text-black">30–60 sn metin</h3>
        <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{analysis.script || '—'}</p>
      </div>
      <Field label="Reels başlığı" value={analysis.reelsTitle} />
      <Field label="Açıklama" value={analysis.caption} />
      <Field label="Öğrenci sorusu" value={analysis.studentQuestion} />
    </article>
  );
}

export default function ContentPanel({
  connection,
  schemaState,
  pending,
  error,
  result,
  saved
}: {
  connection: TrendContentConnection | null;
  schemaState?: string;
  pending: boolean;
  error: string | null;
  result: TrendAnalysis | null;
  saved: TrendAnalysis[] | null | undefined;
}) {
  const waiting = connection?.status === 'pending';
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-semibold text-black">İçerik üretimi</h2>
        <p className="text-sm text-slate-500">
          Görüntüleme sayısı bir videonun neden işe yaradığını göstermez. Metinler özgün yazılır, başka öğretmenin metni kopyalanmaz.
        </p>
      </div>
      {waiting ? <Notice>Bağlantı bekleniyor. Fikir kaydedilmedi.</Notice> : null}
      {connection?.status === 'configured' ? (
        <p className="text-sm text-slate-700">Anahtar tanımlı. Bir videoda İçerik üret seçilince kayıt denenecek.</p>
      ) : null}
      {schemaState === 'not_ready' ? <Notice>Şema bağlı değil. Fikir kaydedilmez.</Notice> : null}
      {pending ? <p className="text-sm text-slate-500">İçerik üretiliyor…</p> : null}
      {error ? <Notice>{error}</Notice> : null}
      {result ? <AnalysisView analysis={result} /> : null}
      {saved == null ? <p className="text-sm text-slate-500">Kayıtlı çözümleme okunamadı.</p> : null}
      {saved && saved.length ? (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-black">Kayıtlı çözümlemeler</h3>
          {saved.map((item) => (
            <AnalysisView key={item.id || item.createdAt} analysis={item} />
          ))}
        </div>
      ) : null}
      {saved && !saved.length && schemaState === 'ok' ? <p className="text-sm text-slate-500">Kayıtlı çözümleme yok.</p> : null}
    </section>
  );
}
