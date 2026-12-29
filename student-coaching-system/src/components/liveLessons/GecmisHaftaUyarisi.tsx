import React from 'react';
import { CalendarDays } from 'lucide-react';

/** Öğrenci geçmiş bir haftaya bakarken bugünün dersini kaçırmasın: tek dokunuşla bu haftaya döndürür. */
export function GecmisHaftaUyarisi({ onBuHafta }: { onBuHafta: () => void }) {
  return (
    <div
      role="status"
      className="flex flex-col gap-3 border-b border-amber-300 bg-amber-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="flex items-start gap-2 text-sm font-semibold text-amber-950">
        <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden />
        Geçmiş haftadasınız. Bugünkü dersler bu sayfada görünmez.
      </p>
      <button
        type="button"
        onClick={onBuHafta}
        className="min-h-[44px] shrink-0 rounded-lg bg-[#173b70] px-4 py-2 text-sm font-semibold text-white hover:bg-[#102b54]"
      >
        Bugünkü derse dön
      </button>
    </div>
  );
}
