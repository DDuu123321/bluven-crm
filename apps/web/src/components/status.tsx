// Where an order stands, shown the same way everywhere: the status as a chip, and the milestones
// as a line.
//
// The colour of a chip says where the order is. Each status has a colour that no other status of
// the same list has, the same on the workbench, on the board and in every list, so that a list of
// orders at different points is told apart at a glance. How the chip is filled says whose move it
// is: filled while somebody in the company has to act, an outline while a customer, a supplier or
// a day is waited for, and in full for what is new or happening today. Red is kept for what has
// gone wrong, whatever the status: a day that has passed, or an order operations sent back.
import type { ReactNode } from 'react';
import { HOLDER_LABEL, SIDE_STATE_LABEL, STAGE_LABEL, isOurMove, type Milestone, type MilestoneStep, type OrderStage, type OrderStatus, type OrderStatusKey, type SideState } from '@bluven/core';
import { Check } from 'lucide-react';
import { retell, t } from '#i18n';
import { fmtDate } from '@/lib/fmt';
import { cx } from './ui';

type Hue = 'violet' | 'indigo' | 'fuchsia' | 'blue' | 'orange' | 'cyan' | 'teal' | 'lime' | 'yellow';

/**
 * The colour of each milestone, in the order of the line: the cool ones while the order is with
 * sales, then the goods, the installation and the money. A lead is the start of the line, which
 * nothing works towards: a new lead works towards its proposal.
 */
const MILESTONE_HUE: Record<Milestone, Hue> = {
  LEAD: 'violet',
  PROPOSAL: 'violet',
  DEPOSIT: 'fuchsia',
  HANDOVER: 'blue',
  GOODS: 'cyan',
  INSTALLATION: 'lime',
  BALANCE: 'yellow',
};

/**
 * The colour of each status. A job goes through three statuses on its way to the goods and through
 * three on its way to the installation, and each of them has its own. What is to be paid has the
 * colour of money, before the installation and after it. None: the status is drawn in its own way.
 */
const STATUS_HUE: Record<OrderStatusKey, Hue | null> = {
  NEW_LEAD: 'violet',
  FOLLOW_UP: 'violet',
  DESIGN: 'indigo',
  PROPOSAL_SENT: 'fuchsia',
  DEPOSIT_DUE: 'yellow',
  TO_HAND_OVER: 'blue',
  WAITING_FOR_OPERATIONS: 'blue',
  RETURNED: null,
  TO_ORDER: 'orange',
  TO_WAREHOUSE: 'cyan',
  TO_CUSTOMER: 'teal',
  TO_BOOK: 'indigo',
  BOOKED: 'lime',
  INSTALLING: 'lime',
  BALANCE_DUE: 'yellow',
  BALANCE_WITH_SALES: 'yellow',
  BALANCE_TO_CHECK: 'yellow',
  COMPLETED: null,
  ON_HOLD: null,
  LOST: null,
  CANCELLED: null,
};
const hueOf = (status: Pick<OrderStatus, 'key' | 'leadsTo'>): Hue => STATUS_HUE[status.key] ?? MILESTONE_HUE[status.leadsTo ?? 'PROPOSAL'];

/** How a hue is drawn. Every class is written out in full, since classes are found by their names. */
const HUE: Record<Hue, { filled: string; outline: string; dot: string; ring: string; step: string; stepText: string }> = {
  violet: { filled: 'bg-violet-50 text-violet-700 ring-violet-600/20', outline: 'bg-surface text-violet-700 ring-violet-600/35', dot: 'bg-violet-500', ring: 'border-violet-500', step: 'ring-violet-600', stepText: 'text-violet-700' },
  indigo: { filled: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20', outline: 'bg-surface text-indigo-700 ring-indigo-600/35', dot: 'bg-indigo-500', ring: 'border-indigo-500', step: 'ring-indigo-600', stepText: 'text-indigo-700' },
  orange: { filled: 'bg-orange-50 text-orange-700 ring-orange-600/25', outline: 'bg-surface text-orange-700 ring-orange-600/40', dot: 'bg-orange-500', ring: 'border-orange-500', step: 'ring-orange-600', stepText: 'text-orange-700' },
  teal: { filled: 'bg-teal-50 text-teal-700 ring-teal-600/25', outline: 'bg-surface text-teal-700 ring-teal-600/40', dot: 'bg-teal-500', ring: 'border-teal-500', step: 'ring-teal-600', stepText: 'text-teal-700' },
  fuchsia: { filled: 'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-600/20', outline: 'bg-surface text-fuchsia-700 ring-fuchsia-600/35', dot: 'bg-fuchsia-500', ring: 'border-fuchsia-500', step: 'ring-fuchsia-600', stepText: 'text-fuchsia-700' },
  blue: { filled: 'bg-blue-50 text-blue-700 ring-blue-600/20', outline: 'bg-surface text-blue-700 ring-blue-600/35', dot: 'bg-blue-500', ring: 'border-blue-500', step: 'ring-blue-600', stepText: 'text-blue-700' },
  cyan: { filled: 'bg-cyan-50 text-cyan-700 ring-cyan-600/25', outline: 'bg-surface text-cyan-700 ring-cyan-600/40', dot: 'bg-cyan-500', ring: 'border-cyan-500', step: 'ring-cyan-600', stepText: 'text-cyan-700' },
  lime: { filled: 'bg-lime-50 text-lime-700 ring-lime-600/30', outline: 'bg-surface text-lime-700 ring-lime-600/45', dot: 'bg-lime-500', ring: 'border-lime-500', step: 'ring-lime-600', stepText: 'text-lime-700' },
  yellow: { filled: 'bg-yellow-50 text-yellow-800 ring-yellow-600/30', outline: 'bg-surface text-yellow-800 ring-yellow-600/45', dot: 'bg-yellow-500', ring: 'border-yellow-500', step: 'ring-yellow-600', stepText: 'text-yellow-800' },
};

/** The dot of a milestone, for a heading that names it: a number of the workbench, a column of the board. */
export function milestoneDot(milestone: Milestone): string {
  return HUE[MILESTONE_HUE[milestone]].dot;
}

/** The dot of a status, for a pill that narrows a list to it. */
export function statusDot(key: OrderStatusKey): string {
  const hue = STATUS_HUE[key];
  return hue ? HUE[hue].dot : key === 'RETURNED' ? 'bg-red-500' : key === 'COMPLETED' ? 'bg-emerald-500' : 'bg-slate-400';
}

interface Look {
  chip: string;
  mark: ReactNode;
}

const dot = (colour: string): ReactNode => <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', colour)} />;
const ring = (colour: string): ReactNode => <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full border-[1.5px]', colour)} />;

/** Something has gone wrong, and somebody has to see to it. */
const ALARM: Look = { chip: 'bg-red-50 text-red-700 ring-red-600/20', mark: dot('bg-red-500') };
const DONE: Look = { chip: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', mark: <Check aria-hidden className="-mx-px size-3 shrink-0" strokeWidth={3} /> };
/** Put aside, to come back. */
const PAUSED: Look = { chip: 'bg-surface text-slate-500 ring-slate-300', mark: ring('border-slate-400') };
/** Off the line for good: nothing is left to do, and nothing draws the eye. */
const CLOSED: Look = { chip: 'bg-slate-100 text-slate-500 ring-slate-500/15', mark: dot('bg-slate-400') };
/** A lead nobody has worked on yet: the one chip that is filled in full, since the first answer is what counts most. */
const NEW: Look = { chip: 'bg-violet-600 text-white ring-violet-600 dark:bg-violet-500 dark:text-canvas dark:ring-violet-500', mark: dot('bg-current') };

/** The installation is today: filled in full, since it is the one job that is happening now. */
const NOW_ON: Look = { chip: 'bg-lime-700 text-white ring-lime-700 dark:text-canvas', mark: dot('bg-current') };

const FILLED = Object.fromEntries(Object.entries(HUE).map(([hue, look]) => [hue, { chip: look.filled, mark: dot(look.dot) }])) as Record<Hue, Look>;
const OUTLINE = Object.fromEntries(Object.entries(HUE).map(([hue, look]) => [hue, { chip: look.outline, mark: ring(look.ring) }])) as Record<Hue, Look>;

/** A day that was set has passed, or operations sent the order back: what is red wherever the status is shown. */
export function isAlarm(status: Pick<OrderStatus, 'key' | 'late'>): boolean {
  return status.late || status.key === 'RETURNED';
}

function lookOf(status: OrderStatus): Look {
  if (status.key === 'COMPLETED') return DONE;
  if (status.key === 'ON_HOLD') return PAUSED;
  if (status.key === 'LOST' || status.key === 'CANCELLED') return CLOSED;
  if (isAlarm(status)) return ALARM;
  if (status.key === 'NEW_LEAD') return NEW;
  if (status.key === 'INSTALLING') return NOW_ON;
  const hue = hueOf(status);
  return isOurMove(status.holder) ? FILLED[hue] : OUTLINE[hue];
}

function Chip({ look, title, children }: { look: Look; title?: string; children: ReactNode }) {
  return (
    <span title={title} className={cx('inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset', look.chip)}>
      {look.mark}
      {children}
    </span>
  );
}

/** The status in a few words. A red one says why it is red to whoever points at it. */
export function StatusChip({ status }: { status: OrderStatus }) {
  return (
    <Chip look={lookOf(status)} title={status.late ? t(status.overdue) : undefined}>
      {t(status.label)}
    </Chip>
  );
}

/** The stage as far as it says where on the line the order is: in the colours of the statuses it is told apart into. */
const STAGE_LOOK: Record<OrderStage, Look> = {
  NEW: NEW,
  FOLLOW_UP: FILLED.violet,
  DESIGN: FILLED.indigo,
  PROPOSAL_SENT: OUTLINE.fuchsia,
  DEPOSIT_PAID: FILLED.blue,
  PUSHED: FILLED.blue,
  RETURNED: ALARM,
  IN_PROGRESS: FILLED.cyan,
  INSTALLED: OUTLINE.yellow,
  COMPLETED: DONE,
};

/** The dot of a stage, for a pill that narrows a list to it. */
const STAGE_DOT: Record<OrderStage, string> = {
  NEW: HUE.violet.dot,
  FOLLOW_UP: HUE.violet.dot,
  DESIGN: HUE.indigo.dot,
  PROPOSAL_SENT: HUE.fuchsia.dot,
  DEPOSIT_PAID: HUE.blue.dot,
  PUSHED: HUE.blue.dot,
  RETURNED: 'bg-red-500',
  IN_PROGRESS: HUE.cyan.dot,
  INSTALLED: HUE.yellow.dot,
  COMPLETED: 'bg-emerald-500',
};
export function stageDot(stage: OrderStage): string {
  return STAGE_DOT[stage];
}

/** The stage alone, for somebody who only knows that the order exists, and what it was put aside as. */
export function StageBadge({ stage, sideState }: { stage: OrderStage; sideState?: SideState }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Chip look={STAGE_LOOK[stage]}>{t(STAGE_LABEL[stage])}</Chip>
      {sideState && sideState !== 'NONE' && <Chip look={sideState === 'ON_HOLD' ? PAUSED : CLOSED}>{t(SIDE_STATE_LABEL[sideState])}</Chip>}
    </span>
  );
}

/**
 * How far an order is, on a line that names it. The status, for whoever may open the order;
 * somebody who only knows that the order exists reads its stage and no more.
 */
export function StandingBadge({ status, stage, sideState }: { status: OrderStatus | null | undefined; stage: OrderStage; sideState?: SideState }) {
  return status ? <StatusChip status={status} /> : <StageBadge stage={stage} sideState={sideState} />;
}

/** The status with what is known beyond it, and whose move it is: for a row of a list. `holder` off where a column beside it says what comes next. */
export function StatusCell({ status, extra, holder = true }: { status: OrderStatus; extra?: ReactNode; holder?: boolean }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <StatusChip status={status} />
        {holder && status.holder !== 'NOBODY' && <span className="text-xs whitespace-nowrap text-slate-400">{t('Next move: {holder}', { holder: t(HOLDER_LABEL[status.holder]) })}</span>}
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
  const late = isAlarm(status);
  return (
    <div>
      <div className="overflow-x-auto">
        <ol className="flex min-w-[36rem] px-1 pt-1" aria-label={t('Order progress')}>
          {milestones.map((step, i) => {
            const done = step.state === 'DONE';
            const here = step.state === 'NEXT';
            // The step the order works towards has the colour its chip has.
            const hue = HUE[here ? hueOf(status) : MILESTONE_HUE[step.key]];
            return (
              <li key={step.key} className="relative flex min-w-0 flex-1 flex-col items-center text-center" aria-current={here ? 'step' : undefined}>
                {/* The stretch from the step before: drawn through once this step is reached. */}
                {i > 0 && <span aria-hidden className={cx('absolute top-3 right-1/2 -left-1/2 h-0.5 -translate-y-1/2', done || here ? (here && late ? 'bg-red-500' : 'bg-brand-500') : 'bg-slate-200')} />}
                <span
                  className={cx(
                    // Above the stretch that starts behind it and leads on to the next step.
                    'relative z-10 flex size-6 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                    done && 'bg-brand-600 text-white',
                    here && cx('bg-surface ring-2 ring-inset', late ? 'ring-red-600' : hue.step),
                    !done && !here && 'bg-surface text-slate-400 ring-1 ring-slate-300 ring-inset',
                  )}
                >
                  {done ? <Check aria-hidden className="size-3.5" strokeWidth={3} /> : here ? <span aria-hidden className={cx('size-2 rounded-full', late ? 'bg-red-600' : hue.dot)} /> : <span aria-hidden>{i + 1}</span>}
                </span>
                <span className={cx('mt-1.5 max-w-full truncate px-1 text-xs font-medium', here ? (late ? 'text-red-700' : hue.stepText) : done ? 'text-slate-800' : 'text-slate-400')}>{t(step.label)}</span>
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

