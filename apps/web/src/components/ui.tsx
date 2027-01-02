// Presentational building blocks. No client-side state in here.
import Link from 'next/link';
import { Inbox } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { t } from '#i18n';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'link' | 'link-danger';
export type ButtonSize = 'sm' | 'md';

export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md'): string {
  // Link-style actions sit inline with text: no box, no fixed height.
  if (variant === 'link' || variant === 'link-danger') {
    return cx(
      'inline font-medium underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50',
      variant === 'link' ? 'text-brand-700' : 'text-red-600',
    );
  }
  return cx(
    'inline-flex items-center justify-center gap-1.5 font-medium whitespace-nowrap select-none',
    'transition-[background-color,border-color,color,box-shadow] duration-150',
    'disabled:cursor-not-allowed disabled:opacity-50',
    size === 'sm' ? 'h-7 rounded-md px-2.5 text-xs' : 'h-9 rounded-lg px-3.5 text-sm',
    variant === 'primary' && 'bg-brand-600 text-white shadow-button hover:bg-brand-hover',
    variant === 'secondary' && 'border border-slate-200 bg-surface text-slate-700 shadow-xs hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900',
    variant === 'danger' && 'border border-red-200 bg-surface text-red-700 shadow-xs hover:border-red-300 hover:bg-red-50',
    variant === 'ghost' && 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
  );
}

export function Button({ variant, size, className, ...props }: ComponentProps<'button'> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button type="button" {...props} className={cx(buttonClass(variant, size), className)} />;
}

export function LinkButton({ variant, size, className, ...props }: ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <Link {...props} className={cx(buttonClass(variant, size), className)} />;
}

// ---------------------------------------------------------------------------
// Form controls
// ---------------------------------------------------------------------------

const control = cx(
  'block w-full rounded-lg border border-slate-300 bg-surface px-3 text-sm text-slate-900 shadow-xs placeholder:text-slate-400',
  'transition-[border-color,box-shadow] duration-150 hover:border-slate-400/70',
  'focus:border-brand-500 focus:ring-3 focus:ring-brand-500/15 focus:outline-none',
  'disabled:bg-slate-50 disabled:text-slate-500 disabled:shadow-none',
  // A field that is kept as it is still goes along with its form, and reads like one that is switched off.
  '[&[readonly]]:bg-slate-50 [&[readonly]]:text-slate-500 [&[readonly]]:shadow-none',
);

/**
 * The classes of a field with the caller's own. A width the caller names takes the place of the
 * full width: of two widths side by side the stylesheet's order decides, not the order they are
 * written in, and the full width would win.
 */
const controlWith = (className: string | undefined, own: string): string => cx(/(^|\s)w-/.test(className ?? '') ? control.replace(' w-full ', ' ') : control, own, className);

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input {...props} className={controlWith(className, 'h-9')} />;
}

export function Textarea({ className, rows = 3, ...props }: ComponentProps<'textarea'>) {
  return <textarea rows={rows} {...props} className={controlWith(className, 'py-2 leading-relaxed')} />;
}

export function Select({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <select {...props} className={controlWith(className, 'h-9 pr-8')}>
      {children}
    </select>
  );
}

export function Checkbox({ label, className, ...props }: ComponentProps<'input'> & { label: ReactNode }) {
  return (
    <label className={cx('flex items-start gap-2 text-sm text-slate-700', className)}>
      <input type="checkbox" {...props} className="mt-0.5 size-4 rounded border-slate-300 accent-brand-600" />
      <span>{label}</span>
    </label>
  );
}

export function Label({ children, htmlFor, optional }: { children: ReactNode; htmlFor?: string; optional?: boolean }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium text-slate-600">
      {children}
      {optional && <span className="ml-1 font-normal text-slate-400">{t('optional')}</span>}
    </label>
  );
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export function PageHeader({ title, description, actions, back }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="mb-6">
      {back && (
        <Link href={back.href} className="mb-2 inline-block text-xs font-medium text-slate-500 transition-colors hover:text-slate-900">
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[22px] leading-tight font-semibold tracking-[-0.015em] text-slate-900">{title}</h1>
          {description && <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-slate-500">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

/** Something that belongs to a record and is kept elsewhere: what it is, how many there are, and how they stand. */
export interface RelatedLink {
  key: string;
  icon: ReactNode;
  label: string;
  href: string;
  count?: number;
  /** How they stand, in a word or two. */
  note?: string;
}

/**
 * The top of a record's page, the same for every kind of record: what it is called, its number
 * and where it stands; under that a few facts that say which one it is, and the ways to what
 * belongs to it elsewhere; and to the right the one step that moves it on, with the rarer steps
 * behind a menu.
 */
export function RecordHeader({
  back,
  title,
  code,
  status,
  facts,
  related,
  actions,
}: {
  back?: { href: string; label: string };
  title: ReactNode;
  /** The record's number. */
  code?: string;
  /** Where it stands, as a chip. */
  status?: ReactNode;
  /**
   * What says which record this is: where, who, what. Each with a small picture and, for whoever
   * cannot see it, its name, unless the text names itself ("Salesperson: …").
   */
  facts?: { icon: ReactNode; label: string; text: ReactNode; named?: boolean }[];
  /** What belongs to the record and has a page of its own. Only what there is: without any, the row is not there. */
  related?: RelatedLink[];
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5">
      {back && (
        <Link href={back.href} className="mb-2 inline-block text-xs font-medium text-slate-500 transition-colors hover:text-slate-900">
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 md:flex-nowrap">
        <div className="min-w-0 flex-1">
          <h1 className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[26px] leading-tight font-semibold tracking-[-0.02em] text-slate-900">
            {title}
            {code && <span className="text-sm font-normal tracking-normal text-slate-500 tabular-nums">{code}</span>}
            {status}
          </h1>
          {facts && facts.length > 0 && (
            <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-slate-600">
              {facts.map((f) => (
                <li key={f.label} className="flex min-w-0 items-center gap-1.5" title={f.label}>
                  <span aria-hidden className="shrink-0 text-slate-400 [&>svg]:size-4">
                    {f.icon}
                  </span>
                  {!f.named && <span className="sr-only">{f.label}: </span>}
                  <span className="min-w-0">{f.text}</span>
                </li>
              ))}
            </ul>
          )}
          {related && related.length > 0 && (
            <nav aria-label={t('Related')} className="mt-3 flex flex-wrap items-center gap-1.5">
              {related.map((r) => (
                <Link
                  key={r.key}
                  href={r.href}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-surface py-1 pr-2.5 pl-2 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                >
                  <span aria-hidden className="shrink-0 text-slate-400 [&>svg]:size-3.5">
                    {r.icon}
                  </span>
                  {/* The spaces are for whoever has the link read out: the row itself spaces its parts. */}
                  {r.label}
                  {r.count !== undefined && <> <span className="rounded-md bg-slate-100 px-1.5 text-[11px] text-slate-600 tabular-nums">{r.count}</span></>}
                  {r.note && <> <span className="font-normal text-slate-500">{r.note}</span></>}
                </Link>
              ))}
            </nav>
          )}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

export function Card({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={cx('scroll-mt-20 rounded-xl border border-slate-200/80 bg-surface shadow-card', className)}>
      {children}
    </section>
  );
}

export function CardHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className={cx('flex flex-wrap justify-between gap-2 border-b border-slate-100 px-5 py-3.5', description ? 'items-start' : 'items-center')}>
      <div className="min-w-0">
        <h2 className="text-[13px] font-semibold tracking-[-0.005em] text-slate-900">{title}</h2>
        {description && <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('px-5 py-4', className)}>{children}</div>;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center">
      <span aria-hidden className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-slate-100 text-slate-400 ring-1 ring-slate-200/70">
        <Inbox className="size-[18px]" strokeWidth={1.75} />
      </span>
      <p className="text-sm font-medium text-slate-700">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export type Tone = 'slate' | 'blue' | 'green' | 'amber' | 'red' | 'violet';

const toneClass: Record<Tone, string> = {
  slate: 'bg-slate-100 text-slate-700 ring-slate-500/15',
  blue: 'bg-blue-50 text-blue-700 ring-blue-600/20',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  amber: 'bg-amber-50 text-amber-800 ring-amber-600/25',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  violet: 'bg-violet-50 text-violet-700 ring-violet-600/20',
};

export function Badge({ tone = 'slate', children, title, dot }: { tone?: Tone; children: ReactNode; title?: string; dot?: boolean }) {
  return (
    <span title={title} className={cx('inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset', toneClass[tone])}>
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-current opacity-80" />}
      {children}
    </span>
  );
}

export function Alert({ tone = 'blue', title, children }: { tone?: Tone; title?: ReactNode; children?: ReactNode }) {
  return (
    <div role={tone === 'red' ? 'alert' : 'status'} className={cx('rounded-lg px-3.5 py-3 text-sm ring-1 ring-inset', toneClass[tone])}>
      {title && <p className="font-medium">{title}</p>}
      {children && <div className={cx(title ? 'mt-0.5' : '')}>{children}</div>}
    </div>
  );
}

/** Label / value rows. Empty values render as a dash. */
export function Dl({ rows, className }: { rows: [label: ReactNode, value: ReactNode][]; className?: string }) {
  return (
    <dl className={cx('grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-2.5 text-sm', className)}>
      {rows.map(([label, value], i) => (
        <div key={i} className="contents">
          <dt className="text-slate-500">{label}</dt>
          <dd className="min-w-0 break-words text-slate-900">{value === null || value === undefined || value === '' ? <span className="text-slate-300">—</span> : value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The same list for a record with many fields of which few are filled: the filled ones as rows,
 * and the empty ones named in one line under them, so that nothing takes a row to say nothing and
 * nobody has to guess what could still be asked.
 */
export function FilledDl({ rows, className }: { rows: [label: string, value: ReactNode][]; className?: string }) {
  const empty = (value: ReactNode) => value === null || value === undefined || value === '' || value === false;
  const filled = rows.filter(([, value]) => !empty(value));
  const missing = rows.filter(([, value]) => empty(value)).map(([label]) => label);
  return (
    <>
      {filled.length > 0 && <Dl rows={filled} className={className} />}
      {missing.length > 0 && <p className={cx('text-xs leading-relaxed text-slate-400', filled.length > 0 && 'mt-3')}>{t('Not filled in: {list}', { list: missing.join(t(', ')) })}</p>}
    </>
  );
}

export function Stat({ label, value, hint, href, tone, icon }: { label: string; value: ReactNode; hint?: ReactNode; href?: string; tone?: 'warn' | 'bad'; /** A small picture of what it is about, in the corner. */ icon?: ReactNode }) {
  const body = (
    <>
      <p className="flex items-start justify-between gap-3 text-xs font-medium text-slate-500">
        {label}
        {icon && (
          <span aria-hidden className={cx('-my-0.5 shrink-0 [&>svg]:size-[18px]', tone === 'bad' ? 'text-red-500' : tone === 'warn' ? 'text-amber-500' : 'text-slate-400')}>
            {icon}
          </span>
        )}
      </p>
      <p className={cx('mt-2 text-[26px] leading-none font-semibold tracking-tight tabular-nums', tone === 'bad' ? 'text-red-700' : tone === 'warn' ? 'text-amber-700' : 'text-slate-900')}>
        {value}
      </p>
      {hint && <p className="mt-2 text-xs text-slate-500">{hint}</p>}
    </>
  );
  const cls = 'block rounded-xl border border-slate-200/80 bg-surface px-4 py-3.5 shadow-card';
  return href ? (
    <Link href={href} className={cx(cls, 'transition-[border-color,box-shadow] duration-150 hover:border-brand-200 hover:shadow-md')}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function Tabs({
  tabs,
  current,
}: {
  tabs: {
    key: string;
    label: ReactNode;
    href: string;
    count?: number;
    /** How many things in it are new to whoever is looking, and what they are, in words. */
    fresh?: number;
    freshTitle?: string;
  }[];
  current: string;
}) {
  return (
    <nav className="mb-5 flex flex-wrap gap-1 border-b border-slate-200" aria-label={t('Sections')}>
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          scroll={false}
          aria-current={t.key === current ? 'page' : undefined}
          className={cx(
            '-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors',
            t.key === current ? 'border-brand-600 text-slate-900' : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800',
          )}
        >
          {t.label}
          {t.count !== undefined && t.count > 0 && <span className="rounded-md bg-slate-100 px-1.5 text-[11px] font-medium tabular-nums text-slate-600">{t.count}</span>}
          {t.fresh !== undefined && t.fresh > 0 && (
            <span title={t.freshTitle} className="rounded-md bg-brand-600 px-1.5 text-[11px] font-medium tabular-nums text-white">
              {t.fresh}
              {t.freshTitle && <span className="sr-only"> {t.freshTitle}</span>}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

export function Pagination({ page, pageCount, total, hrefFor }: { page: number; pageCount: number; total: number; hrefFor: (page: number) => string }) {
  if (pageCount <= 1) return <p className="px-5 py-3 text-xs text-slate-500">{total === 1 ? t('{total} result', { total }) : t('{total} results', { total })}</p>;
  return (
    <div className="flex items-center justify-between px-5 py-3 text-xs text-slate-500">
      <span>
        {t('{total} results · page {page} of {pageCount}', { total, page, pageCount })}
      </span>
      <span className="flex gap-2">
        {page > 1 && (
          <LinkButton href={hrefFor(page - 1)} size="sm">
            {t('Previous')}
          </LinkButton>
        )}
        {page < pageCount && (
          <LinkButton href={hrefFor(page + 1)} size="sm">
            {t('Next')}
          </LinkButton>
        )}
      </span>
    </div>
  );
}

/** Table shell with consistent header and row styling. */
/**
 * `dense`: less room around the rows, for a list that is read by running an eye down it.
 * `widths`: the share of the width each column gets, such as `14%`. The table then keeps to the
 * width of the page and what is too long for its column is cut short there, where otherwise every
 * column is as wide as its longest text and the table runs off the page.
 */
export function Table({ head, children, className, dense, widths, minWidth = '62rem' }: { head: ReactNode[]; children: ReactNode; className?: string; dense?: boolean; /** The share of each column. */ widths?: string[]; /** How narrow a table with set shares can get before it is scrolled. */ minWidth?: string }) {
  return (
    <div className={cx('overflow-x-auto', className)}>
      <table className={cx('w-full border-collapse text-left text-sm', widths ? 'table-fixed' : 'min-w-max')} style={widths && { minWidth }}>
        {widths && (
          <colgroup>
            {widths.map((width, i) => (
              <col key={i} style={{ width }} />
            ))}
          </colgroup>
        )}
        <thead>
          <tr className="border-b border-slate-200 text-xs text-slate-500">
            {head.map((h, i) => (
              <th key={i} scope="col" className={cx('py-2.5 font-medium whitespace-nowrap first:pl-5 last:pr-5', dense ? 'px-2.5' : 'px-3', widths && 'truncate')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={cx('divide-y divide-slate-100 [&>tr]:transition-colors [&>tr:hover]:bg-slate-50/70', dense && '[&>tr>td]:px-2.5 [&>tr>td]:py-2 [&>tr>td:first-child]:pl-5 [&>tr>td:last-child]:pr-5')}>{children}</tbody>
      </table>
    </div>
  );
}

export function Td({ children, className, ...props }: ComponentProps<'td'>) {
  return (
    <td {...props} className={cx('px-3 py-3 align-top first:pl-5 last:pr-5', className)}>
      {children}
    </td>
  );
}
