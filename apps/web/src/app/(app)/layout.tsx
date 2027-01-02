import Form from 'next/form';
import { cookies } from 'next/headers';
import Image from 'next/image';
import Link from 'next/link';
import { Plus, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { ROLE_LABEL, can, hasWorkbench, isManager, mayClearData, seesOperations } from '@bluven/core';
import { pageLanguage, t } from '#i18n';
import { AppNav, type NavSection } from '@/components/app-nav';
import { SaidOnPage } from '@/components/client';
import { LanguageCheck } from '@/components/language-switch';
import { NewsBell } from '@/components/news';
import { UserMenu } from '@/components/user-menu';
import { navCounts } from '@/lib/counts';
import { NAV_FOLDED_COOKIE, foldedFrom } from '@/lib/nav-folded';
import { newsFor } from '@/lib/news';
import { requireSession } from '@/lib/session';
import { THEME_COOKIE, parseThemePref } from '@/lib/theme';

/** The logo mark and the product name, as one link home. */
function Brand({ className }: { className?: string }) {
  return (
    <Link href="/" className={`flex items-center gap-2 ${className ?? ''}`}>
      <Image src="/brand/bluven-mark.png" alt="" width={28} height={28} priority unoptimized className="size-7" />
      <span className="text-[15px] font-semibold tracking-[-0.01em] text-slate-900">
        Bluven <span className="font-medium text-slate-400">CRM</span>
      </span>
    </Link>
  );
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { user, ctx } = await requireSession();
  const [counts, news] = await Promise.all([navCounts(ctx, user), newsFor(ctx, pageLanguage())]);
  const jar = await cookies();
  const theme = parseThemePref(jar.get(THEME_COOKIE)?.value);

  // What is new comes first: it is the one entry everybody has, and it must not sit below the fold of a long menu.
  // Then the workbench: what is theirs to do, for everybody who sells, runs the business or arranges the jobs.
  const sections: NavSection[] = [
    {
      items: [
        { href: '/notifications', label: t('Notifications'), countKey: 'notifications', urgent: true },
        ...(hasWorkbench(user) ? [{ href: '/work', label: t('Workbench') }] : []),
      ],
    },
  ];
  if (can(user, 'orders.work')) {
    sections.push({
      key: 'sales',
      title: t('Sales'),
      items: [
        ...(can(user, 'dashboard.view') ? [{ href: '/dashboard', label: t('Reports') }] : []),
        { href: '/orders', label: isManager(user) ? t('All orders') : t('My orders') },
        ...(can(user, 'dashboard.view') ? [] : [{ href: '/dashboard', label: t('My numbers') }]),
        ...(can(user, 'orders.assign') || can(user, 'leads.claim') ? [{ href: '/orders/unassigned', label: t('Unassigned leads'), countKey: 'unassigned', urgent: true }] : []),
        ...(can(user, 'leads.import') ? [{ href: '/leads/import', label: t('Import leads') }] : []),
        ...(can(user, 'orders.assign') ? [{ href: '/team', label: t('Team') }, { href: '/retention', label: t('Documents to review'), countKey: 'retention' }] : []),
      ],
    });
  }
  // Finance keeps the costs and the invoices; the managers read them. Operations reads them on the
  // order. The pricing is for both, and for nobody else, and so is the report on how long jobs
  // take and on what is still owed.
  if (can(user, 'finance.deposits') || isManager(user)) {
    sections.push({
      key: 'finance',
      title: t('Finance'),
      items: [
        ...(can(user, 'finance.deposits') ? [{ href: '/finance', label: t('Payments'), countKey: 'finance', urgent: true }] : []),
        { href: '/costs', label: t('Costs'), countKey: 'costs' },
        { href: '/invoices', label: t('Invoices'), countKey: 'invoices' },
        { href: '/pricing', label: t('Pricing') },
        { href: '/reports/delivery', label: t('Delivery and collections') },
        ...(can(user, 'finance.numbers') ? [{ href: '/finance/numbers', label: t('Order numbers') }] : []),
      ],
    });
  }
  // The schedule of installations is read by the managers too; the rest is the work of operations.
  if (can(user, 'ops.handoffs')) {
    sections.push({
      key: 'ops',
      title: t('Operations'),
      items: [
        { href: '/ops', label: t('Orders and jobs'), countKey: 'handoffs', urgent: true },
        { href: '/ops/schedule', label: t('Schedule') },
        { href: '/ops/installers', label: t('Electricians') },
      ],
    });
    sections.push({
      key: 'stock',
      title: t('Stock and purchasing'),
      items: [
        { href: '/ops/purchasing/stock', label: t('Stock') },
        { href: '/ops/purchasing', label: t('Purchasing'), countKey: 'purchasing' },
        { href: '/ops/purchasing/equipment', label: t('Equipment') },
        { href: '/ops/purchasing/suppliers', label: t('Suppliers') },
      ],
    });
  } else if (isManager(user)) {
    sections.push({ key: 'ops', title: t('Operations'), items: [{ href: '/ops/schedule', label: t('Schedule') }] });
  }
  // Everybody who deals with customers finds them again here, and what they got in touch about.
  if (can(user, 'customers.view')) {
    sections.push({
      key: 'care',
      title: t('Customer care'),
      items: [
        { href: '/customers', label: t('Customers') },
        { href: '/support', label: t('After-sales'), countKey: 'support', urgent: true },
        // After-sales books visits on the calendar operations keeps. Operations and the managers have it in their own group.
        ...(can(user, 'support.work') && !can(user, 'ops.handoffs') && !isManager(user) ? [{ href: '/ops/schedule', label: t('Schedule') }] : []),
        ...(seesOperations(user) ? [{ href: '/installed', label: t('Installed equipment') }] : []),
      ],
    });
  }
  const admin = [
    ...(can(user, 'config.manage')
      ? [
          { href: '/settings/lead-sources', label: t('Lead sources') },
          { href: '/settings/checklist', label: t('Handoff checklist') },
          { href: '/settings/lost-reasons', label: t('Lost reasons') },
          { href: '/settings/email-templates', label: t('Email templates') },
        ]
      : []),
    ...(can(user, 'admin.users') ? [{ href: '/settings/users', label: t('Users') }] : []),
    ...(can(user, 'admin.leadSources') ? [{ href: '/settings/intake-channels', label: t('Intake channels') }] : []),
    ...(can(user, 'admin.settings') ? [{ href: '/settings/rules', label: t('Rules') }, { href: '/settings/operations', label: t('Operations and customer e-mails') }, { href: '/settings/company', label: t('Company details') }, { href: '/settings/xero', label: 'Xero' }] : []),
    ...(can(user, 'admin.pylon') ? [{ href: '/settings/pylon', label: t('Pylon') }] : []),
    ...(isManager(user) ? [{ href: '/settings/email', label: t('Email') }, { href: '/settings/assistant', label: t('AI assistant') }] : []),
    ...(can(user, 'audit.view') ? [{ href: '/audit', label: t('Audit log') }] : []),
    ...(mayClearData(user) ? [{ href: '/settings/clear-data', label: t('Clear the data') }] : []),
  ];
  if (admin.length > 0) sections.push({ key: 'admin', title: t('Administration'), items: admin });
  // The groups this person folded away, so that the page comes with them folded.
  const folded = foldedFrom(jar.get(NAV_FOLDED_COOKIE)?.value, sections.flatMap((s) => (s.key ? [s.key] : [])));

  return (
    <div className="flex min-h-screen">
      <LanguageCheck language={pageLanguage()} />
      {/* The column runs the full height of the page; its content stays in view while the page scrolls. */}
      <aside className="hidden w-56 shrink-0 border-r border-slate-200/70 bg-sidebar md:block">
        <div className="sticky top-0 flex h-screen flex-col overflow-y-auto px-3 py-4">
          <Brand className="mb-5 px-1.5" />
          {can(user, 'orders.create') && (
            <Link
              href="/orders/new"
              className="mb-5 flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-brand-600 text-[13px] font-medium text-white shadow-button transition-colors hover:bg-brand-hover"
            >
              <Plus aria-hidden className="size-4" strokeWidth={2} />
              {t('New lead')}
            </Link>
          )}
          <AppNav sections={sections} initialCounts={counts} initialFolded={folded} />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-14 items-center justify-between gap-4 border-b border-slate-200/70 bg-canvas/80 px-4 backdrop-blur-md md:px-6 2xl:px-8">
          <Brand className="md:hidden" />
          {can(user, 'customers.view') ? (
            <Form action={can(user, 'orders.work') ? '/orders' : '/customers'} className="relative hidden max-w-md flex-1 md:block">
              <input type="hidden" name="view" value="all" />
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" strokeWidth={1.75} />
              <input
                type="search"
                name="q"
                aria-label={can(user, 'orders.work') ? t('Search orders') : t('Search customers')}
                placeholder={t('Search name, phone, email, address or order number')}
                className="h-9 w-full rounded-lg border border-slate-200 bg-surface pr-3 pl-9 text-sm shadow-xs transition-[border-color,box-shadow] placeholder:text-slate-400 focus:border-brand-500 focus:ring-3 focus:ring-brand-500/15 focus:outline-none"
              />
            </Form>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-1.5">
            <NewsBell initial={news} userId={user.id} />
            <UserMenu name={user.name} roles={user.roles.map((r) => t(ROLE_LABEL[r])).join(', ')} mailbox={can(user, 'mail.connect')} theme={theme} />
          </div>
        </header>
        {/* Small screens get the navigation as a strip under the header. */}
        <div className="border-b border-slate-200/70 bg-sidebar px-2 py-2 md:hidden">
          <AppNav sections={[{ items: sections.flatMap((s) => s.items) }]} initialCounts={counts} />
        </div>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-7 md:px-6 2xl:px-8">{children}</main>
        <SaidOnPage />
      </div>
    </div>
  );
}
