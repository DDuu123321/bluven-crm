// Where an order stands, shown the same way everywhere: the status as a chip, the milestones as a
// line, and what operations has arranged as a read-only summary for whoever sold the job.
import type { ReactNode } from 'react';
import { CA_STATUS_LABEL, HOLDER_LABEL, formatCents, isOurMove, type MilestoneStep, type OrderProgress, type OrderStage, type OrderStatus, type SideState } from '@bluven/core';
import { Check } from 'lucide-react';
import { retell, t } from '#i18n';
import { fmtDate, formatDateOnly } from '@/lib/fmt';
import { Badge, Card, CardBody, CardHeader, Dl, StageBadge, cx } from './ui';

type Tone = 'slate' | 'blue' | 'green' | 'amber' | 'red' | 'violet';

/** Red when a day has passed, blue when the next move is ours, grey while somebody outside is waited for. */
export function statusTone(status: OrderStatus): Tone {
  if (status.key === 'COMPLETED') return 'green';
  if (status.key === 'ON_HOLD') return 'amber';
  if (status.key === 'LOST' || status.key === 'CANCELLED' || status.key === 'RETURNED' || status.late) return 'red';
  return isOurMove(status.holder) ? 'blue' : 'slate';
}

/** The status in a few words. */
export function StatusChip({ status }: { status: OrderStatus }) {
  return (
    <Badge tone={statusTone(status)} dot>
      {t(status.label)}
    </Badge>
  );
}

/**
 * How far an order is, on a line that names it. The status, for whoever may open the order;
 * somebody who only knows that the order exists reads its stage and no more.
 */
export function StandingBadge({ status, stage, sideState }: { status: OrderStatus | null | undefined; stage: OrderStage; sideState?: SideState }) {
  return status ? <StatusChip status={status} /> : <StageBadge stage={stage} sideState={sideState} />;
}

/** The status with what is known beyond it, and whose move it is: for a row of a list. */
export function StatusCell({ status, extra }: { status: OrderStatus; extra?: ReactNode }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <StatusChip status={status} />
        {status.holder !== 'NOBODY' && <span className="text-xs whitespace-nowrap text-slate-400">{t('Next move: {holder}', { holder: t(HOLDER_LABEL[status.holder]) })}</span>}
      </div>
      {(status.detail || extra) && (
        <div className="mt-0.5 text-xs text-slate-500">
          {status.detail && <span className={cx(status.late && 'font-medium text-red-600')}>{retell(status.detail)}</span>}
          {status.detail && extra ? ' · ' : null}
          {extra && <span>{extra}</span>}
        </div>
      )}
    </div>
  );
}

/**
 * The milestones of an order as a line of evenly spaced steps, each with the day it was reached,
 * and under the line where the order stands now and whose move it is.
 */
export function MilestoneLine({ status, milestones }: { status: OrderStatus; milestones: MilestoneStep[] }) {
  const late = statusTone(status) === 'red';
  return (
    <div>
      <div className="overflow-x-auto">
        <ol className="flex min-w-[36rem] px-1 pt-1" aria-label={t('Order progress')}>
          {milestones.map((step, i) => {
            const done = step.state === 'DONE';
            const here = step.state === 'NEXT';
            return (
              <li key={step.key} className="relative flex min-w-0 flex-1 flex-col items-center text-center" aria-current={here ? 'step' : undefined}>
                {/* The stretch from the step before: drawn through once this step is reached. */}
                {i > 0 && <span aria-hidden className={cx('absolute top-3 right-1/2 -left-1/2 h-0.5 -translate-y-1/2', done || here ? (here && late ? 'bg-red-500' : 'bg-brand-500') : 'bg-slate-200')} />}
                <span
                  className={cx(
                    // Above the stretch that starts behind it and leads on to the next step.
                    'relative z-10 flex size-6 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                    done && 'bg-brand-600 text-white',
                    here && (late ? 'bg-surface ring-2 ring-red-600 ring-inset' : 'bg-surface ring-2 ring-brand-600 ring-inset'),
                    !done && !here && 'bg-surface text-slate-400 ring-1 ring-slate-300 ring-inset',
                  )}
                >
                  {done ? <Check aria-hidden className="size-3.5" strokeWidth={3} /> : here ? <span aria-hidden className={cx('size-2 rounded-full', late ? 'bg-red-600' : 'bg-brand-600')} /> : <span aria-hidden>{i + 1}</span>}
                </span>
                <span className={cx('mt-1.5 max-w-full truncate px-1 text-xs font-medium', here ? (late ? 'text-red-700' : 'text-brand-700') : done ? 'text-slate-800' : 'text-slate-400')}>{t(step.label)}</span>
                {done && step.at && <span className="max-w-full truncate px-1 text-[11px] leading-snug text-slate-400">{fmtDate(step.at)}</span>}
              </li>
            );
          })}
        </ol>
      </div>
      <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-slate-100 pt-3 text-sm">
        <span className="text-slate-500">{t('Now:')}</span>
        <StatusChip status={status} />
        {status.detail && <span className={status.late ? 'font-medium text-red-600' : 'text-slate-700'}>{retell(status.detail)}</span>}
        {status.holder !== 'NOBODY' && <span className="text-slate-500">{t('Next move: {holder}', { holder: t(HOLDER_LABEL[status.holder]) })}</span>}
      </p>
    </div>
  );
}

const GOODS_WORDS = { TO_ORDER: 'To order', ON_ORDER: 'On order', HERE: 'Here' } as const;
const GOODS_TONE = { TO_ORDER: 'amber', ON_ORDER: 'blue', HERE: 'green' } as const;

/**
 * What operations has arranged for a job, to read: for the salesperson who is asked by the
 * customer how far it is. Nothing here says what the job costs, and nothing can be changed.
 */
export function ProgressSummary({ job }: { job: NonNullable<OrderProgress['job']> }) {
  const b = job.balance;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title={t('Goods')} description={t('What the job needs, and whether it is here.')} />
        {job.goods.length === 0 ? (
          <CardBody>
            <p className="text-sm text-slate-500">{job.goodsState === null ? t('The goods of this job are not listed in the CRM.') : t('Operations has not listed the goods yet.')}</p>
          </CardBody>
        ) : (
          <ul className="divide-y divide-slate-100">
            {job.goods.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                <span className="min-w-0 text-slate-900">
                  {g.quantity} × {g.name}
                </span>
                <Badge tone={GOODS_TONE[g.state]}>{t(GOODS_WORDS[g.state])}</Badge>
              </li>
            ))}
          </ul>
        )}
        {job.goodsExpectedOn && (
          <CardBody className="border-t border-slate-100">
            <p className="text-sm text-slate-700">{t('What is on order is expected by {date}.', { date: formatDateOnly(job.goodsExpectedOn) })}</p>
          </CardBody>
        )}
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader title={t('Installation')} />
          <CardBody>
            <Dl
              rows={[
                [t('Accepted by operations'), fmtDate(job.acceptedAt)],
                [t('Connection approval'), t(CA_STATUS_LABEL[job.connectionApproval])],
                [t('Electrician'), job.installer],
                [
                  t('Installation date'),
                  job.installDate ? (
                    <span className="flex flex-wrap items-center gap-2">
                      {formatDateOnly(job.installDate)}
                      {!job.jobDoneAt && <Badge tone={job.installDateConfirmed ? 'green' : 'amber'}>{job.installDateConfirmed ? t('Confirmed by the customer') : t('Not confirmed yet')}</Badge>}
                    </span>
                  ) : null,
                ],
                [t('Delivery'), job.delivery ? retell(job.delivery) : null],
                [t('Job done'), job.jobDoneAt ? fmtDate(job.jobDoneAt) : null],
              ]}
            />
          </CardBody>
        </Card>
        {job.jobDoneAt && (
          <Card>
            <CardHeader title={t('After the installation')} />
            <CardBody>
              <Dl
                rows={[
                  [t('Certificate of compliance'), job.certificateOnFile ? t('On file, under Documents') : t('Not filed yet')],
                  ...(job.rebate.applies ? [[t('Rebate'), job.rebate.receivedAt ? t('Received {date}', { date: fmtDate(job.rebate.receivedAt) }) : job.rebate.appliedAt ? t('Applied for {date}', { date: fmtDate(job.rebate.appliedAt) }) : t('Not applied for yet')] as [string, string]] : []),
                  [
                    t('Balance'),
                    job.completedAt ? (
                      t('{amount} received on {date}', { amount: b.receivedCents !== null ? formatCents(b.receivedCents) : t('The balance'), date: formatDateOnly(b.receivedOn) })
                    ) : b.askedCents === 0 ? (
                      t('Nothing is left to pay')
                    ) : (
                      <span className="flex flex-wrap items-center gap-2">
                        {b.askedCents !== null ? t('{amount}, due by {date}', { amount: formatCents(b.askedCents), date: formatDateOnly(b.dueOn) }) : t('Due by {date}', { date: formatDateOnly(b.dueOn) })}
                        {b.paidSaidAt ? <Badge tone="blue">{t('Said to be paid, being checked')}</Badge> : b.withSalesAt ? <Badge tone="amber">{t('With the salesperson to collect')}</Badge> : <Badge tone="slate">{t('The customer has been asked')}</Badge>}
                      </span>
                    ),
                  ],
                ]}
              />
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}
