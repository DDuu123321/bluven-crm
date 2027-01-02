// The ways to pass goods from one job to another: from the line of a job, and from the page of a
// model. What can be passed from where to whom is worked out on the server.
import { sourceKey, type JobShare, type PassingChoice } from '@bluven/core';
import { t } from '#i18n';
import { PassGoods, type PassFrom } from '@/components/pass-goods';
import { unitsWords } from '@/components/stock-places';
import type { ButtonVariant } from '@/components/ui';
import { clauses, formatDayMonth } from '@/lib/fmt';

/** When a job is installed, in a few words: whoever gives something up first is the one installed last. */
export const installWords = (job: JobShare): string => (job.installOn ? t('Installation on {date}', { date: formatDayMonth(job.installOn) }) : t('No day for the installation yet'));

const nameOf = (job: JobShare): string => `${job.orderNo} ${job.customerName}`;

/** Goods on a shelf can be had before those on their way. Then the job that can best wait gives first: without a day, or with the latest one. */
const giversFirst = (a: PassingChoice, b: PassingChoice): number =>
  Number(a.place.kind !== 'SHELF') - Number(b.place.kind !== 'SHELF') || (b.from.installOn?.getTime() ?? Infinity) - (a.from.installOn?.getTime() ?? Infinity) || 0;

/**
 * What there is to choose from: what a job has and who could have it, or what it could have of
 * others, the one accepted last before the others.
 */
export function passFrom(choices: readonly PassingChoice[], of: { from: string } | { to: string }): PassFrom[] {
  const taking = 'to' in of;
  return (taking ? [...choices].reverse().sort(giversFirst) : choices)
    .filter((c) => taking || c.from.orderId === of.from)
    .map(({ from, place, to }) => ({
      orderId: from.orderId,
      orderNo: from.orderNo,
      source: sourceKey(place),
      // Where the job is settled, only the place tells one from the other.
      title: taking ? nameOf(from) : unitsWords(place.units, place),
      detail: taking ? clauses(unitsWords(place.units, place), installWords(from)) : '',
      to: to
        .filter((x) => !taking || x.job.orderId === of.to)
        .map(({ job, most, missing }) => ({ orderId: job.orderId, orderNo: job.orderNo, title: nameOf(job), detail: clauses(missing > 0 ? t('Misses {n}', { n: missing }) : t('Waits for its own'), installWords(job)), most, missing })),
    }))
    .filter((c) => c.to.length > 0);
}

/** The window that passes what a job has of an item to another job. Nothing where nobody could have any. */
export function PassOn({ id, equipmentId, equipment, from, trigger, variant, triggerClassName }: { id: string; equipmentId: string; equipment: string; from: PassFrom[]; trigger?: string; variant?: ButtonVariant; triggerClassName?: string }) {
  if (from.length === 0) return null;
  return (
    <PassGoods
      id={id}
      equipmentId={equipmentId}
      from={from}
      trigger={trigger ?? t('Pass to another job')}
      title={t('{equipment}: from {job} to another job', { equipment, job: from[0]!.orderNo })}
      description={t('What {job} misses then is kept for it from free stock, and is to be ordered where there is none.', { job: from[0]!.orderNo })}
      size="sm"
      variant={variant}
      triggerClassName={triggerClassName}
    />
  );
}

/** The window that takes what another job has of an item for a job. Nothing where nobody has any to spare. */
export function TakeOver({ id, equipmentId, equipment, job, from, triggerClassName }: { id: string; equipmentId: string; equipment: string; job: string; from: PassFrom[]; triggerClassName?: string }) {
  if (from.length === 0) return null;
  return (
    <PassGoods
      id={id}
      equipmentId={equipmentId}
      from={from}
      trigger={t('Take from another job')}
      title={t('{equipment}: from another job to {job}', { equipment, job })}
      description={t('What the other job misses then is kept for it from free stock, and is to be ordered where there is none.')}
      size="sm"
      triggerClassName={triggerClassName}
    />
  );
}
