// The lines of a job, drawn the one way for everybody who sees a job: operations, who work on them,
// and the managers, after-sales and the salesperson, who read them.
import type { ReactNode } from 'react';
import { Check, Clock, Minus } from 'lucide-react';
import {
  CA_STATUS_LABEL,
  FORMALITY_KIND_LABEL,
  FORMALITY_STATE_LABEL,
  REBATE_METHOD_LABEL,
  formatCents,
  type FormalityKind,
  type FormalityState,
  type JobTrack,
  type JobTrackKey,
  type OperationsView,
  type OpsItemKey,
  type OpsTodo,
  type OrderProgress,
  type ProgressLineKey,
  type TrackLight,
} from '@bluven/core';
import { retell, t } from '#i18n';
import { fmtDate, formatDateOnly } from '@/lib/fmt';
import { Badge, Card, CardHeader, cx, type Tone } from './ui';
import { VisitList } from './visits';

/** How a light is drawn, and what it is called for whoever cannot see it. */
const LIGHT: Record<TrackLight, { look: string; words: string }> = {
  LATE: { look: 'bg-red-100 text-red-700 ring-red-600/20', words: 'Do this first' },
  NOW: { look: 'bg-amber-100 text-amber-700 ring-amber-600/25', words: 'To do' },
  WAITING: { look: 'bg-blue-50 text-blue-700 ring-blue-600/20', words: 'Waiting' },
  DONE: { look: 'bg-emerald-100 text-emerald-700 ring-emerald-600/20', words: 'Settled' },
  LATER: { look: 'bg-slate-100 text-slate-400 ring-slate-500/15', words: 'Not yet' },
};

export function Light({ light, words = LIGHT[light].words }: { light: TrackLight; /** What the light is called here, where it is not what operations calls it. */ words?: string }) {
  const { look } = LIGHT[light];
  return (
    <span title={t(words)} className={cx('flex size-6 shrink-0 items-center justify-center rounded-full ring-1 ring-inset', look)}>
      {light === 'DONE' ? (
        <Check aria-hidden className="size-3.5" strokeWidth={3} />
      ) : light === 'WAITING' ? (
        <Clock aria-hidden className="size-3.5" strokeWidth={2.25} />
      ) : light === 'LATER' ? (
        <Minus aria-hidden className="size-3.5" strokeWidth={2.25} />
      ) : (
        <span aria-hidden className="size-2 rounded-full bg-current" />
      )}
      <span className="sr-only">{t(words)}</span>
    </span>
  );
}

/**
 * One line of the job: its light, what is on record, what is to do on it or waited for, and on the
 * right the way to do it. The workbench and the notifications lead to a line by its name, which
 * marks it.
 */
export function JobLine({
  id,
  track,
  lightWords,
  label,
  record,
  said,
  plain,
  later,
  children,
  extra,
}: {
  id: string;
  track: Pick<JobTrack, 'light' | 'todo'>;
  lightWords?: string;
  label: string;
  record: ReactNode;
  /** The record as the list of things to do words it, where that is what it adds to its own words: it is not said twice. */
  said?: string;
  /** The things to do whose few words more the line says itself, in its record or under it. */
  plain?: (todo: OpsTodo) => boolean;
  /** For a line with nothing on it: why not. */
  later?: string;
  /** The buttons of the line. */
  children?: ReactNode;
  /** What belongs to the line and needs more room than a row has. */
  extra?: ReactNode;
}) {
  return (
    <li id={id} className="scroll-mt-24 px-5 py-3.5 transition-colors target:bg-brand-50/70">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2 md:flex-nowrap">
        <div className="flex w-full items-center gap-2.5 md:w-44 md:shrink-0">
          <Light light={track.light} words={lightWords} />
          <h3 className="text-sm font-medium text-slate-900">{label}</h3>
        </div>
        <div className="min-w-0 flex-1 md:pt-0.5">
          {record && <div className={cx('text-sm', track.light === 'LATER' ? 'text-slate-500' : 'text-slate-800')}>{record}</div>}
          {track.todo.length > 0 && (
            <ul className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs leading-relaxed">
              {track.todo.map((i) => {
                const detail = i.detail && i.detail !== said && !plain?.(i) ? retell(i.detail) : '';
                return (
                  <li key={i.key} className="text-slate-500">
                    {i.state === 'WAITING' ? (
                      <span data-todo={i.state} className="font-medium text-blue-700">
                        {t('Waiting for {what}', { what: lower(t(i.title)) })}
                      </span>
                    ) : (
                      <span data-todo={i.state} className={cx('font-medium', i.state === 'URGENT' ? 'text-red-700' : 'text-amber-800')}>
                        {t(i.title)}
                      </span>
                    )}
                    {i.state === 'URGENT' && (
                      <span className="ml-1.5">
                        <Badge tone="red">{t('Do this first')}</Badge>
                      </span>
                    )}
                    {detail && ` · ${detail}`}
                  </li>
                );
              })}
            </ul>
          )}
          {track.todo.length === 0 && later && <p className={cx('text-xs text-slate-500', !!record && 'mt-0.5')}>{later}</p>}
        </div>
        {children && <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">{children}</div>}
      </div>
      {/* Under the row and as wide as it, starting where the record starts. */}
      {extra && <div className="mt-2.5 md:ml-48">{extra}</div>}
    </li>
  );
}

/** A name in the middle of a sentence. Chinese has no capitals, so nothing changes there. */
const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

export function JobLineGroup({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-label={title} className="scroll-mt-24">
      <p className="border-y border-slate-100 bg-slate-50/70 px-5 py-1.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{title}</p>
      <ul className="divide-y divide-slate-100">{children}</ul>
    </section>
  );
}

const FORMALITY_TONE: Record<FormalityState, Tone> = { TODO: 'amber', APPLIED: 'blue', DONE: 'green', NOT_NEEDED: 'slate' };

/** What one thing settled outside is called: its own name, or that of its kind. */
export const formalityWords = (f: { kind: FormalityKind; title: string }): string => f.title || t(FORMALITY_KIND_LABEL[f.kind]);

export function FormalityBadge({ state }: { state: FormalityState }) {
  return <Badge tone={FORMALITY_TONE[state]}>{t(FORMALITY_STATE_LABEL[state])}</Badge>;
}

/** What is settled with somebody outside, one to a line with how it stands. */
function FormalityLines({ formalities }: { formalities: readonly { id: string; kind: FormalityKind; title: string; state: FormalityState }[] }) {
  return (
    <ul className="space-y-1">
      {formalities.map((f) => (
        <li key={f.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {formalityWords(f)}
          <FormalityBadge state={f.state} />
        </li>
      ))}
    </ul>
  );
}

/** What a line says, apart from its light. */
export interface LineWords {
  label: string;
  /** What is on record. */
  record: ReactNode;
  /** The record as the list of things to do words it, where that is what it adds to its own words: it is not said twice. */
  said?: string;
  /** The things to do whose few words more the line says itself, in its record or under it. */
  plain?: (todo: OpsTodo) => boolean;
  /** For a line with nothing on it: why not. */
  later?: string;
}

/**
 * What each line of a job says, from everything operations has on record: the same words for
 * operations on their own page and for whoever reads the job there.
 */
export function jobLineWords(view: OperationsView): Record<JobTrackKey, LineWords> {
  const { job, rebate, balance } = view;
  const done = !!view.jobDoneAt;
  const item = (key: OpsItemKey) => view.items.find((i) => i.key === key)!;
  const booked = !!job.installerId || !!job.installDate;
  const further = view.visits.filter((v) => v.kind !== 'INSTALL');
  const toCome = further.filter((v) => v.state === 'BOOKED').length;
  const made = further.filter((v) => v.state === 'DONE').length;
  return {
    goods: { label: t(item('purchase').label), record: retell(item('purchase').detail), said: item('purchase').detail },
    ca: { label: t(item('ca').label), record: retell(item('ca').detail), said: item('ca').detail },
    stc: { label: t('Platform for the certificates'), record: retell(item('stc').detail) },
    delivery: { label: t(item('delivery').label), record: retell(item('delivery').detail), said: item('delivery').detail },
    install: {
      label: t('Installation'),
      plain: (i) => i.key === 'confirmDate' || i.key === 'tellDates',
      record: done ? (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {t('Done {date}', { date: fmtDate(view.jobDoneAt) })}
          {job.installerId && <span className="text-slate-500">{item('installer').detail}</span>}
          {job.commissionedOn && <span className="text-slate-500">{t('Switched on {date}', { date: formatDateOnly(job.commissionedOn) })}</span>}
        </span>
      ) : booked ? (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={job.installDate ? undefined : 'text-slate-500'}>{job.installDate ? formatDateOnly(job.installDate) : t('No day yet')}</span>
          <span aria-hidden className="text-slate-300">
            ·
          </span>
          <span className={job.installerId ? undefined : 'text-slate-500'}>{job.installerId ? item('installer').detail : t('No electrician yet')}</span>
          {job.installDate && <Badge tone={view.installDateConfirmedAt ? 'green' : 'amber'}>{view.installDateConfirmedAt ? t('Confirmed by the customer') : t('Not confirmed yet')}</Badge>}
        </span>
      ) : (
        <span className="text-slate-500">{t('Not booked yet')}</span>
      ),
    },
    visits: {
      label: t('Further visits'),
      record: further.length === 0 ? <span className="text-slate-500">{t('None so far')}</span> : [toCome > 0 ? t('{n} to come', { n: toCome }) : '', made > 0 ? t('{n} done', { n: made }) : ''].filter(Boolean).join(' · ') || t('Called off'),
      // The list of them says it, each at its own visit.
      plain: () => true,
    },
    formalities: { label: t('Other formalities'), record: <FormalityLines formalities={view.formalities} />, plain: (i) => i.state !== 'URGENT' },
    rebate: {
      label: t('Rebate'),
      record: !rebate.applies ? (
        t('No rebate on this job')
      ) : !done ? null : rebate.appliedAt ? (
        <span className="flex flex-wrap items-center gap-2">
          {[t('Applied for on {date}', { date: fmtDate(rebate.appliedAt) }), rebate.amountCents !== null ? formatCents(rebate.amountCents) : null, rebate.method ? t(REBATE_METHOD_LABEL[rebate.method]).toLowerCase() : null].filter(Boolean).join(' · ')}
          {rebate.receivedAt ? <Badge tone="green">{t('Received {date}', { date: fmtDate(rebate.receivedAt) })}</Badge> : <Badge>{t('Not received yet')}</Badge>}
        </span>
      ) : (
        t('Not applied for yet')
      ),
      later: rebate.applies && !done ? t('Applied for once the job is installed.') : undefined,
    },
    certificate: { label: t('Certificate of compliance'), record: done ? (balance.certificateOnFile ? t('On file') : t('Not filed yet')) : null, later: done ? undefined : t('Filed once the job is installed.') },
    balance: {
      label: t('Balance'),
      plain: () => true,
      record: !done ? null : view.completedAt ? (
        <span className="block">
          {balance.amountCents !== null ? (balance.receivedOn ? t('Received: {amount} on {date}', { amount: formatCents(balance.amountCents), date: formatDateOnly(balance.receivedOn) }) : t('Received: {amount}', { amount: formatCents(balance.amountCents) })) : t('Received')}
          {balance.note && <span className="mt-0.5 block text-xs whitespace-pre-wrap text-slate-500">{balance.note}</span>}
        </span>
      ) : (
        <span className="flex flex-wrap items-center gap-2">
          {balance.askedCents === 0
            ? t('Nothing is left to pay')
            : balance.askedCents !== null
              ? t('{amount}, due by {date}', { amount: formatCents(balance.askedCents), date: formatDateOnly(balance.dueOn) })
              : t('Due by {date}', { date: formatDateOnly(balance.dueOn) })}
          {balance.paidSaidAt ? (
            <Badge tone="amber">{balance.paidSaidBy ? t('To check: {name} says it is paid', { name: balance.paidSaidBy }) : t('To check: sales says it is paid')}</Badge>
          ) : balance.askedCents === 0 ? null : balance.withSalesAt ? (
            <Badge tone={balance.overdue ? 'red' : 'blue'}>{t('With the salesperson since {date}', { date: fmtDate(balance.withSalesAt) })}</Badge>
          ) : (
            <Badge>{t('The customer has been asked')}</Badge>
          )}
        </span>
      ),
      later: done ? undefined : t('Asked of the customer once the job is installed.'),
    },
  };
}

const BEFORE = ['goods', 'ca', 'stc', 'delivery', 'install'] as const;
const AFTER = ['visits', 'formalities', 'rebate', 'certificate', 'balance'] as const;

/** On a job nobody is working on, a line that is not settled is not waiting for its turn either. */
const AT_REST = 'Not settled';

/**
 * A job to read, as the lines operations works on, each with its light: for the managers and for
 * after-sales, who see the whole of the job and change nothing of it. A job nobody is working on
 * (cancelled, on hold, back with sales) keeps its lines with what was settled on them.
 */
export function JobLinesCard({ view, title, description, id = 'job' }: { view: OperationsView; title: string; description?: string; id?: string }) {
  const words = jobLineWords(view);
  const working = view.tracks.length > 0;
  const track = (key: JobTrackKey): JobTrack => (working ? view.tracks : view.restTracks).find((tr) => tr.key === key)!;
  const toDo = view.todo.filter((i) => i.state !== 'WAITING').length;
  const waiting = view.todo.length - toDo;
  const further = view.visits.filter((v) => v.kind !== 'INSTALL');
  // Most jobs have neither of these, and then no line for them.
  const there = (key: JobTrackKey): boolean => (key === 'visits' ? further.length > 0 : key === 'formalities' ? view.formalities.length > 0 : true);
  const line = (key: JobTrackKey) => {
    const { later, ...rest } = words[key];
    const tr = track(key);
    return <JobLine key={key} id={`job-item-${key}`} track={tr} lightWords={!working && tr.light === 'LATER' ? AT_REST : undefined} later={working ? later : undefined} {...rest} extra={key === 'visits' ? <VisitList visits={further} /> : undefined} />;
  };
  return (
    <Card id={id} className="overflow-hidden">
      <CardHeader
        title={title}
        description={description}
        actions={
          working ? (
            <>
              {waiting > 0 && <Badge tone="blue">{t('{n} waiting', { n: waiting })}</Badge>}
              {toDo > 0 ? <Badge tone="amber">{t('{n} to do', { n: toDo })}</Badge> : waiting === 0 ? <Badge tone="green">{t('All settled')}</Badge> : null}
            </>
          ) : undefined
        }
      />
      <JobLineGroup title={t('Up to the installation')}>{BEFORE.map(line)}</JobLineGroup>
      <JobLineGroup title={t('After the installation')}>{AFTER.filter(there).map(line)}</JobLineGroup>
    </Card>
  );
}

const GOODS_WORDS = { TO_ORDER: 'To order', ON_ORDER: 'On the way', HERE: 'In the warehouse', DELIVERED: 'At the customer’s' } as const;
const GOODS_TONE = { TO_ORDER: 'amber', ON_ORDER: 'blue', HERE: 'violet', DELIVERED: 'green' } as const;

/** What a light is called for the salesperson, who reads the job and does not work on it. */
const READING: Record<TrackLight, string> = { LATE: 'Overdue with operations', NOW: 'With operations to do', WAITING: 'Waiting', DONE: 'Settled', LATER: 'Not yet' };

/**
 * The job as the salesperson reads it, to answer the customer: the same lines operations works
 * on, with the same lights, without the platform for the certificates, without what the job
 * costs and without operations' notes. Nothing can be changed here.
 */
export function ProgressLinesCard({ job, yours }: { job: NonNullable<OrderProgress['job']>; /** The balance is with this person to collect. */ yours: boolean }) {
  const b = job.balance;
  const done = !!job.jobDoneAt;
  const working = job.withOperations;
  const lightOf = (key: ProgressLineKey): TrackLight => (key === 'balance' && yours ? 'NOW' : job.tracks.find((tr) => tr.key === key)!.light);
  const delivered = job.goods.filter((g) => g.state === 'DELIVERED').length;
  const here = delivered + job.goods.filter((g) => g.state === 'HERE').length;
  const goodsWords =
    delivered === job.goods.length ? t('All with the customer') : here < job.goods.length ? t('{here} of {total} here', { here, total: job.goods.length }) : delivered > 0 ? t('All here, and part of them with the customer') : t('All in our warehouse');
  const count = (...lights: TrackLight[]): number => job.tracks.filter((tr) => lights.includes(lightOf(tr.key))).length;
  // What somebody has to do now: the salesperson's own is the balance once it has come to them, the rest is with operations.
  const mine = yours ? 1 : 0;
  const withOperations = count('LATE', 'NOW') - mine;
  const waiting = count('WAITING');
  const line = (key: ProgressLineKey, label: string, record: ReactNode, more: { later?: string; extra?: ReactNode } = {}) => {
    const light = lightOf(key);
    const words = key === 'balance' && yours ? 'Yours to do' : !working && light === 'LATER' ? AT_REST : READING[light];
    return <JobLine id={`job-item-${key}`} track={{ light, todo: [] }} lightWords={words} label={label} record={record} later={working ? more.later : undefined} extra={more.extra} />;
  };
  return (
    <Card id="job" className="overflow-hidden">
      <CardHeader
        title={t('The job, line by line')}
        description={t('What operations has arranged, with the lights they have on it: green is settled, amber is to do, red is overdue, blue is waited for, grey is not on yet. Accepted by operations {date}.', { date: fmtDate(job.acceptedAt) })}
        actions={
          working ? (
            <>
              {waiting > 0 && <Badge tone="blue">{t('{n} waiting', { n: waiting })}</Badge>}
              {withOperations > 0 && <Badge tone="amber">{t('{n} for operations to do', { n: withOperations })}</Badge>}
              {mine > 0 && <Badge tone="amber">{t('{n} for you to do', { n: mine })}</Badge>}
              {waiting + withOperations + mine === 0 && <Badge tone="green">{t('All settled')}</Badge>}
            </>
          ) : undefined
        }
      />
      <JobLineGroup title={t('Up to the installation')}>
        {line(
          'goods',
          t('Goods'),
          job.goodsState === null ? (
            <span className="text-slate-500">{t('The goods of this job are not listed in the CRM.')}</span>
          ) : job.goods.length === 0 ? (
            <span className="text-slate-500">{t('Operations has not listed the goods yet.')}</span>
          ) : (
            <>
              {goodsWords}
              {job.goodsExpectedOn && <span className="ml-2 text-slate-500">{t('What is on the way is expected by {date}.', { date: formatDateOnly(job.goodsExpectedOn) })}</span>}
            </>
          ),
          {
            extra:
              job.goods.length > 0 ? (
                <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200/70 ring-inset">
                  {job.goods.map((g) => (
                    <li key={g.id} className="flex items-center justify-between gap-3 px-3.5 py-2 text-sm">
                      <span className="min-w-0 text-slate-800">
                        {g.quantity} × {g.name}
                      </span>
                      <Badge tone={GOODS_TONE[g.state]}>{t(GOODS_WORDS[g.state])}</Badge>
                    </li>
                  ))}
                </ul>
              ) : undefined,
          },
        )}
        {line('ca', t('Connection approval'), t(CA_STATUS_LABEL[job.connectionApproval]))}
        {line('delivery', t('Delivery'), job.delivery ? retell(job.delivery) : <span className="text-slate-500">{t('Not arranged yet')}</span>)}
        {line(
          'install',
          t('Installation'),
          done ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {t('Done {date}', { date: fmtDate(job.jobDoneAt) })}
              {job.installer && <span className="text-slate-500">{job.installer}</span>}
              {job.switchedOn && <span className="text-slate-500">{t('Switched on {date}', { date: formatDateOnly(job.switchedOn) })}</span>}
            </span>
          ) : job.installDate || job.installer ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={job.installDate ? undefined : 'text-slate-500'}>{job.installDate ? formatDateOnly(job.installDate) : t('No day yet')}</span>
              <span aria-hidden className="text-slate-300">
                ·
              </span>
              <span className={job.installer ? undefined : 'text-slate-500'}>{job.installer ?? t('No electrician yet')}</span>
              {job.installDate && <Badge tone={job.installDateConfirmed ? 'green' : 'amber'}>{job.installDateConfirmed ? t('Confirmed by the customer') : t('Not confirmed yet')}</Badge>}
            </span>
          ) : (
            <span className="text-slate-500">{t('Not booked yet')}</span>
          ),
        )}
      </JobLineGroup>
      <JobLineGroup title={t('After the installation')}>
        {job.visits.length > 0 &&
          line(
            'visits',
            t('Further visits'),
            <ul className="space-y-1">
              {job.visits.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {v.doneOn ? t('Done {date}', { date: formatDateOnly(v.doneOn) }) : v.day ? formatDateOnly(v.day) : t('No day yet')}
                  {!v.doneOn && v.day && <Badge tone={v.agreed ? 'green' : 'amber'}>{v.agreed ? t('Confirmed by the customer') : t('Not confirmed yet')}</Badge>}
                </li>
              ))}
            </ul>,
          )}
        {job.formalities.length > 0 && line('formalities', t('Other formalities'), <FormalityLines formalities={job.formalities} />)}
        {line(
          'rebate',
          t('Rebate'),
          !job.rebate.applies ? t('No rebate on this job') : !done ? null : job.rebate.receivedAt ? t('Received {date}', { date: fmtDate(job.rebate.receivedAt) }) : job.rebate.appliedAt ? t('Applied for {date}', { date: fmtDate(job.rebate.appliedAt) }) : t('Not applied for yet'),
          { later: job.rebate.applies && !done ? t('Applied for once the job is installed.') : undefined },
        )}
        {line('certificate', t('Certificate of compliance'), done ? (job.certificateOnFile ? t('On file, under Documents') : t('Not filed yet')) : null, { later: done ? undefined : t('Filed once the job is installed.') })}
        {line(
          'balance',
          t('Balance'),
          !done ? null : job.completedAt ? (
            t('{amount} received on {date}', { amount: b.receivedCents !== null ? formatCents(b.receivedCents) : t('The balance'), date: formatDateOnly(b.receivedOn) })
          ) : b.askedCents === 0 ? (
            t('Nothing is left to pay')
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              {b.askedCents !== null ? t('{amount}, due by {date}', { amount: formatCents(b.askedCents), date: formatDateOnly(b.dueOn) }) : t('Due by {date}', { date: formatDateOnly(b.dueOn) })}
              {b.paidSaidAt ? <Badge tone="blue">{t('Said to be paid, being checked')}</Badge> : b.withSalesAt ? <Badge tone="amber">{t('With the salesperson to collect')}</Badge> : <Badge tone="slate">{t('The customer has been asked')}</Badge>}
            </span>
          ),
          { later: done ? undefined : t('Asked of the customer once the job is installed.') },
        )}
      </JobLineGroup>
    </Card>
  );
}
