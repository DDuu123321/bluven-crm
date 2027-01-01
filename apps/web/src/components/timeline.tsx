import { BEST_TIME_LABEL, TIMELINE_LABEL, fullName, type LeadInput, type TimelineEntry } from '@bluven/core';
import { letter, retell, t } from '#i18n';
import { fmtDateTime, relativeTime } from '@/lib/fmt';
import { EmptyState, cx } from './ui';

const TYPE_STYLE: Record<string, { label: string; dot: string }> = {
  NOTE: { label: 'Note', dot: 'bg-slate-400' },
  CALL: { label: 'Call', dot: 'bg-brand-500' },
  MEETING: { label: 'Meeting', dot: 'bg-brand-500' },
  MESSAGE: { label: 'Message', dot: 'bg-brand-500' },
  EMAIL_IN: { label: 'Email received', dot: 'bg-brand-500' },
  EMAIL_OUT: { label: 'Email sent', dot: 'bg-brand-500' },
  FOLLOW_UP: { label: 'Follow-up', dot: 'bg-brand-500' },
  LEAD: { label: 'Enquiry', dot: 'bg-violet-500' },
  ASSIGNMENT: { label: 'Assignment', dot: 'bg-slate-400' },
  STAGE_CHANGE: { label: 'Stage', dot: 'bg-emerald-500' },
  DOCUMENT: { label: 'Files', dot: 'bg-slate-400' },
  QUOTE: { label: 'Quote', dot: 'bg-violet-500' },
  CONTRACT: { label: 'Contract', dot: 'bg-violet-500' },
  DEPOSIT: { label: 'Deposit', dot: 'bg-amber-500' },
  HANDOFF: { label: 'Operations', dot: 'bg-amber-500' },
  REQUEST: { label: 'After-sales', dot: 'bg-amber-500' },
  TASK: { label: 'Reminder', dot: 'bg-slate-400' },
  SYSTEM: { label: 'Update', dot: 'bg-slate-400' },
};

/** Entries whose text is somebody's own words. They are shown as written, in whichever language that was. */
const WRITTEN_BY_PEOPLE = new Set(['NOTE', 'CALL', 'MEETING', 'MESSAGE', 'EMAIL_IN', 'EMAIL_OUT', 'FOLLOW_UP', 'REQUEST']);

/** An entry, with the number of its order where the page is about more than one. */
export type StoryEntry = TimelineEntry & { order?: { orderNo: string } | null };

interface Group {
  key: string;
  first: StoryEntry;
  /** Further file entries by the same person within a few minutes, folded into this one. */
  more: StoryEntry[];
}

/** Folds runs of file uploads by the same person into one entry so they do not drown the conversation. */
function group(entries: StoryEntry[]): Group[] {
  const out: Group[] = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (
      last &&
      e.type === 'DOCUMENT' &&
      last.first.type === 'DOCUMENT' &&
      last.first.actorId === e.actorId &&
      Math.abs(last.first.occurredAt.getTime() - e.occurredAt.getTime()) < 10 * 60_000
    ) {
      last.more.push(e);
    } else {
      out.push({ key: e.id, first: e, more: [] });
    }
  }
  return out;
}

function LeadDetails({ lead }: { lead: Partial<LeadInput> }) {
  const rows: [string, string | undefined][] = [
    [t('Name|person'), lead.firstName ? fullName({ firstName: lead.firstName, lastName: lead.lastName }) : undefined],
    [t('Phone'), lead.phone],
    [t('Email'), lead.email],
    [t('Address'), [lead.address, lead.suburb, lead.state, lead.postcode].filter(Boolean).join(', ') || undefined],
    [t('Property'), lead.propertyType && t(lead.propertyType)],
    [t('Interested in'), lead.components?.map((c) => t(c)).join(t(', '))],
    [t('Solar wanted'), lead.systemKw !== undefined ? `${lead.systemKw} kW` : undefined],
    [t('Battery wanted'), lead.batteryKwh !== undefined ? `${lead.batteryKwh} kWh` : undefined],
    [t('Monthly bill'), lead.monthlyBill !== undefined ? `$${lead.monthlyBill}` : undefined],
    [t('Timeline|wish'), lead.timeline ? (t(TIMELINE_LABEL[lead.timeline as keyof typeof TIMELINE_LABEL]) ?? lead.timeline) : undefined],
    [t('Best time'), lead.bestTime ? (t(BEST_TIME_LABEL[lead.bestTime as keyof typeof BEST_TIME_LABEL]) ?? lead.bestTime) : undefined],
    [t('Household'), lead.householdSize],
    [t('Goals'), lead.goals],
    [t('Preference'), lead.productPreference],
    [t('Notes'), lead.notes],
  ];
  const shown = rows.filter(([, v]) => v);
  if (shown.length === 0) return null;
  return (
    <details className="mt-1 text-sm">
      <summary className="cursor-pointer text-xs text-brand-700 hover:underline">{t('What they submitted')}</summary>
      <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-md bg-slate-50 px-3 py-2 text-slate-700">
        {shown.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-slate-500">{label}</dt>
            <dd className="break-words whitespace-pre-wrap">{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** One entry: what happened, in whose words, who recorded it and when. */
export function StoryItem({ entry: e, more = [], now }: { entry: StoryEntry; more?: StoryEntry[]; now: Date }) {
  const style = TYPE_STYLE[e.type] ?? TYPE_STYLE.SYSTEM!;
  const lead = e.type === 'LEAD' ? ((e.payload as { lead?: Partial<LeadInput> } | null)?.lead ?? null) : null;
  const quiet = e.type === 'STAGE_CHANGE' || e.type === 'DOCUMENT' || e.type === 'ASSIGNMENT' || e.type === 'TASK';
  return (
    <div className="flex gap-3">
      <span aria-hidden className={cx('mt-1.5 size-2.5 shrink-0 rounded-full ring-4 ring-surface', style.dot)} />
      <div className="min-w-0 flex-1">
        <p className={cx('text-sm break-words', quiet ? 'text-slate-600' : 'font-medium text-slate-900')}>
          {more.length > 0 ? t('{n} file changes', { n: more.length + 1 }) : retell(e.summary)}
        </p>
        {more.length > 0 && (
          <ul className="mt-0.5 text-sm text-slate-600">
            {[e, ...more].map((d) => (
              <li key={d.id} className="truncate">
                {retell(d.summary)}
              </li>
            ))}
          </ul>
        )}
        {e.body && <p className="mt-1 text-sm leading-relaxed break-words whitespace-pre-wrap text-slate-700">{WRITTEN_BY_PEOPLE.has(e.type) ? letter(e.body) : retell(e.body)}</p>}
        {lead && <LeadDetails lead={lead} />}
        <p className="mt-0.5 text-xs text-slate-400">
          {e.order && `${e.order.orderNo} · `}
          {e.actor?.name ?? t(e.actorLabel || 'System')} · <time dateTime={e.occurredAt.toISOString()} title={fmtDateTime(e.occurredAt)}>{relativeTime(e.occurredAt, now)}</time> · {fmtDateTime(e.occurredAt)}
        </p>
      </div>
    </div>
  );
}

/** The story of an order or of a customer, newest first. */
export function Timeline({ entries }: { entries: StoryEntry[] }) {
  if (entries.length === 0) return <EmptyState title={t('Nothing has happened yet')} />;
  const now = new Date();
  return (
    <ol className="relative space-y-4 px-5 py-4">
      {group(entries).map(({ key, first, more }) => (
        <li key={key}>
          <StoryItem entry={first} more={more} now={now} />
        </li>
      ))}
    </ol>
  );
}
