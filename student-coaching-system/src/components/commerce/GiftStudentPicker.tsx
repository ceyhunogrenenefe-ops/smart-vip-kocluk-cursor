/**
 * Hediye alacak öğrenci: ad ile arama + serbest metin.
 * Listeden seçilirse sipariş öğrenci kaydına bağlanır; seçilmezse yazılan ad
 * «kayıtsız öğrenci» olarak gönderilir (kaydı yok ya da adı farklı yazılmış olabilir).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Info, Search, X } from 'lucide-react';
import { csStaffRoster, type StaffRosterStudent } from '../../lib/commerceStoreApi';

type Props = {
  /** Kutudaki metin (öğrencinin adı). */
  query: string;
  onQueryChange: (text: string) => void;
  /** Listeden seçilen kayıtlı öğrenci; yoksa null. */
  value: StaffRosterStudent | null;
  onChange: (s: StaffRosterStudent | null) => void;
};

/** Türkçe I/İ/ı/i farkını yok sayan karşılaştırma anahtarı. */
function foldTr(v: string): string {
  return String(v || '')
    .replace(/[İIı]/g, 'i')
    .toLocaleLowerCase('tr-TR')
    .replace(/\s+/g, ' ')
    .trim();
}

export default function GiftStudentPicker({ query, onQueryChange, value, onChange }: Props) {
  const [students, setStudents] = useState<StaffRosterStudent[]>([]);
  const [loading, setLoading] = useState(false);
  const [listFailed, setListFailed] = useState(false);

  useEffect(() => {
    setLoading(true);
    csStaffRoster()
      .then((r) => setStudents(r.students || []))
      // Liste gelmezse de ad yazılarak devam edilebilir; engelleme yok.
      .catch(() => setListFailed(true))
      .finally(() => setLoading(false));
  }, []);

  const matches = useMemo(() => {
    const q = foldTr(query);
    if (!q) return [];
    return students.filter((s) => foldTr(s.name || '').includes(q)).slice(0, 8);
  }, [students, query]);

  const typed = query.trim();
  const showFreeTextNote = !value && !loading && typed.length >= 3 && matches.length === 0;

  return (
    <label className="block">
      <span className="text-xs font-semibold text-slate-700">
        Hediye alacak öğrenci <span className="text-red-500">*</span>
      </span>
      <div className="relative mt-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          value={query}
          onChange={(e) => {
            onQueryChange(e.target.value);
            if (value) onChange(null);
          }}
          placeholder={loading ? 'Öğrenciler yükleniyor…' : 'Öğrencinin adı soyadı'}
          className="w-full rounded-lg border border-rose-200 bg-white py-2 pl-9 pr-8 text-sm"
        />
        {query ? (
          <button
            type="button"
            aria-label="Temizle"
            onClick={() => {
              onQueryChange('');
              onChange(null);
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      {!value && matches.length > 0 && (
        <div className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white">
          {matches.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                onQueryChange(s.name || '');
                onChange(s);
              }}
              className="flex w-full items-center justify-between border-b border-slate-100 px-3 py-2 text-left text-sm last:border-0 hover:bg-rose-50"
            >
              <span>{s.name}</span>
              {s.class_level ? <span className="text-xs text-slate-400">{s.class_level}</span> : null}
            </button>
          ))}
          <p className="px-3 py-1.5 text-[11px] text-slate-500">
            Listede yoksa seçmeden devam edebilirsiniz; yazdığınız adla gönderilir.
          </p>
        </div>
      )}
      {value ? (
        <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" /> Kayıtlı öğrenci seçildi
        </p>
      ) : null}
      {showFreeTextNote || (listFailed && typed.length >= 3 && !value) ? (
        <p className="mt-1 flex items-start gap-1 text-[11px] text-slate-600">
          <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-slate-400" />
          <span>
            Kayıtlı öğrenci listesinde bulunamadı. Sorun değil: hediye <b>«{typed}»</b> adıyla, kayıtsız öğrenci
            olarak gönderilir.
          </span>
        </p>
      ) : null}
    </label>
  );
}
