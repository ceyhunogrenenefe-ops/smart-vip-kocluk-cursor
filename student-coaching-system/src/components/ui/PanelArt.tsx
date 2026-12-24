// Karşılama alanındaki çizimler — logodaki kep, konuşma balonu, kişi ve yükselen ok motiflerinden.
import React from 'react';

export type PanelArtKind = 'student' | 'teacher' | 'coach' | 'admin';

const W = '#FFFFFF';
const L = '#B7CAF1';
const P = '#DAE4F8';
const N = '#003399';
const R = '#E2121A';

function Person({ x, y, s = 1, fill = W }: { x: number; y: number; s?: number; fill?: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} fill={fill}>
      <circle cx="20" cy="13" r="13" />
      <path d="M0 58V48a18 18 0 0 1 18-18h4a18 18 0 0 1 18 18v10a3 3 0 0 1-3 3H3a3 3 0 0 1-3-3Z" />
    </g>
  );
}

function Cap({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M14 20v13c0 5 34 5 34 0V20L31 27Z" fill="#B50E15" />
      <path d="M31 0 62 13 31 26 0 13Z" fill={R} />
      <path d="M57 15v17" stroke={R} strokeWidth="3" strokeLinecap="round" />
      <circle cx="57" cy="35" r="4" fill={R} />
    </g>
  );
}

function Arrow({ d, head }: { d: string; head: string }) {
  return (
    <g stroke={R} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none">
      <path d={d} />
      <path d={head} />
    </g>
  );
}

function Check({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width="14" height="14" rx="4" fill={N} />
      <path d="m3.5 7.2 2.6 2.6 4.6-5" stroke={W} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </g>
  );
}

const art: Record<PanelArtKind, React.ReactNode> = {
  student: (
    <>
      <rect x="126" y="86" width="20" height="44" rx="4" fill={L} />
      <rect x="152" y="66" width="20" height="64" rx="4" fill={P} />
      <rect x="178" y="42" width="20" height="88" rx="4" fill={W} />
      <Arrow d="M130 66 158 44l14 8 26-28" head="M182 22h17v17" />
      <Person x="44" y="50" s={1.32} />
      <Cap x={39} y={24} s={1.02} />
      <path d="M18 112c14-6 38-6 52 3 14-9 38-9 52-3v26c-14-6-38-6-52 3-14-9-38-9-52-3Z" fill={P} />
      <path d="M70 115v26" stroke={N} strokeWidth="3" strokeLinecap="round" />
      <path d="M29 121c9-3 22-2 31 2M29 129c9-3 22-2 31 2M80 123c9-4 22-5 31-2M80 131c9-4 22-5 31-2" stroke={L} strokeWidth="3" strokeLinecap="round" fill="none" />
    </>
  ),
  teacher: (
    <>
      <rect x="66" y="14" width="142" height="92" rx="10" fill={W} />
      <rect x="66" y="14" width="142" height="18" rx="9" fill={P} />
      <circle cx="78" cy="23" r="3" fill={R} />
      <circle cx="88" cy="23" r="3" fill={L} />
      <path d="M96 78V64c0-9 8-15 26-15s26 6 26 15-8 15-26 15h-8l-12 9Z" fill={N} />
      <path d="M117 57v15l13-7.500Z" fill={R} />
      <path d="M160 52h36M160 64h28M160 76h32" stroke={L} strokeWidth="5" strokeLinecap="round" />
      <path d="M108 106 96 138M166 106l12 32" stroke={L} strokeWidth="6" strokeLinecap="round" />
      <Person x="14" y="58" s={1.34} fill={P} />
      <path d="m62 100 26-16" stroke={R} strokeWidth="5" strokeLinecap="round" />
    </>
  ),
  coach: (
    <>
      <rect x="92" y="16" width="92" height="118" rx="10" fill={W} />
      <rect x="118" y="8" width="40" height="17" rx="6" fill={L} />
      <Check x={106} y={42} />
      <Check x={106} y={66} />
      <Check x={106} y={90} />
      <path d="M130 49h38M130 73h28M130 97h34" stroke={L} strokeWidth="6" strokeLinecap="round" />
      <path d="M106 118h56" stroke={P} strokeWidth="6" strokeLinecap="round" />
      <Person x="26" y="56" s={1.38} fill={P} />
      <Arrow d="M168 128c18-6 26-22 32-44" head="m188 92 13-11 8 15" />
    </>
  ),
  admin: (
    <>
      <rect x="22" y="14" width="180" height="116" rx="11" fill={W} />
      <path d="M22 25a11 11 0 0 1 11-11h19v116H33a11 11 0 0 1-11-11Z" fill={L} />
      <circle cx="37" cy="31" r="6" fill={N} />
      <path d="M31 52h12M31 66h12M31 80h12" stroke={W} strokeWidth="5" strokeLinecap="round" />
      <rect x="64" y="28" width="38" height="24" rx="5" fill={P} />
      <rect x="108" y="28" width="38" height="24" rx="5" fill={P} />
      <rect x="152" y="28" width="38" height="24" rx="5" fill={P} />
      <path d="M70 40h16M114 40h20M158 40h14" stroke={N} strokeWidth="5" strokeLinecap="round" />
      <rect x="66" y="96" width="12" height="22" rx="3" fill={L} />
      <rect x="84" y="84" width="12" height="34" rx="3" fill={L} />
      <rect x="102" y="74" width="12" height="44" rx="3" fill={N} />
      <Arrow d="M66 82l20-12 14-4 20-6" head="m110 58 11 1-4 10" />
      <circle cx="162" cy="92" r="20" stroke={P} strokeWidth="11" fill="none" />
      <path d="M162 72a20 20 0 1 1-17 30.500" stroke={N} strokeWidth="11" fill="none" />
    </>
  )
};

export function PanelArt({ kind, className }: { kind: PanelArtKind; className?: string }) {
  return (
    <svg viewBox="0 0 224 148" className={className} aria-hidden focusable="false">
      {art[kind]}
    </svg>
  );
}
