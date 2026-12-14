/**
 * Hediye gönderilecek öğrenciyi seçme alanı (ad ile arama).
 * Liste sunucudan gelir (staff.roster) ve gönderenin kurumuyla sınırlıdır.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { csStaffRoster, type StaffRosterStudent } from '../../lib/commerceStoreApi';

type Props = {
  value: StaffRosterStudent | null;
  onChange: (s: StaffRosterStudent | null) => void;
};

export default function GiftStudentPicker({ value, onChange }: Props) {
  const [students, setStudents] = useState<StaffRosterStudent[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState(value?.name || '');

  useEffect(() => {
    setLoading(true);
    csStaffRoster()
      .then((r) => setStudents(r.students || []))
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setLoading(false));
  }, []);

  const matches = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    if (!q) return [];
    return students
      .filter((s) => String(s.name || '').toLocaleLowerCase('tr-TR').includes(q))
      .slice(0, 8);
  }, [students, query]);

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
            setQuery(e.target.value);
            if (value) onChange(null);
          }}
          placeholder={loading ? 'Öğrenciler yükleniyor…' : 'Öğrenci adı yazın'}
          className="w-full rounded-lg border border-rose-200 bg-white py-2 pl-9 pr-8 text-sm"
        />
        {query ? (
          <button
            type="button"
            aria-label="Temizle"
            onClick={() => {
              setQuery('');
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
                setQuery(s.name || '');
                onChange(s);
              }}
              className="flex w-full items-center justify-between border-b border-slate-100 px-3 py-2 text-left text-sm last:border-0 hover:bg-rose-50"
            >
              <span>{s.name}</span>
              {s.class_level ? <span className="text-xs text-slate-400">{s.class_level}</span> : null}
            </button>
          ))}
        </div>
      )}
      {!value && !loading && query.trim() && matches.length === 0 ? (
        <p className="mt-1 text-[11px] text-slate-500">Bu adla öğrenci bulunamadı.</p>
      ) : null}
    </label>
  );
}
