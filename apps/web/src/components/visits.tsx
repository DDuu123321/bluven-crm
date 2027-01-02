// Going to a customer's house, drawn the one way wherever it is worked on: on the job, on a request
// of the customer, and on the page after-sales has of an order.
import {
  MOVE_REASONS,
  MOVE_REASON_LABEL,
  VISIT_KIND_LABEL,
  dateOnlyString,
  wishWords,
  type VisitView,
} from '@bluven/core';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { retell, t } from '#i18n';
import { arrangeVisitAction, cancelVisitAction, changeVisitAction, finishVisitAction, keepVisitDayAction, notFinishedAction, reopenVisitAction, visitAgreedAction, visitTaskAction } from '@/app/(app)/visits/actions';
import { fmtDateTime, formatDateOnly } from '@/lib/fmt';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, MENU_ITEM, MENU_ITEM_DANGER, Modal, MoreMenu, SubmitButton } from './client';
import { VisitSheetWindow } from './outside-pages';
import { Badge, Input, Label, Select, Textarea, cx, type ButtonSize, type ButtonVariant, type Tone } from './ui';

/** What the windows of a visit are filled from. */
export interface VisitChoices {
  installers: readonly { id: string; name: string }[];
  /** The equipment at the address, to say which piece a visit is about. */
  devices: readonly { id: string; name: string; serials: readonly string[] }[];
  /** Where the visits go, for the message to the electrician. */
  address: string;
  /** Today, as a field for a day has it. */
  today: string;
}

const deviceWords = (d: { name: string; serials: readonly string[] }): string => (d.serials.length === 1 ? `${d.name} · ${d.serials[0]}` : d.name);

/** The electricians to choose from. One who was switched off since stays a choice where they are booked. */
export function InstallerSelect({ id, name = 'installerId', value, current, installers }: { id: string; name?: string; value: string | null; /** The name of the one who is booked. */ current: string | null; installers: readonly { id: string; name: string }[] }) {
  const gone = value && !installers.some((i) => i.id === value) ? { id: value, name: current ?? '' } : null;
  return (
    <Select id={id} name={name} defaultValue={value ?? ''}>
      <option value="">{t('Not chosen yet')}</option>
      {gone && <option value={gone.id}>{t('{name} (no longer on the list)', { name: gone.name })}</option>}
      {installers.map((i) => (
        <option key={i.id} value={i.id}>
          {i.name}
        </option>
      ))}
    </Select>
  );
}

/** Why a day is moved. Asked where there is a day to move, and not insisted on. */
export function MoveFields({ id, wish }: { id: string; /** Whoever asked for another day: the reason is filled in from it. */ wish?: VisitView['wish'] }) {
  return (
    <details className="group rounded-md bg-slate-50 px-3 py-2 ring-1 ring-slate-200/70 ring-inset" open={!!wish}>
      <summary className="cursor-pointer text-xs font-medium text-slate-600 select-none">{t('Why the day is moved')}</summary>
      <div className="mt-2.5 grid gap-3 pb-1 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-reason`} optional>
            {t('Reason')}
          </Label>
          <Select id={`${id}-reason`} name="moveReason" defaultValue={wish?.by ?? ''}>
            <option value="">{t('Not noted')}</option>
            {MOVE_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(MOVE_REASON_LABEL[r])}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor={`${id}-note`} optional>
            {t('More about it')}
          </Label>
          <Input id={`${id}-note`} name="moveNote" maxLength={500} />
        </div>
      </div>
    </details>
  );
}

/** The fields of a visit: the day, the electrician, what is to be done and which piece it is about. */
function VisitFields({ id, visit, task, deviceId, choices }: { id: string; visit?: VisitView; task?: string; deviceId?: string | null; choices: VisitChoices }) {
  return (
    <>
      <div>
        <Label htmlFor={`${id}-task`}>{t('What is to be done there')}</Label>
        <Textarea id={`${id}-task`} name="task" rows={3} required maxLength={2000} defaultValue={visit?.task ?? task ?? ''} />
        <p className="mt-1 text-xs text-slate-500">{t('The electrician reads this on their page.')}</p>
        <FieldError name="task" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-day`} optional>
            {t('Day')}
          </Label>
          <Input id={`${id}-day`} name="day" type="date" defaultValue={dateOnlyString(visit?.wish?.day ?? visit?.day ?? null)} />
          <FieldError name="day" />
        </div>
        <div>
          <Label htmlFor={`${id}-who`} optional>
            {t('Electrician')}
          </Label>
          <InstallerSelect id={`${id}-who`} value={visit?.installerId ?? null} current={visit?.installer ?? null} installers={choices.installers} />
          <FieldError name="installerId" />
        </div>
      </div>
      {choices.devices.length > 0 && (
        <div>
          <Label htmlFor={`${id}-device`} optional>
            {t('The equipment it is about')}
          </Label>
          <Select id={`${id}-device`} name="deviceId" defaultValue={visit ? (visit.device?.id ?? '') : (deviceId ?? '')}>
            <option value="">{t('None in particular')}</option>
            {choices.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {deviceWords(d)}
              </option>
            ))}
          </Select>
          <FieldError name="deviceId" />
        </div>
      )}
    </>
  );
}

function Foot({ label, pending }: { label: string; pending?: string }) {
  return (
    <>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel={pending}>{label}</SubmitButton>
      </div>
    </>
  );
}

/** Sends somebody to the customer again: for what the installation left open, or for a request. */
export function ArrangeVisit({
  orderId,
  requestId = null,
  deviceId,
  task,
  choices,
  variant,
  size = 'sm',
}: {
  orderId: string;
  /** The request it is for. Without one: to come back for the job. */
  requestId?: string | null;
  deviceId?: string | null;
  task?: string;
  choices: VisitChoices;
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  const id = `visit-new-${requestId ?? orderId}`;
  return (
    <Modal
      trigger={t('Arrange a visit')}
      title={requestId ? t('A visit for this request') : t('Coming back to this job')}
      size={size}
      variant={variant}
      description={t('It goes onto the schedule on its day. The day and the electrician can follow later.')}
    >
      <ActionForm action={arrangeVisitAction.bind(null, orderId, requestId)} className="space-y-4">
        <VisitFields id={id} task={task} deviceId={deviceId} choices={choices} />
        <Foot label={t('Arrange the visit')} pending={t('Saving…')} />
      </ActionForm>
    </Modal>
  );
}

/** What somebody said on their own page about a visit, with what there is to do about it. */
export function SaidOutside({ visit, canChange, children }: { visit: VisitView; canChange: boolean; /** The steps that follow from it on this page, such as moving the day. */ children?: ReactNode }) {
  const { wish, said } = visit;
  if (visit.state !== 'BOOKED' || (!wish && !said)) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-amber-50 px-3.5 py-3 text-sm text-amber-900 ring-1 ring-amber-600/20 ring-inset">
      <div className="min-w-0 flex-1 basis-64">
        {said ? (
          <>
            <p className="font-medium">{said.comeBack ? t('The electrician says: done for now, and somebody has to come back.') : t('The electrician says the work is finished.')}</p>
            <p className="text-xs text-amber-800">{[said.on ? t('On {date}', { date: formatDateOnly(said.on) }) : '', said.note].filter(Boolean).join(' · ')}</p>
          </>
        ) : (
          <>
            <p className="font-medium">{wish!.by === 'CUSTOMER' ? t('The customer asks for another day') : t('The electrician asks for another day')}</p>
            <p className="text-xs text-amber-800">{retell(wishWords(wish!))}</p>
          </>
        )}
      </div>
      {canChange && (
        <div className="flex flex-wrap items-center gap-2">
          {children}
          {said ? (
            <ActionButton action={notFinishedAction.bind(null, visit.id)} size="sm" confirm={t('Is the work not finished after all? What the electrician said is taken back, and their page asks again.')}>
              {t('Not finished after all')}
            </ActionButton>
          ) : (
            <ActionButton action={keepVisitDayAction.bind(null, visit.id)} size="sm" confirm={t('Keep the day as it is? Let whoever asked know: this only takes the wish off the list.')}>
              {t('The day stays')}
            </ActionButton>
          )}
        </div>
      )}
    </div>
  );
}

/** The days a visit was moved from, folded away. */
export function VisitMoves({ moves }: { moves: VisitView['moves'] }) {
  if (moves.length === 0) return null;
  return (
    <details className="text-xs text-slate-500">
      <summary className="cursor-pointer select-none hover:text-slate-700">{moves.length === 1 ? t('Moved once') : t('Moved {n} times', { n: moves.length })}</summary>
      <ul className="mt-1 space-y-0.5 border-l border-slate-200 pl-3">
        {moves.map((m) => (
          <li key={m.id}>
            {m.to ? t('{from} to {until}', { from: formatDateOnly(m.from), until: formatDateOnly(m.to) }) : t('{date} given up', { date: formatDateOnly(m.from) })}
            {(m.reason || m.note) && ` · ${[m.reason ? t(MOVE_REASON_LABEL[m.reason]) : '', m.note].filter(Boolean).join(t(', '))}`}
            <span className="text-slate-400"> · {m.by ? t('{name}, {date}', { name: m.by, date: fmtDateTime(m.at) }) : fmtDateTime(m.at)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** What the electrician is to know for the installation itself. Further visits say it in what is to be done. */
export function NoteForElectrician({ visit, triggerClassName }: { visit: VisitView; triggerClassName?: string }) {
  return (
    <Modal trigger={visit.task ? t('Change the note for the electrician') : t('A note for the electrician')} title={t('A note for the electrician')} size="sm" variant="secondary" triggerClassName={triggerClassName} description={t('They read it on their page, with the address, the goods and the papers. The customer does not see it.')}>
      <ActionForm key={visit.task} action={visitTaskAction.bind(null, visit.id)} className="space-y-4">
        <div>
          <Label htmlFor={`note-${visit.id}`}>{t('What they should know')}</Label>
          <Textarea id={`note-${visit.id}`} name="task" rows={4} maxLength={2000} defaultValue={visit.task} placeholder={t('For example where the battery goes, or what was agreed with the customer on site')} />
          <FieldError name="task" />
        </div>
        <Foot label={t('Save')} pending={t('Saving…')} />
      </ActionForm>
    </Modal>
  );
}

function badgeOf(v: VisitView): { tone: Tone; words: string } {
  if (v.state === 'DONE') return { tone: 'green', words: v.doneOn ? t('Done on {date}', { date: formatDateOnly(v.doneOn) }) : t('Done|a visit') };
  if (v.state === 'CANCELLED') return { tone: 'slate', words: t('Called off') };
  if (!v.day) return { tone: 'amber', words: t('No day yet') };
  return v.agreedAt ? { tone: 'green', words: v.agreedOnPage ? t('Agreed by the customer on their page') : t('Agreed with the customer') } : { tone: 'amber', words: t('Not agreed with the customer yet') };
}

/** What a visit is, for whoever only reads it. */
function VisitWords({ visit: v, about }: { visit: VisitView; about: boolean }) {
  const open = v.state === 'BOOKED';
  const pressing = v.step && v.step.state !== 'WAITING';
  const badge = badgeOf(v);
  return (
    <div className="min-w-0 flex-1 basis-64">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-900">
        {about && <span className="font-medium">{t(VISIT_KIND_LABEL[v.kind])}</span>}
        {open && v.day && <span className={about ? 'text-slate-700' : 'font-medium'}>{formatDateOnly(v.day)}</span>}
        {v.installer && <span className="text-slate-600">{v.installer}</span>}
        <Badge tone={badge.tone}>{badge.words}</Badge>
        {open && v.takenAt && <Badge tone="blue">{t('The electrician comes')}</Badge>}
        {about && v.request && (
          <Link href={`/support/${v.request.id}`} className="text-xs font-medium text-brand-700 hover:underline">
            {v.request.requestNo}
          </Link>
        )}
      </p>
      {v.task && <p className={cx('mt-1 text-sm whitespace-pre-wrap', open ? 'text-slate-700' : 'text-slate-500')}>{v.task}</p>}
      {v.device && <p className="mt-0.5 text-xs text-slate-500">{deviceWords(v.device)}</p>}
      {v.outcome && <p className="mt-1 text-sm whitespace-pre-wrap text-slate-800">{v.state === 'CANCELLED' ? t('Called off: {why}', { why: v.outcome }) : v.outcome}</p>}
      {pressing && !v.wish && !v.said && <p className={cx('mt-1 text-xs font-medium', v.step!.state === 'URGENT' ? 'text-red-700' : 'text-amber-800')}>{t(v.step!.title)}</p>}
      <div className="mt-1 empty:hidden">
        <VisitMoves moves={v.moves} />
      </div>
    </div>
  );
}

/** One visit: its day and who goes, what it is for, what is to do about it, and the steps. */
function VisitRow({ visit: v, choices, about }: { visit: VisitView; choices: VisitChoices; about: boolean }) {
  const open = v.state === 'BOOKED';
  const id = `visit-${v.id}`;
  const pressing = v.step && v.step.state !== 'WAITING';
  const came = open && !!v.day && (!!v.said || dateOnlyString(v.day) <= choices.today);
  const change = (
    <Modal trigger={v.day ? t('Move or change') : t('Set the day')} title={t(VISIT_KIND_LABEL[v.kind])} size="sm" variant={pressing && !came ? 'primary' : 'secondary'} description={v.agreedAt ? t('A day that moves has to be agreed with the customer again.') : undefined}>
      <ActionForm key={`${dateOnlyString(v.day)}-${v.installerId ?? ''}-${v.task}-${v.device?.id ?? ''}`} action={changeVisitAction.bind(null, v.id)} className="space-y-4">
        <VisitFields id={id} visit={v} choices={choices} />
        {v.day && <MoveFields id={id} wish={v.wish} />}
        <Foot label={t('Save')} pending={t('Saving…')} />
      </ActionForm>
    </Modal>
  );
  const result = (
    <Modal trigger={t('What came of it')} title={t('What came of the visit')} size="sm" variant={came ? 'primary' : 'secondary'}>
      <ActionForm action={finishVisitAction.bind(null, v.id)} className="space-y-4">
        <div>
          <Label htmlFor={`${id}-done`}>{t('It was on')}</Label>
          <Input id={`${id}-done`} name="doneOn" type="date" required max={choices.today} defaultValue={dateOnlyString(v.said?.on ?? v.day) <= choices.today ? dateOnlyString(v.said?.on ?? v.day) : choices.today} />
          <FieldError name="doneOn" />
        </div>
        <div>
          <Label htmlFor={`${id}-outcome`}>{t('What was found and done')}</Label>
          <Textarea id={`${id}-outcome`} name="outcome" rows={3} required maxLength={2000} defaultValue={v.said?.note ?? ''} />
          <FieldError name="outcome" />
        </div>
        <div>
          <Label htmlFor={`${id}-back`} optional>
            {t('What somebody has to come back for')}
          </Label>
          <Textarea id={`${id}-back`} name="comeBack" rows={2} maxLength={2000} />
          <p className="mt-1 text-xs text-slate-500">{t('Filled in, another visit goes onto the list for it, still without a day.')}</p>
          <FieldError name="comeBack" />
        </div>
        <Foot label={t('Save')} pending={t('Saving…')} />
      </ActionForm>
    </Modal>
  );
  return (
    <li id={id} className="px-3.5 py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <VisitWords visit={v} about={about} />
        <div className="flex flex-wrap items-center gap-2">
          {open && came && result}
          {open && !v.wish && change}
          {open && !v.agreedAt && v.day && !came && !v.wish && (
            <ActionButton action={visitAgreedAction.bind(null, v.id, 'yes')} size="sm">
              {t('The customer agreed')}
            </ActionButton>
          )}
          {open && !came && <VisitSheetWindow visit={v} address={choices.address} size="sm" />}
          <MoreMenu label={t('More on this visit')} quiet>
            {open && came && <VisitSheetWindow visit={v} address={choices.address} triggerClassName={MENU_ITEM} />}
            {open && v.agreedAt && (
              <ActionButton inMenu action={visitAgreedAction.bind(null, v.id, 'no')} confirm={t('Has the customer not agreed to the day after all?')}>
                {t('Not agreed after all')}
              </ActionButton>
            )}
            {open && (
              <Modal trigger={t('Call it off')} title={t('Call this visit off')} triggerClassName={MENU_ITEM_DANGER} description={t('It stays on record with the reason. Let the customer and the electrician know yourself: nothing is sent.')}>
                <ActionForm action={cancelVisitAction.bind(null, v.id)} className="space-y-4">
                  <div>
                    <Label htmlFor={`${id}-why`}>{t('Why')}</Label>
                    <Textarea id={`${id}-why`} name="why" rows={2} required maxLength={2000} />
                    <FieldError name="why" />
                  </div>
                  <Foot label={t('Call it off')} />
                </ActionForm>
              </Modal>
            )}
            {!open && (
              <ActionButton inMenu action={reopenVisitAction.bind(null, v.id)} confirm={v.state === 'DONE' ? t('Open this visit again? What came of it is taken off.') : t('Take it back that this visit was called off?')}>
                {t('Open it again')}
              </ActionButton>
            )}
          </MoreMenu>
        </div>
      </div>
      {open && (v.wish || v.said) && (
        <div className="mt-2.5">
          <SaidOutside visit={v} canChange>
            {v.wish && change}
          </SaidOutside>
        </div>
      )}
    </li>
  );
}

/** The visits besides the installation, those that are still to come first. Without `choices` they are there to read. */
export function VisitList({ visits, choices, about = true, changes = () => true }: { visits: readonly VisitView[]; choices?: VisitChoices; /** Say of each what kind it is. */ about?: boolean; /** Which of them the reader may change, where it is not all of them. */ changes?: (visit: VisitView) => boolean }) {
  const sorted = [...visits].sort((a, b) => Number(a.state !== 'BOOKED') - Number(b.state !== 'BOOKED') || (b.doneOn ?? b.day ?? b.createdAt).getTime() - (a.doneOn ?? a.day ?? a.createdAt).getTime());
  return (
    <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200/70 ring-inset">
      {sorted.map((v) =>
        choices && changes(v) ? (
          <VisitRow key={v.id} visit={v} choices={choices} about={about} />
        ) : (
          <li key={v.id} className="px-3.5 py-3">
            <VisitWords visit={v} about={about} />
          </li>
        ),
      )}
    </ul>
  );
}
