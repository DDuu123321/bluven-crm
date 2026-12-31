'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  Bell, Building2, Calculator, ChartColumn, Circle, CircleDollarSign, ClipboardList, Contact, FileClock, FileText, HardHat, Headset, LayoutDashboard, ListChecks, ListTodo, Mail, Package, Plug, ReceiptText, ScrollText, Settings2, Signpost,
  SlidersHorizontal, SolarPanel, Sparkles, Sun, Truck, Upload, UserCog, UserPlus, Users, Wallet, Warehouse, Wrench, CircleX, type LucideIcon,
} from 'lucide-react';
import { t } from '#i18n';
import { cx } from './ui';

/** An icon for each place in the menu. The server sends plain data, so the pictures are picked here. */
const ICONS: Record<string, LucideIcon> = {
  '/work': LayoutDashboard,
  '/dashboard': ChartColumn,
  '/orders': ClipboardList,
  '/orders/unassigned': UserPlus,
  '/tasks': ListTodo,
  '/leads/import': Upload,
  '/team': Users,
  '/retention': FileClock,
  '/finance': Wallet,
  '/ops': Wrench,
  '/ops/purchasing': Package,
  '/ops/purchasing/stock': Warehouse,
  '/ops/purchasing/equipment': SolarPanel,
  '/ops/purchasing/suppliers': Truck,
  '/ops/installers': HardHat,
  '/customers': Contact,
  '/support': Headset,
  '/costs': CircleDollarSign,
  '/invoices': ReceiptText,
  '/pricing': Calculator,
  '/notifications': Bell,
  '/settings/lead-sources': Signpost,
  '/settings/checklist': ListChecks,
  '/settings/lost-reasons': CircleX,
  '/settings/email-templates': FileText,
  '/settings/users': UserCog,
  '/settings/intake-channels': Plug,
  '/settings/rules': SlidersHorizontal,
  '/settings/operations': Settings2,
  '/settings/company': Building2,
  '/settings/pylon': Sun,
  '/settings/email': Mail,
  '/settings/assistant': Sparkles,
  '/audit': ScrollText,
};

export interface NavItem {
  href: string;
  label: string;
  /** Key into the counts object for the badge, if any. */
  countKey?: string;
  /** Badge colour: red for things that are overdue or waiting on this person. */
  urgent?: boolean;
}

export interface NavSection {
  title?: string;
  items: NavItem[];
}

export type Counts = Record<string, number>;

function isActive(pathname: string, href: string, all: string[]): boolean {
  if (pathname === href) return true;
  if (!pathname.startsWith(href + '/')) return false;
  // "/orders/unassigned" belongs to its own item, not to "/orders".
  return !all.some((other) => other !== href && other.startsWith(href + '/') && (pathname === other || pathname.startsWith(other + '/')));
}

// One shared poller for every nav instance on the page (the sidebar and the small-screen strip).
const listeners = new Set<(counts: Counts) => void>();
let inflight: Promise<void> | null = null;
let lastLoadedAt = 0;

/**
 * Asks for the numbers in the menu again, unless they have just been asked for. `now` is for
 * after something has changed them: an answer that is on its way may still carry the old numbers.
 */
export function refreshCounts(now = false): Promise<void> {
  if (inflight) return now ? inflight.then(() => refreshCounts(true)) : inflight;
  if (!now && Date.now() - lastLoadedAt < 3_000) return Promise.resolve();
  inflight = fetch('/api/me/counts', { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) return;
      const counts = (await res.json()) as Counts;
      lastLoadedAt = Date.now();
      for (const listener of listeners) listener(counts);
    })
    .catch(() => undefined) // offline: keep what we have
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** The sidebar. Highlights the current section and keeps the counters fresh. */
export function AppNav({ sections, initialCounts }: { sections: NavSection[]; initialCounts: Counts }) {
  const pathname = usePathname();
  // Counts polled since the last server render. A new server render brings fresh numbers and wins.
  const [polled, setPolled] = useState<{ base: Counts; counts: Counts } | null>(null);
  const counts = polled && polled.base === initialCounts ? polled.counts : initialCounts;

  useEffect(() => {
    const listener = (next: Counts) => setPolled({ base: initialCounts, counts: next });
    listeners.add(listener);
    const timer = setInterval(() => void refreshCounts(), 60_000);
    return () => {
      listeners.delete(listener);
      clearInterval(timer);
    };
  }, [initialCounts]);

  // Refresh on every navigation as well.
  useEffect(() => {
    void refreshCounts();
  }, [pathname]);

  const hrefs = sections.flatMap((s) => s.items.map((i) => i.href));
  return (
    <nav aria-label={t('Main')} className="flex flex-col gap-5">
      {sections.map((section, i) => (
        <div key={i}>
          {section.title && <p className="mb-1.5 px-2.5 text-[11px] font-medium tracking-wider text-slate-400 uppercase">{section.title}</p>}
          {/* On a small screen the menu stands above the page: two columns keep it short. */}
          <ul className="grid grid-cols-2 gap-px sm:grid-cols-3 md:grid-cols-1">
            {section.items.map((item) => {
              const active = isActive(pathname, item.href, hrefs);
              const count = item.countKey ? (counts[item.countKey] ?? 0) : 0;
              const Icon = ICONS[item.href] ?? Circle;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors',
                      active ? 'bg-surface font-medium text-slate-900 shadow-xs ring-1 ring-slate-200/80' : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900',
                    )}
                  >
                    <Icon aria-hidden strokeWidth={1.75} className={cx('size-4 shrink-0', active ? 'text-brand-600' : 'text-slate-400 group-hover:text-slate-600')} />
                    <span className="min-w-0 flex-1 md:truncate">{item.label}</span>
                    {count > 0 && (
                      <span
                        className={cx(
                          'rounded-md px-1.5 text-[11px] leading-[18px] font-medium tabular-nums',
                          item.urgent ? 'bg-red-50 text-red-700 ring-1 ring-red-600/20 ring-inset' : 'bg-slate-200/70 text-slate-600',
                        )}
                      >
                        {count > 99 ? '99+' : count}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
