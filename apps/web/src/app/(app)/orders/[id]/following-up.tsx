// Between opening the job and the deposit, on the card at the top of an order: what is next with
// the customer and on which day, and one press for how it went. The count, the step and the next
// day follow from the press, or from a call or a letter that is on the timeline.
import {
  STAGE_HINT,
  dateOnlyString,
  decidesAfterToday,
  followUpTitle,
  usualNextDay,
  type DesignWork,
  type FollowUp,
  type FollowUpLimits,
  type LastFollowUp,
} from '@bluven/core';
import { retell, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, MENU_ITEM, MENU_ITEM_DANGER, Modal, MoreMenu, SubmitButton } from '@/components/client';
import { Input, Label, LinkButton, Textarea, cx } from '@/components/ui';
import { fmtDateTime, formatDateOnly, formatDayMonth, sentenceGap, sentences } from '@/lib/fmt';
import { changedProposalSentAction, followUpAction, followUpFormAction, intentAction, moveFollowUpAction, undoFollowUpAction } from './actions';
import { NextStep } from './next-step';
import { HoldForm, LostForm } from './set-aside';

const TILE = 'flex h-full w-full flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left transition-[background-color,border-color,box-shadow] duration-150 disabled:cursor-not-allowed disabled:opacity-50';
const PLAIN = cx(TILE, 'border border-slate-200 bg-surface shadow-xs hover:border-slate-300 hover:bg-slate-50');
const PRIMARY = cx(TILE, 'border border-transparent bg-brand-600 text-white shadow-button hover:bg-brand-hover');

/** What a press says, and under it what follows from it. */
function Says({ what, then, primary }: { what: string; then: string; primary?: boolean }) {
  return (
    <>
      <span className={cx('text-sm font-medium', !primary && 'text-slate-900')}>{what}</span>
      <span className={cx('text-xs', primary ? 'text-white/80' : 'text-slate-500')}>{then}</span>
    </>
  );
}

/** What is next with the customer, and when. */
function headline(f: FollowUp): string {
  const what = retell(followUpTitle(f));
  if (f.heard) return t('{what} now.', { what });
  if (f.next === 'DECIDE') {
    if (!f.due) return t('From {date} it is for you to decide: go on, put it on hold or give it up.', { date: formatDateOnly(f.on) });
    return f.tries === 1 ? t('Followed up once without a result.') : t('Followed up {n} times without a result.', { n: f.tries });
  }
  if (f.past) return t('{what}: was due on {date}.', { what, date: formatDateOnly(f.on) });
  return f.due ? t('{what} today.', { what }) : t('{what} on {date}.', { what, date: formatDateOnly(f.on) });
}

/** What the person is to do about it here. */
function hint(f: FollowUp): string {
  if (f.heard) return t('Once your letter or your call is on record this is settled. If it needs no answer, set the day of the next contact.');
  if (f.next === 'DECIDE' && f.due) return t('Go on, put it on hold or give it up: that is for you to decide.');
  const press = t('Press how it went once you have been in touch: the day of the next contact sets itself.');
  return f.step === 'FOLLOW_UP' ? sentences(t(STAGE_HINT.FOLLOW_UP), press) : press;
}

/** The day to be in touch again, as far ahead as the rules allow. */
function NextContact({ id, days, value }: { id: string; days: { tomorrow: string; last: string }; value?: Date }) {
  return (
    <div>
      <Label htmlFor={id}>{t('Next contact')}</Label>
      <Input id={id} name="nextOn" type="date" required defaultValue={value && dateOnlyString(value)} min={days.tomorrow} max={days.last} className="max-w-48" />
      <p className="mt-1 text-xs text-slate-500">{t('To wait for longer, put the order on hold: it comes back by itself.')}</p>
      <FieldError name="nextOn" />
    </div>
  );
}

function Note({ id, label }: { id: string; label: string }) {
  return (
    <div>
      <Label htmlFor={id} optional>
        {label}
      </Label>
      <Textarea id={id} name="note" rows={3} maxLength={2000} />
      <FieldError name="note" />
    </div>
  );
}

function FormFoot() {
  return (
    <>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton>{t('Save')}</SubmitButton>
      </div>
    </>
  );
}

/** What was said last, for whoever pressed the wrong one. */
function SaidLast({ orderId, last }: { orderId: string; last: LastFollowUp | null }) {
  if (!last) return null;
  return (
    <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-slate-500">
      <span className="min-w-0 break-words">
        {t('Recorded last:')} {retell(last.summary)}
        {last.by && ` · ${last.by}`} · {fmtDateTime(last.at)}
      </span>
      <ActionButton action={undoFollowUpAction.bind(null, orderId, last.id)} variant="link" saysOnPage>
        {t('Take it back')}
      </ActionButton>
    </div>
  );
}

interface FollowingUpProps {
  orderId: string;
  followUp: FollowUp;
  last: LastFollowUp | null;
  limits: FollowUpLimits;
  /** Today where the business is, tomorrow, and the last day the next contact can be put on. */
  days: { today: Date; tomorrow: string; last: string };
  /** The version of the proposal that would be made next. */
  nextVersion: number;
  lostReasons: readonly { id: string; label: string }[];
}

/** What the customer wants changed, which takes the order back to the design. */
function ChangesForm({ orderId }: { orderId: string }) {
  return (
    <ActionForm action={followUpFormAction.bind(null, orderId, 'CHANGES')} className="space-y-4">
      <Note id="changes-note" label={t('What is to be changed')} />
      <FormFoot />
    </ActionForm>
  );
}

/** When the deposit is asked about next. */
function askingWords(f: FollowUp): string {
  if (f.next === 'DECIDE' && f.due) return f.tries === 1 ? t('Asked about it once. Go on, put the order on hold or give it up: that is for you to decide.') : t('Asked about it {n} times. Go on, put the order on hold or give it up: that is for you to decide.', { n: f.tries });
  if (f.due) return t('Ask about it today if it has not come.');
  return t('Ask about it on {date} if it has not come.', { date: formatDateOnly(f.on) });
}

/**
 * The customer said yes, or sent the signed copy: nothing is left to find out, only the deposit to
 * come. So the card has that one step, and whatever else may happen is in a small menu.
 */
export function DepositDue({ orderId, followUp: f, last, limits, days, nextVersion, lostReasons }: FollowingUpProps) {
  const base = `/orders/${orderId}`;
  const usual = usualNextDay(days.today, limits);
  const date = formatDayMonth(usual);
  const letter = f.heard?.by === 'letter';
  return (
    <NextStep>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="max-w-3xl min-w-0 flex-1 basis-72 text-sm">
          <p className="text-slate-700">
            <span className="font-medium text-slate-900">{f.acceptedOn ? t('The customer said yes on {date}.', { date: formatDateOnly(f.acceptedOn) }) : t('The customer said yes.')}</span>
            {sentenceGap()}
            {t('Record the deposit with its proof once it is paid. Then the order can go to operations.')}
          </p>
          <p className={cx('mt-0.5 text-xs', f.past && !f.heard ? 'font-medium text-red-700' : 'text-slate-500')}>
            {f.heard ? (letter ? t('They wrote on {date}, and nobody has answered yet.', { date: formatDateOnly(f.heard.on) }) : t('They rang on {date}, and nobody has called back yet.', { date: formatDateOnly(f.heard.on) })) : askingWords(f)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {letter && <LinkButton href={`${base}?tab=email`}>{t('Read and answer')}</LinkButton>}
          <LinkButton href={`${base}?tab=deal#deposit`} variant="primary">
            {t('Record the deposit')}
          </LinkButton>
          <MoreMenu quiet label={t('Something else happened')}>
            {f.next === 'DECIDE' ? (
              <ActionButton inMenu action={followUpAction.bind(null, orderId, 'GO_ON')}>
                {t('Keep asking')}
              </ActionButton>
            ) : (
              <ActionButton inMenu action={followUpAction.bind(null, orderId, 'NO_ANSWER')}>
                {t('Asked, not paid yet: again on {date}', { date })}
              </ActionButton>
            )}
            <Modal trigger={f.heard ? t('No answer needed') : t('Ask on another day')} title={t('When to be in touch next')} triggerClassName={MENU_ITEM}>
              <ActionForm action={moveFollowUpAction.bind(null, orderId)} className="space-y-4">
                <NextContact id="move-on" days={days} value={f.heard ? usual : undefined} />
                <FormFoot />
              </ActionForm>
            </Modal>
            <Modal trigger={t('They want changes after all')} triggerClassName={MENU_ITEM} title={t('The customer wants changes')} description={t('The order goes back to the design, for version {n}. What you write here stays in view there.', { n: nextVersion })}>
              <ChangesForm orderId={orderId} />
            </Modal>
            <Modal trigger={t('Not now, later')} triggerClassName={MENU_ITEM} title={t('Put this order on hold')} description={t('For a customer who asks to be contacted later. Idle reminders pause until the date you set.')}>
              <HoldForm orderId={orderId} id="later" tomorrow={days.tomorrow} />
            </Modal>
            <Modal trigger={t('Not going ahead')} triggerClassName={MENU_ITEM_DANGER} title={t('Mark this order as lost')}>
              <LostForm orderId={orderId} id="ended" reasons={lostReasons} />
            </Modal>
          </MoreMenu>
        </div>
      </div>
      <SaidLast orderId={orderId} last={last} />
    </NextStep>
  );
}

export function FollowingUp({ orderId, followUp: f, last, limits, days, nextVersion, lostReasons }: FollowingUpProps) {
  const base = `/orders/${orderId}`;
  const proposed = f.step === 'PROPOSAL_SENT';
  const usual = usualNextDay(days.today, limits);
  const date = formatDayMonth(usual);
  const decides = decidesAfterToday(f);
  /** A letter that waits is read first: that is the one thing to do, and how it went comes after it. */
  const letter = f.heard?.by === 'letter';
  return (
    <NextStep>
      <div className={cx('flex flex-wrap justify-between gap-x-6 gap-y-1', letter ? 'items-center' : 'items-baseline')}>
        <p className="max-w-3xl min-w-0 flex-1 basis-72 text-sm text-slate-700">
          <span className={cx('font-medium', f.past && !f.heard ? 'text-red-700' : 'text-slate-900')}>{headline(f)}</span>
          {sentenceGap()}
          {hint(f)}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <Modal trigger={f.heard ? t('No answer needed') : t('Another day')} title={t('When to be in touch next')} variant="link">
            <ActionForm action={moveFollowUpAction.bind(null, orderId)} className="space-y-4">
              <NextContact id="move-on" days={days} value={f.heard ? usual : undefined} />
              <FormFoot />
            </ActionForm>
          </Modal>
          {letter && (
            <LinkButton href={`${base}?tab=email`} variant="primary" size="sm">
              {t('Read and answer')}
            </LinkButton>
          )}
        </div>
      </div>
      <div role="group" aria-label={t('How it went')} className={cx('mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3', proposed ? 'xl:grid-cols-6' : 'xl:grid-cols-5')}>
        {f.next === 'DECIDE' ? (
          <ActionButton action={followUpAction.bind(null, orderId, 'GO_ON')} triggerClassName={PLAIN}>
            <Says what={t('Keep following up')} then={limits.decideAfter === 1 ? t('Decide again after one more') : t('Decide again after {n} more', { n: limits.decideAfter })} />
          </ActionButton>
        ) : (
          <ActionButton action={followUpAction.bind(null, orderId, 'NO_ANSWER')} triggerClassName={PLAIN}>
            <Says what={t('Could not reach them')} then={decides ? t('Yours to decide on {date}', { date }) : t('Again on {date}', { date })} />
          </ActionButton>
        )}
        {proposed ? (
          <Modal trigger={<Says what={t('Still thinking|result')} then={decides ? t('Yours to decide on {date}, or another day', { date }) : t('Again on {date}, or another day', { date })} />} triggerClassName={PLAIN} title={t('The customer is still thinking')}>
            <ActionForm action={followUpFormAction.bind(null, orderId, 'THINKING')} className="space-y-4">
              <Note id="thinking-note" label={t('What they said')} />
              <NextContact id="thinking-on" days={days} value={usual} />
              <FormFoot />
            </ActionForm>
          </Modal>
        ) : (
          <Modal trigger={<Says what={t('Spoke, will talk again')} then={t('Again on {date}, or another day', { date })} />} triggerClassName={PLAIN} title={t('You spoke with the customer')}>
            <ActionForm action={followUpFormAction.bind(null, orderId, 'TALKED')} className="space-y-4">
              <Note id="talked-note" label={t('What they said')} />
              <NextContact id="talked-on" days={days} value={usual} />
              <FormFoot />
            </ActionForm>
          </Modal>
        )}
        {proposed && (
          <Modal
            trigger={<Says what={t('Wants changes')} then={t('Back to the design: version {n}', { n: nextVersion })} />}
            triggerClassName={PLAIN}
            title={t('The customer wants changes')}
            description={t('The order goes back to the design. What you write here stays in view there.')}
          >
            <ChangesForm orderId={orderId} />
          </Modal>
        )}
        <Modal trigger={<Says what={t('Not now, later')} then={t('On hold: it comes back by itself')} />} triggerClassName={PLAIN} title={t('Put this order on hold')} description={t('For a customer who asks to be contacted later. Idle reminders pause until the date you set.')}>
          <HoldForm orderId={orderId} id="later" tomorrow={days.tomorrow} />
        </Modal>
        <Modal trigger={<Says what={t('Not going ahead')} then={t('Lost: choose the reason')} />} triggerClassName={PLAIN} title={t('Mark this order as lost')}>
          <LostForm orderId={orderId} id="ended" reasons={lostReasons} />
        </Modal>
        {!proposed ? (
          <ActionButton action={intentAction.bind(null, orderId, 'DESIGN')} triggerClassName={letter ? PLAIN : PRIMARY}>
            <Says what={t('The customer wants a proposal')} then={t('On to the design')} primary={!letter} />
          </ActionButton>
        ) : (
          <ActionButton action={followUpAction.bind(null, orderId, 'AGREED')} triggerClassName={letter ? PLAIN : PRIMARY}>
            <Says what={t('Said yes')} then={t('Record the deposit')} primary={!letter} />
          </ActionButton>
        )}
      </div>
      <SaidLast orderId={orderId} last={last} />
    </NextStep>
  );
}

/** What is being made for the customer: the first proposal, or the next version of one they want changed. */
function designing(design: DesignWork): string {
  if (!design.again) return design.onRecord ? t('The proposal is on record and has not gone to the customer yet. Send it, or mark it as sent.') : t(STAGE_HINT.DESIGN);
  if (design.onRecord) return t('Version {n} is on record and has not gone to the customer yet. Send it, or mark it as sent.', { n: design.version });
  return t('The customer wants changes. Change the design in Pylon and send them version {n}.', { n: design.version });
}

export function Designing({ orderId, design, last, quoted }: { orderId: string; design: DesignWork; last: LastFollowUp | null; /** A proposal went out before: the customer is not asked anew whether they want one. */ quoted: boolean }) {
  return (
    <NextStep>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="max-w-3xl min-w-0 flex-1 basis-72 text-sm text-slate-800">
          <p>{designing(design)}</p>
          {design.asked && last?.note && <p className="mt-1 break-words whitespace-pre-wrap text-slate-600">{t('What is to be changed: {note}', { note: last.note })}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/orders/${orderId}?tab=deal`} variant="primary">
            {t('Design and proposal')}
          </LinkButton>
          {design.again && !design.onRecord && (
            <ActionButton action={changedProposalSentAction.bind(null, orderId)} confirm={t('Has the changed proposal gone to the customer? It is recorded as version {n}, with the size and price of the last one.', { n: design.version })}>
              {t('The changed proposal is sent')}
            </ActionButton>
          )}
          {!quoted && <ActionButton action={intentAction.bind(null, orderId, 'FOLLOW_UP')}>{t('Back to qualifying')}</ActionButton>}
        </div>
      </div>
      <SaidLast orderId={orderId} last={last} />
    </NextStep>
  );
}
