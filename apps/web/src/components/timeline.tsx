// What happened on an order or with a customer. The page shows how far the order has come, a line
// for each step, and under the step it is at the last few things that happened, a line each. What
// was said, the letter itself and who it was are behind the line they belong to.
import { ChevronRight, Paperclip } from 'lucide-react';
import { BEST_TIME_LABEL, STAGE_LABEL, TIMELINE_LABEL, TIMELINE_LIMIT, fullName, storyMoments, storySteps, type LeadInput, type StoryMoment, type TimelineEntry } from '@bluven/core';
import { letter, retell, t } from '#i18n';
import { fmtDateTime, relativeTime, sentenceGap, shortWhen } from '@/lib/fmt';
import { stageDot } from './status';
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
/** What the CRM writes down about a visit stands among what was said about a request. */
const byPeople = (e: StoryEntry): boolean => WRITTEN_BY_PEOPLE.has(e.type) && !(e.payload as { visit?: string } | null)?.visit;
/** The number a customer left with what they wrote on their page. */
const reachedAt = (e: StoryEntry): string => (e.type === 'REQUEST' && (e.payload as { phone?: string } | null)?.phone) || '';

/** An entry, with the number of its order where the page is about more than one. */
export type StoryEntry = TimelineEntry & { order?: { orderNo: string } | null };

/** What a customer filled in when they asked. */
function Asked({ lead }: { lead: Partial<LeadInput> }) {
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
    <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
      {shown.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-slate-500">{label}</dt>
          <dd className="break-words whitespace-pre-wrap">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const leadOf = (e: StoryEntry): Partial<LeadInput> | null => (e.type === 'LEAD' ? ((e.payload as { lead?: Partial<LeadInput> } | null)?.lead ?? null) : null);
const wordsOf = (e: StoryEntry): string => [e.body && (byPeople(e) ? letter(e.body) : retell(e.body)), reachedAt(e) && t('They can be reached at {phone}.', { phone: reachedAt(e) })].filter(Boolean).join('\n');

/** The first words of an entry on one line, as in a mailbox. The lines the CRM wrote are set apart; what somebody wrote runs on. */
function firstWords(e: StoryEntry, words: string): string {
  const lines = words.slice(0, 200).split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (byPeople(e)) return lines.join(' ');
  return lines.reduce((said, line) => (said ? said + (/[.!?:,;。！？：，；]$/.test(said) ? sentenceGap() : t('; ')) + line : line), '');
}

/** Who it was and when, with the number of the order where the page is about more than one. */
function By({ entry: e, now }: { entry: StoryEntry; now?: Date }) {
  return (
    <p className="mt-1 text-xs text-slate-400">
      {e.order && `${e.order.orderNo} · `}
      {e.actor?.name ?? t(e.actorLabel || 'System')}
      {now && ` · ${relativeTime(e.occurredAt, now)}`} · <time dateTime={e.occurredAt.toISOString()}>{fmtDateTime(e.occurredAt)}</time>
    </p>
  );
}

/** One entry in full: what happened, in whose words, who recorded it and when. For what was said about a request, which is read as a conversation. */
export function StoryItem({ entry: e, now }: { entry: StoryEntry; now: Date }) {
  const style = TYPE_STYLE[e.type] ?? TYPE_STYLE.SYSTEM!;
  const lead = leadOf(e);
  const quiet = e.type === 'STAGE_CHANGE' || e.type === 'DOCUMENT' || e.type === 'ASSIGNMENT' || e.type === 'TASK';
  return (
    <div className="flex gap-3">
      <span aria-hidden className={cx('mt-1.5 size-2.5 shrink-0 rounded-full ring-4 ring-surface', style.dot)} />
      <div className="min-w-0 flex-1">
        <p className={cx('text-sm break-words', quiet ? 'text-slate-600' : 'font-medium text-slate-900')}>{retell(e.summary)}</p>
        {e.body && <p className="mt-1 text-sm leading-relaxed break-words whitespace-pre-wrap text-slate-700">{wordsOf(e)}</p>}
        {lead && (
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-brand-700 hover:underline">{t('What they submitted')}</summary>
            <Asked lead={lead} />
          </details>
        )}
        <By entry={e} now={now} />
      </div>
    </div>
  );
}

const SUMMARY = 'flex cursor-pointer list-none items-center rounded-md outline-none select-none hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-brand-600 [&::-webkit-details-marker]:hidden';

/** Something that happened, on one line. What was said, the files and who it was are behind it. */
function Moment({ moment: { entry: e, files }, now }: { moment: StoryMoment<StoryEntry>; now: Date }) {
  const style = TYPE_STYLE[e.type] ?? TYPE_STYLE.SYSTEM!;
  const lead = leadOf(e);
  const words = wordsOf(e);
  const filed = e.type === 'DOCUMENT' && files.length > 0 ? [e, ...files] : files;
  return (
    <details className="group/line">
      <summary className={cx(SUMMARY, 'gap-2.5 px-2 py-1.5')}>
        <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', style.dot)} />
        <span className="min-w-0 flex-1 truncate text-sm text-slate-800">
          {e.type === 'DOCUMENT' && files.length > 0 ? t('{n} file changes', { n: filed.length }) : retell(e.summary)}
          {/* The whole of it is one press away. */}
          {words && <span className="text-slate-400 group-open/line:hidden"> · {firstWords(e, words)}</span>}
        </span>
        {e.type !== 'DOCUMENT' && files.length > 0 && (
          <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-slate-400" title={files.length === 1 ? t('{n} file', { n: 1 }) : t('{n} files', { n: files.length })}>
            <Paperclip aria-hidden className="size-3" strokeWidth={1.75} />
            {files.length}
          </span>
        )}
        <time dateTime={e.occurredAt.toISOString()} title={fmtDateTime(e.occurredAt)} className="shrink-0 text-xs text-slate-400 tabular-nums">
          {shortWhen(e.occurredAt, now)}
        </time>
        <ChevronRight aria-hidden className="size-3.5 shrink-0 text-slate-300 transition-transform group-open/line:rotate-90" />
      </summary>
      <div className="pr-2 pb-2.5 pl-6">
        {words && <p className="max-h-96 overflow-y-auto text-sm leading-relaxed break-words whitespace-pre-wrap text-slate-700">{words}</p>}
        {filed.length > 0 && (
          <ul className="text-sm text-slate-600">
            {filed.map((d) => (
              <li key={d.id} className="break-words">
                {retell(d.summary)}
              </li>
            ))}
          </ul>
        )}
        {lead && <Asked lead={lead} />}
        <By entry={e} />
      </div>
    </details>
  );
}

/** The latest few, and the ones before them behind a line that says how many they are. */
function Moments({ moments, show, now }: { moments: StoryMoment<StoryEntry>[]; show: number; now: Date }) {
  // A line that hides one other line saves nothing.
  const first = moments.length <= show + 1 ? moments : moments.slice(0, show);
  const older = moments.slice(first.length);
  const list = (some: StoryMoment<StoryEntry>[]) => (
    <ol>
      {some.map((m) => (
        <li key={m.entry.id}>
          <Moment moment={m} now={now} />
        </li>
      ))}
    </ol>
  );
  return (
    <>
      {list(first)}
      {older.length > 0 && (
        <details className="group/older" data-story>
          <summary className={cx(SUMMARY, 'gap-1.5 px-2 py-1.5 text-xs font-medium text-brand-700')}>
            <ChevronRight aria-hidden className="size-3.5 shrink-0 transition-transform group-open/older:rotate-90" />
            {t('{n} earlier', { n: older.length })}
          </summary>
          {list(older)}
        </details>
      )}
    </>
  );
}

/**
 * The story of an order: how far it has come, a line for each step, newest first. The step it is
 * at is open, with the last few things that happened; the others open with a press.
 * `show`: how many lines of it stand there at once.
 */
export function Timeline({ entries, show = 5 }: { entries: StoryEntry[]; show?: number }) {
  if (entries.length === 0) return <EmptyState title={t('Nothing has happened yet')} />;
  const now = new Date();
  const steps = storySteps(entries);
  // A step that has just begun may have nothing of its own yet: then the one before it is open.
  const latest = steps.findIndex((step) => step.moments.length > 0);
  return (
    <div className="px-3 py-3">
      <ol>
        {steps.map((step, i) => {
          const head = (
            <>
              <span aria-hidden className={cx('size-2.5 shrink-0 rounded-full ring-4 ring-surface', i === 0 ? stageDot(step.stage) : 'bg-slate-300')} />
              <span className={cx('text-sm', i === 0 ? 'font-semibold text-slate-900' : 'font-medium text-slate-600')}>{t(STAGE_LABEL[step.stage])}</span>
              <time dateTime={step.since.toISOString()} title={fmtDateTime(step.since)} className="text-xs text-slate-400">
                {shortWhen(step.since, now)}
              </time>
            </>
          );
          return (
            // Counted from the first one, so that a step stays what it is when the next one comes on top.
            <li key={steps.length - i} className="relative">
              {/* The line the steps hang on, down to the one before. */}
              {i < steps.length - 1 && <span aria-hidden className="absolute top-6 bottom-[-0.5rem] left-[0.8125rem] w-px bg-slate-200" />}
              {step.moments.length === 0 ? (
                <p className="relative flex items-center gap-2.5 px-2 py-1.5">{head}</p>
              ) : (
                <details open={i === latest} className="group/step" data-story={i === latest ? 'latest' : ''}>
                  <summary className={cx(SUMMARY, 'relative gap-2.5 px-2 py-1.5')}>
                    {head}
                    <span className="ml-auto shrink-0 text-xs text-slate-400 tabular-nums">{step.moments.length === 1 ? t('{n} entry', { n: 1 }) : t('{n} entries', { n: step.moments.length })}</span>
                    <ChevronRight aria-hidden className="size-3.5 shrink-0 text-slate-300 transition-transform group-open/step:rotate-90" />
                  </summary>
                  <div className="pb-1 pl-5">
                    <Moments moments={step.moments} show={i === latest ? show : 12} now={now} />
                  </div>
                </details>
              )}
            </li>
          );
        })}
      </ol>
      <Older cut={entries.length >= TIMELINE_LIMIT} />
    </div>
  );
}

/** What happened with a customer on all their orders: a line each, without steps, since every order has its own. */
export function CustomerStory({ entries }: { entries: StoryEntry[] }) {
  if (entries.length === 0) return <EmptyState title={t('Nothing has happened yet')} />;
  return (
    <div className="px-3 py-3">
      <Moments moments={storyMoments(entries)} show={15} now={new Date()} />
      <Older cut={entries.length >= TIMELINE_LIMIT} />
    </div>
  );
}

function Older({ cut }: { cut: boolean }) {
  return cut ? <p className="px-2 pt-2 text-xs text-slate-400">{t('What happened before that is not shown here.')}</p> : null;
}
