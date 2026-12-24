import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import * as Collapsible from '@radix-ui/react-collapsible';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../../lib/utils';
import type { FlatNavItem, NavGroupKind } from './navModel';
import { pathnameAndSearchMatchNavItem, pathnameMatchesGroup } from './navModel';

type Props = {
  /** lessons | academic | org | settings | studentPanel | team | whatsapp | crm */
  id: NavGroupKind;
  label: string;
  icon: LucideIcon;
  items: FlatNavItem[];
  pathname: string;
  collapsed: boolean;
  onNavigate: (path: string) => void;
  /** Alt öğe path’leri birbirinin öneki olduğunda (ör. /student-dashboard vs /student-dashboard/gunluk) tam eşleşme kullan */
  itemMatchExact?: boolean;
};

export function SidebarNavGroup({
  id,
  label,
  icon: Icon,
  items,
  pathname,
  collapsed,
  onNavigate,
  itemMatchExact = false
}: Props) {
  const location = useLocation();
  const search = location.search;
  const routeIn = pathnameMatchesGroup(pathname, id, items, search);
  /** null = otomatik (aktif rota varsa açık); kullanıcı ok ile açıp kapatabilir */
  const [userOpen, setUserOpen] = useState<boolean | null>(null);

  useEffect(() => {
    setUserOpen(null);
  }, [pathname]);

  const mergedOpen = userOpen !== null ? userOpen : routeIn;

  if (items.length === 0) return null;

  if (collapsed) {
    return (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            title={label}
            className={cn(
              'flex w-full min-h-[44px] items-center justify-center rounded-xl p-2.5 transition-all duration-200 ease-out touch-manipulation',
              routeIn
                ? 'bg-white/[0.14] text-white'
                : 'text-brand-200 hover:bg-white/[0.08] hover:text-white'
            )}
          >
            <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            side="right"
            align="start"
            sideOffset={10}
            className="z-[200] min-w-[13.5rem] overflow-hidden rounded-xl border border-white/10 bg-brand-900 p-1.5 shadow-xl"
          >
            <div className="px-2 py-1.5 text-xs font-semibold text-brand-200">
              {label}
            </div>
            {items.map((it) => {
              const active = pathnameAndSearchMatchNavItem(pathname, search, it.path, itemMatchExact);
              const SubIcon = it.icon;
              return (
                <DropdownMenu.Item
                  key={it.path}
                  onSelect={() => onNavigate(it.path)}
                  className={cn(
                    'flex cursor-pointer select-none items-center gap-2 rounded-lg px-2 py-2 text-[13px] outline-none transition-colors',
                    active ? 'bg-white/[0.14] text-white' : 'text-brand-100 hover:bg-white/10'
                  )}
                >
                  <SubIcon className="h-4 w-4 shrink-0 opacity-80" strokeWidth={1.75} />
                  <span className="truncate">{it.label}</span>
                </DropdownMenu.Item>
              );
            })}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    );
  }

  return (
    <Collapsible.Root
      open={mergedOpen}
      onOpenChange={setUserOpen}
      className="w-full"
    >
      <Collapsible.Trigger asChild>
        <button
          type="button"
          className={cn(
            'flex w-full min-h-[44px] items-center gap-2 rounded-xl px-3 py-2.5 text-left text-[13px] font-semibold transition-all duration-200 ease-out touch-manipulation',
            mergedOpen ? 'text-white' : 'text-brand-100 hover:bg-white/[0.08] hover:text-white'
          )}
        >
          <Icon className="h-[18px] w-[18px] shrink-0 text-brand-200" strokeWidth={1.75} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <ChevronDown
            className={cn(
              'h-4 w-4 shrink-0 text-brand-200 transition-transform duration-300 ease-out',
              mergedOpen && 'rotate-180'
            )}
          />
        </button>
      </Collapsible.Trigger>
      <Collapsible.Content className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down">
        <div className="mx-0.5 rounded-xl bg-black/20 py-1">
        <ul className="space-y-0.5 px-0.5 pb-1 pt-0.5">
          {items.map((it) => {
            const active = pathnameAndSearchMatchNavItem(pathname, search, it.path, itemMatchExact);
            const SubIcon = it.icon;
            return (
              <li key={it.path}>
                <button
                  type="button"
                  onClick={() => onNavigate(it.path)}
                  className={cn(
                    'group relative flex w-full min-h-[40px] items-center gap-2 rounded-lg py-2 pl-5 pr-3 text-left text-[13px] font-medium transition-all duration-200 ease-out touch-manipulation',
                    active
                      ? 'bg-white/[0.14] text-white before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-r-full before:bg-vipred-500'
                      : 'text-brand-100 hover:bg-white/[0.08] hover:text-white'
                  )}
                >
                  <SubIcon className="h-4 w-4 shrink-0 opacity-80" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
