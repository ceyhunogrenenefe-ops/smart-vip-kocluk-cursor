// Panellerin ortak görünümü: karşılama alanı, sayı kutusu, kısayol kutusu.
import React from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '../../lib/utils';
import { PanelArt, type PanelArtKind } from './PanelArt';

export const panelCardClass = 'rounded-2xl border border-slate-200/80 bg-white shadow-panel';

type PanelHeroProps = {
  art: PanelArtKind;
  title: string;
  subtitle?: React.ReactNode;
  /** Adın baş harfi; verilmezse gösterilmez */
  initial?: string;
  actions?: React.ReactNode;
  /** Sağda öne çıkan sayı, ör. genel başarı */
  figure?: { value: string; label: string };
  className?: string;
};

export function PanelHero({ art, title, subtitle, initial, actions, figure, className }: PanelHeroProps) {
  return (
    <section
      className={cn(
        'relative isolate overflow-hidden rounded-2xl bg-gradient-to-br from-brand-700 via-brand-600 to-brand-800 text-white shadow-panel',
        className
      )}
    >
      {/* Logodaki yayın dalgaları */}
      <svg
        aria-hidden
        viewBox="0 0 400 400"
        className="pointer-events-none absolute -right-24 -top-40 -z-10 h-[30rem] w-[30rem] text-white/[0.07]"
        fill="none"
        stroke="currentColor"
        strokeWidth="26"
      >
        <circle cx="200" cy="200" r="70" />
        <circle cx="200" cy="200" r="126" />
        <circle cx="200" cy="200" r="182" />
      </svg>
      <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-vipred-600" />

      <div className="flex items-center justify-between gap-6 py-5 pl-6 pr-5 sm:py-6 sm:pl-8 sm:pr-6">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-3.5">
            {initial ? (
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white text-xl font-bold text-brand-600">
                {initial}
              </span>
            ) : null}
            <div className="min-w-0">
              <h2 className="text-xl font-bold leading-tight tracking-tight [text-wrap:balance] sm:text-2xl">{title}</h2>
              {subtitle ? <div className="mt-1 text-sm leading-relaxed text-brand-100">{subtitle}</div> : null}
            </div>
          </div>
          {actions ? <div className="mt-4 flex flex-wrap gap-2">{actions}</div> : null}
        </div>
        {figure ? (
          <div className="shrink-0 text-right">
            <p className="text-3xl font-bold tabular-nums sm:text-4xl">{figure.value}</p>
            <p className="text-xs text-brand-100 sm:text-sm">{figure.label}</p>
          </div>
        ) : null}
        <PanelArt kind={art} className="hidden h-28 w-auto shrink-0 md:block lg:h-32" />
      </div>
    </section>
  );
}

export function HeroButton({
  primary = false,
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        'inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white',
        primary ? 'bg-vipred-600 text-white hover:bg-vipred-700' : 'bg-white/12 text-white hover:bg-white/20',
        className
      )}
    />
  );
}

type Tone = 'brand' | 'good' | 'bad' | 'warn' | 'neutral';
const toneClass: Record<Tone, string> = {
  brand: 'bg-brand-50 text-brand-600',
  good: 'bg-emerald-50 text-emerald-700',
  bad: 'bg-red-50 text-red-600',
  warn: 'bg-amber-50 text-amber-700',
  neutral: 'bg-slate-100 text-slate-600'
};

type StatTileProps = {
  icon: React.ReactNode;
  label: string;
  /** null: veri henüz gelmedi */
  value: React.ReactNode | null;
  note?: React.ReactNode;
  tone?: Tone;
  onClick?: () => void;
};

export function StatTile({ icon, label, value, note, tone = 'brand', onClick }: StatTileProps) {
  const body = (
    <>
      <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', toneClass[tone])}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-slate-500">{label}</span>
        {value === null ? (
          <span className="mt-1 block h-8 animate-pulse rounded-lg bg-slate-100" aria-label="Yükleniyor" />
        ) : (
          <>
            <span className="block text-2xl font-bold tabular-nums leading-tight text-slate-900">{value}</span>
            {note ? <span className="mt-0.5 block text-xs text-slate-500">{note}</span> : null}
          </>
        )}
      </span>
    </>
  );
  const cls = cn(panelCardClass, 'flex items-start gap-3.5 p-4 text-left');
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cn(cls, 'transition-colors duration-150 hover:border-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500')}
    >
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function ActionTile({
  icon,
  title,
  description,
  onClick
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        panelCardClass,
        'group flex w-full items-center gap-3.5 p-4 text-left transition-colors duration-150 hover:border-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500'
      )}
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 transition-colors duration-150 group-hover:bg-brand-600 group-hover:text-white">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-slate-900">{title}</span>
        {description ? <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">{description}</span> : null}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-brand-600" />
    </button>
  );
}
