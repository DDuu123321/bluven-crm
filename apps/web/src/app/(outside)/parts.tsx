// How the two outside pages look: made for a telephone first, with large buttons and one thing below
// the other. What needs an answer stands out from what is only to be read.
import Image from 'next/image';
import { Download, FileText, Mail, Phone } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatBytes, formatDateOnly, type PageCompany, type PageDevice, type PageFile, type Warranty } from '@bluven/core';
import { FieldError, FormMessage, SubmitButton } from '@/components/client';
import { Input, Label, Textarea, cx } from '@/components/ui';

const BIG = 'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-center text-[15px] font-medium select-none transition-colors disabled:cursor-not-allowed disabled:opacity-50';
/** The answer most people give, and every other button. */
export const YES = cx(BIG, 'bg-brand-600 text-white shadow-button hover:bg-brand-hover');
export const OTHER = cx(BIG, 'border border-slate-300 bg-surface text-slate-800 shadow-xs hover:border-slate-400 hover:bg-slate-50');
/** A way back, or one that is seldom needed: words to press, without a box. */
export const QUIET = 'min-h-11 text-left text-[15px] font-medium text-brand-700 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50';
/** A field of a form on a telephone: large enough to hit, and with letters at which a telephone does not zoom in. */
const FIELD = 'h-11 text-[16px]!';

/** "Friday, 5 February 2027": people plan by the day of the week. */
export const longDay = (day: Date): string => new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(day);
const DAY_MS = 86_400_000;
/** A day as a date field has it, so many days from another. */
export const fieldDay = (day: Date, plus = 0): string => new Date(day.getTime() + plus * DAY_MS).toISOString().slice(0, 10);

const telephone = (number: string): string => `tel:${number.replace(/[^\d+]/g, '')}`;

/** A telephone number to press. */
export function Call({ number, name }: { number: string; name?: string }) {
  return (
    <a href={telephone(number)} className="inline-flex items-center gap-1.5 font-medium text-brand-700 hover:underline">
      <Phone aria-hidden className="size-4" />
      {name ? `${name}: ${number}` : number}
    </a>
  );
}

export function Page({ company, looking, children }: { company: PageCompany; /** What somebody of the company is told who looks at the page. */ looking?: string | null; children: ReactNode }) {
  return (
    <>
      {looking && (
        <p role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-center text-sm text-amber-900">
          {looking}
        </p>
      )}
      <header className="border-b border-slate-200/80 bg-surface">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-4 px-4 py-3">
          <span className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-white ring-1 ring-slate-200">
              <Image src="/brand/bluven-mark.png" alt="" width={24} height={24} priority unoptimized />
            </span>
            <span className="truncate font-semibold tracking-[-0.01em] text-slate-900">{company.name}</span>
          </span>
          {company.phone && <Call number={company.phone} />}
        </div>
      </header>
      <main className="mx-auto w-full max-w-2xl space-y-4 px-4 pt-6 pb-10">{children}</main>
      <footer className="mx-auto w-full max-w-2xl px-4 pb-12 text-sm text-slate-500">
        <p>{company.name}</p>
        <p className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
          {company.phone && <Call number={company.phone} />}
          {company.email && (
            <a href={`mailto:${company.email}`} className="inline-flex items-center gap-1.5 font-medium break-all text-brand-700 hover:underline">
              <Mail aria-hidden className="size-4" />
              {company.email}
            </a>
          )}
        </p>
      </footer>
    </>
  );
}

/** One thing of the page. `asks`: it waits for an answer, and stands out. */
export function Part({ id, title, asks, children }: { id?: string; title: string; asks?: boolean; children: ReactNode }) {
  return (
    <section id={id} className={cx('rounded-xl border bg-surface shadow-card', asks ? 'border-brand-500/50 ring-3 ring-brand-500/10' : 'border-slate-200/80')}>
      <h2 className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-900 sm:px-5">{title}</h2>
      <div className="space-y-4 px-4 py-4 sm:px-5">{children}</div>
    </section>
  );
}

/** Two buttons beside each other, or below each other on a telephone. */
export const Buttons = ({ children }: { children: ReactNode }) => <div className="grid gap-2.5 sm:grid-cols-2">{children}</div>;

/** The fields with which somebody asks for another day. */
export function OtherDay({ id, first, asked, why }: { id: string; /** The first day they can choose. */ first: string; asked: { day: Date | null; note: string } | null; why: string }) {
  return (
    <>
      <div>
        <Label htmlFor={`day-${id}`}>Which day would suit you?</Label>
        <Input type="date" id={`day-${id}`} name="day" min={first} defaultValue={asked?.day ? fieldDay(asked.day) : ''} className={FIELD} />
        <FieldError name="day" />
      </div>
      <Words id={`note-${id}`} name="note" label={why} value={asked?.note} />
      <Send>Send</Send>
    </>
  );
}

export function Words({ id, name, label, value, rows = 3, hint }: { id: string; name: string; label: string; value?: string; rows?: number; hint?: string }) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} name={name} rows={rows} defaultValue={value} className="text-[16px]!" />
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      <FieldError name={name} />
    </div>
  );
}

export function Line({ id, name, label, type = 'text', value, max, autoComplete, hint }: { id: string; name: string; label: string; type?: string; value?: string; max?: string; autoComplete?: string; hint?: string }) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={name} type={type} defaultValue={value} max={max} autoComplete={autoComplete} className={FIELD} />
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      <FieldError name={name} />
    </div>
  );
}

/** The foot of a form: what went wrong, and the button that sends it. */
export function Send({ children }: { children: ReactNode }) {
  return (
    <>
      <FormMessage />
      <SubmitButton pendingLabel="Sending…" className="h-11! w-full text-[15px]!">
        {children}
      </SubmitButton>
    </>
  );
}

/** What somebody reads in a few words about one thing. `long`: a value that needs the whole width stands below its label. */
export function Facts({ rows }: { rows: [label: string, value: ReactNode, long?: 'long'][] }) {
  return (
    <dl className="divide-y divide-slate-100">
      {rows.map(([label, value, long]) => (
        <div key={label} className={cx('py-2 first:pt-0 last:pb-0', !long && 'flex items-baseline justify-between gap-4')}>
          <dt className="shrink-0 text-slate-500">{label}</dt>
          <dd className={cx('min-w-0 break-words text-slate-900', !long && 'text-right')}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The papers and photos of a page: pictures as pictures, everything else line by line. */
export function Files({ files, base }: { files: readonly PageFile[]; /** The address of the page. */ base: string }) {
  const pictures = files.filter((f) => f.image);
  return (
    <>
      <FileLines files={files.filter((f) => !f.image).map((f) => ({ id: f.id, label: f.label, name: f.fileName, size: f.sizeBytes, href: `${base}/files/${f.id}` }))} />
      {pictures.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {pictures.map((f) => (
            <li key={f.id}>
              <a href={`${base}/files/${f.id}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-slate-200 hover:border-brand-500">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`${base}/files/${f.id}?thumb=1`} alt={f.fileName} loading="lazy" className="aspect-[4/3] w-full bg-slate-100 object-cover" />
                <span className="block truncate px-2 py-1.5 text-xs text-slate-600">{f.label}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function FileLines({ files }: { files: readonly { id: string; label: string; name: string; size?: number; href: string }[] }) {
  if (files.length === 0) return null;
  return (
    <ul className="divide-y divide-slate-100">
      {files.map((f) => (
        <li key={f.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
          <FileText aria-hidden className="size-5 shrink-0 text-slate-400" />
          <a href={f.href} target="_blank" rel="noreferrer" className="min-w-0 flex-1">
            <span className="block font-medium text-brand-700 hover:underline">{f.label}</span>
            <span className="block truncate text-xs text-slate-500">{f.size === undefined ? f.name : `${f.name}, ${formatBytes(f.size)}`}</span>
          </a>
          <a href={`${f.href}?download=1`} aria-label={`Save: ${f.label}, ${f.name}`} className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800">
            <Download aria-hidden className="size-4.5" />
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The makers' papers, each with the model it is for where that is not plain from the place it stands in. */
export const Papers = ({ papers, base }: { papers: readonly { id: string; label: string; fileName: string; name?: string }[]; base: string }) => (
  <FileLines files={papers.map((p) => ({ id: p.id, label: p.name ? `${p.label}: ${p.name}` : p.label, name: p.fileName, href: `${base}/papers/${p.id}` }))} />
);

const warrantyWords = (w: Warranty): string => `${w.inside ? 'until' : 'ended on'} ${formatDateOnly(w.until)}`;

/** What stands at the address: each piece with its serial numbers, its warranties and the maker's papers. `brief`: without the warranties. */
export function Device({ d, base, brief }: { d: PageDevice; base: string; brief?: boolean }) {
  const { product, output, work } = brief ? { product: null, output: null, work: null } : d.warranties;
  return (
    <div className="space-y-2.5">
      <p className="font-medium break-words text-slate-900">{d.quantity > 1 ? `${d.quantity} × ${d.name}` : d.name}</p>
      <Facts
        rows={[
          ['In use since', formatDateOnly(d.installedOn)],
          ...(product ? [['Maker’s warranty', warrantyWords(product)] as [string, string]] : []),
          ...(output ? [['Maker’s warranty on its output', warrantyWords(output)] as [string, string]] : []),
          ...(work ? [['Our warranty on the work', warrantyWords(work)] as [string, string]] : []),
          ...(d.serials.length === 1 ? [['Serial number', d.serials[0]!] as [string, string]] : []),
        ]}
      />
      {d.serials.length > 1 && (
        <details className="text-sm">
          <summary className="cursor-pointer py-1 font-medium text-brand-700">{`${d.serials.length} serial numbers`}</summary>
          <p className="mt-1 break-words text-slate-600">{d.serials.join(', ')}</p>
        </details>
      )}
      <Papers papers={d.papers} base={base} />
    </div>
  );
}

/** What somebody sees in place of the page when it cannot be shown now. */
export function Instead({ company, title, children }: { company: PageCompany; title: string; children: ReactNode }) {
  return (
    <Page company={company}>
      <div className="py-10 text-center">
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        <p className="mx-auto mt-2 max-w-md text-slate-600">{children}</p>
      </div>
    </Page>
  );
}
