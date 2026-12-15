import { FileText } from 'lucide-react';

/**
 * Kaynak süzgeci — gelen kutusu ve pipeline'da aynı görünüm.
 *   comment : yorum yazıp PDF isteyenler (yorum otomasyonu)
 *   ad      : reklamdan gelenler
 *   organic : normal mesaj atanlar
 *   other   : (yalnız pipeline) web formu, telefon, excel, referans
 */
export type CrmOrigin = 'comment' | 'ad' | 'organic' | 'other';

export const CRM_ORIGIN_LABELS: Record<CrmOrigin, string> = {
  comment: 'PDF · Yorum',
  ad: 'Reklam',
  organic: 'Normal mesaj',
  other: 'Form / Diğer'
};

const HINTS: Record<CrmOrigin | '', string> = {
  '': 'Tüm kaynaklar',
  comment: 'Gönderiye yorum yazıp PDF isteyenler (yorum otomasyonu)',
  ad: 'Instagram / Facebook / WhatsApp reklamından gelenler',
  organic: 'Reklam ya da yorum olmadan doğrudan mesaj atanlar',
  other: 'Web formu, telefon, Excel ve referansla gelen kayıtlar'
};

export function parseCrmOrigin(raw: string | null | undefined, allowOther = false): CrmOrigin | '' {
  const v = String(raw || '');
  if (v === 'comment' || v === 'ad' || v === 'organic') return v;
  if (allowOther && v === 'other') return v;
  return '';
}

export function CrmOriginTabs({
  value,
  onChange,
  includeOther = false,
  className = ''
}: {
  value: CrmOrigin | '';
  onChange: (v: CrmOrigin | '') => void;
  includeOther?: boolean;
  className?: string;
}) {
  const opts: Array<{ id: CrmOrigin | ''; label: string }> = [
    { id: '', label: 'Hepsi' },
    { id: 'comment', label: 'PDF · Yorum' },
    { id: 'ad', label: 'Reklam' },
    { id: 'organic', label: includeOther ? 'Normal mesaj' : 'Mesaj' },
    ...(includeOther ? [{ id: 'other' as const, label: 'Form / Diğer' }] : [])
  ];
  return (
    <div
      role="tablist"
      aria-label="Kaynak"
      className={`flex gap-1 rounded-lg bg-slate-200/70 p-1 text-[11px] font-semibold ${className}`}
    >
      {opts.map((o) => (
        <button
          key={o.id || 'all'}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          title={HINTS[o.id]}
          className={`flex-1 whitespace-nowrap rounded-md px-1.5 py-1 transition ${
            value === o.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** PDF / yorum rozeti (reklam rozeti CrmAdChip'te zaten var). */
export function CrmCommentOriginChip({ origin }: { origin?: string | null }) {
  if (origin !== 'comment') return null;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-pink-100 px-2 py-0.5 text-[10px] font-semibold text-pink-800"
      title={HINTS.comment}
    >
      <FileText className="h-3 w-3 shrink-0" />
      PDF · Yorum
    </span>
  );
}
