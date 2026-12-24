import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../../lib/utils';

type Props = {
  label: string;
  icon: LucideIcon;
  active: boolean;
  collapsed: boolean;
  indent?: boolean;
  onNavigate: () => void;
};

export function SidebarNavLink({
  label,
  icon: Icon,
  active,
  collapsed,
  indent,
  onNavigate
}: Props) {
  return (
    <button
      type="button"
      onClick={onNavigate}
      title={collapsed ? label : undefined}
      className={cn(
        'group relative flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] font-medium leading-snug transition-all duration-200 ease-out touch-manipulation',
        indent && 'ml-2 border-l border-white/15 pl-4',
        active
          ? 'bg-white/[0.14] text-white before:absolute before:inset-y-2.5 before:left-0 before:w-1 before:rounded-r-full before:bg-vipred-500'
          : 'text-brand-100 hover:bg-white/[0.08] hover:text-white'
      )}
    >
      <Icon
        className={cn(
          'h-[18px] w-[18px] shrink-0 transition-transform duration-200 ease-out',
          active ? 'text-white' : 'text-brand-200 group-hover:text-white'
        )}
        strokeWidth={1.75}
      />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{label}</span>}
    </button>
  );
}
