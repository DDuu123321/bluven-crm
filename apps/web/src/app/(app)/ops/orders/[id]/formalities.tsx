import {
  CA_STATUS_LABEL,
  FORMALITY_KINDS,
  FORMALITY_KIND_LABEL,
  FORMALITY_STATES,
  FORMALITY_STATE_LABEL,
  STC_PLATFORM_LABEL,
  dateOnlyString,
  networksIn,
  type FormalityState,
  type FormalityView,
  type JobTrackKey,
  type OperationsView,
  type StcPlatform,
  type TrackLight,
} from '@bluven/core';
import type { ReactNode } from 'react';
import { retell, t } from '#i18n';
import { ActionButton, ActionForm, FieldError, MENU_ITEM, Modal, MoreMenu } from '@/components/client';
import { FormalityBadge, Light, formalityWords } from '@/components/job-lines';
import { Badge, Card, CardHeader, Input, Label, LinkButton, Select, Table, Td, Textarea, cx, type ButtonVariant } from '@/components/ui';
import { fmtDate, formatDateOnly } from '@/lib/fmt';
import { addFormalityAction, removeFormalityAction, updateFormalityAction } from '../actions';
import type { OpsOrder } from './order';
import { ConnectionWindow, PlatformWindow, SaveRow } from './windows';

const DASH = <span className="text-slate-300">–</span>;

/**
 * Everything a job has to settle with somebody outside, in one table: what every job has, and what
 * this one needs besides. Who it is with, under which number, how it stands, and the days.
 */
export function FormalitiesTab({ o, view, base }: { o: OpsOrder; view: OperationsView; base: string }) {
  const { job, connection, rebate, balance } = view;
  const canChange = o.active && view.tracks.length > 0;
  const installed = !!view.jobDoneAt;
  const light = (key: JobTrackKey): TrackLight => (canChange ? view.tracks : view.restTracks).find((tr) => tr.key === key)!.light;
  const days = o.settings.waits.formality;
  return (
    <Card id="formalities" className="overflow-hidden">
      <CardHeader
        title={t('Everything settled with others')}
        description={t('The network, the certificate platform, the authorities. The application is made with them: here you note how it stands.')}
        actions={
          canChange ? (
            <Modal trigger={t('Add a formality')} title={t('Add a formality')} size="sm" description={t('For what this job needs besides what every job has, such as an electrical work request or a new meter.')}>
              <ActionForm action={addFormalityAction.bind(null, o.order.id)} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="formality-new-kind">{t('What it is')}</Label>
                    <Select id="formality-new-kind" name="kind" defaultValue="EWR">
                      {FORMALITY_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {t(FORMALITY_KIND_LABEL[k])}
                        </option>
                      ))}
                    </Select>
                    <FieldError name="kind" />
                  </div>
                  <div>
                    <Label htmlFor="formality-new-title" optional>
                      {t('Its own name')}
                    </Label>
                    <Input id="formality-new-title" name="title" maxLength={120} placeholder={t('Needed for “Something else”')} />
                    <FieldError name="title" />
                  </div>
                </div>
                <Fields id="formality-new" state="TODO" o={o} days={days} />
                <SaveRow label={t('Add|a formality')} />
              </ActionForm>
            </Modal>
          ) : undefined
        }
      />
      <Table head={[t('What'), t('With'), t('Their number'), t('How it stands'), t('Applied on'), t('Settled on'), '']}>
        <Row
          light={light('ca')}
          name={t('Connection approval')}
          party={connection.party}
          number={job.caReference}
          stands={<Badge tone={job.caStatus === 'APPROVED' ? 'green' : job.caStatus === 'APPLIED' ? 'blue' : job.caStatus === 'NOT_REQUIRED' ? 'slate' : 'amber'}>{t(CA_STATUS_LABEL[job.caStatus as keyof typeof CA_STATUS_LABEL])}</Badge>}
          due={job.caStatus === 'APPLIED' ? connection.by : null}
          late={light('ca') === 'LATE'}
          applied={connection.appliedAt ? fmtDate(connection.appliedAt) : null}
          settled={connection.approvedOn ? formatDateOnly(connection.approvedOn) : null}
        >
          {canChange && <ConnectionWindow o={o} view={view} trigger={light('ca') === 'DONE' ? t('Change') : t('Update')} />}
        </Row>
        <Row
          light={light('stc')}
          name={t('Platform for the certificates')}
          party={job.stcPlatform ? t(STC_PLATFORM_LABEL[job.stcPlatform as StcPlatform]) : ''}
          number={job.stcReference}
          stands={job.stcPlatform ? <Badge tone="green">{t('Assigned|platform')}</Badge> : <Badge tone="amber">{t('Not assigned yet')}</Badge>}
        >
          {canChange && <PlatformWindow o={o} view={view} trigger={job.stcPlatform ? t('Change') : t('Record the platform')} />}
        </Row>
        {view.formalities.map((f) => (
          <Row
            key={f.id}
            light={lightOf(f)}
            name={formalityWords(f)}
            under={[f.title ? t(FORMALITY_KIND_LABEL[f.kind]) : '', f.note].filter(Boolean).join(' · ')}
            party={f.party}
            number={f.reference}
            stands={<FormalityBadge state={f.state} />}
            due={f.by}
            late={f.step?.state === 'URGENT'}
            applied={f.appliedOn ? formatDateOnly(f.appliedOn) : null}
            settled={f.doneOn ? formatDateOnly(f.doneOn) : null}
          >
            {canChange && <Steps o={o} f={f} days={days} />}
          </Row>
        ))}
        {rebate.applies && (
          <Row
            light={light('rebate')}
            name={t('Rebate')}
            party={installed && job.stcPlatform ? t(STC_PLATFORM_LABEL[job.stcPlatform as StcPlatform]) : ''}
            number=""
            stands={
              rebate.receivedAt ? (
                <Badge tone="green">{t('Received')}</Badge>
              ) : rebate.appliedAt ? (
                <Badge tone="blue">{t('Applied for')}</Badge>
              ) : installed ? (
                <Badge tone="amber">{t('Not applied for yet')}</Badge>
              ) : (
                <span className="text-slate-500">{t('After the installation')}</span>
              )
            }
            late={light('rebate') === 'LATE'}
            applied={rebate.appliedAt ? fmtDate(rebate.appliedAt) : null}
            settled={rebate.receivedAt ? fmtDate(rebate.receivedAt) : null}
          >
            {installed && (
              <LinkButton href={`${base}#job-item-rebate`} size="sm">
                {t('Open')}
              </LinkButton>
            )}
          </Row>
        )}
        <Row
          light={light('certificate')}
          name={t('Certificate of compliance')}
          party={installed ? (view.visits.find((v) => v.kind === 'INSTALL')?.installer ?? '') : ''}
          number=""
          stands={balance.certificateOnFile ? <Badge tone="green">{t('On file')}</Badge> : installed ? <Badge tone="amber">{t('Not filed yet')}</Badge> : <span className="text-slate-500">{t('After the installation')}</span>}
          late={light('certificate') === 'LATE'}
        >
          {installed && (
            <LinkButton href={`${base}?tab=documents#folder-compliance_certificate`} size="sm">
              {balance.certificateOnFile ? t('Open the folder') : t('File it')}
            </LinkButton>
          )}
        </Row>
      </Table>
    </Card>
  );
}

function Row({
  light,
  name,
  under,
  party,
  number,
  stands,
  due,
  late,
  applied,
  settled,
  children,
}: {
  light: TrackLight;
  name: string;
  under?: string;
  party: string;
  number: string;
  stands: ReactNode;
  /** The day it should have come through by. */
  due?: Date | null;
  late?: boolean;
  applied?: string | null;
  settled?: string | null;
  children?: ReactNode;
}) {
  return (
    <tr className="border-b border-slate-100 last:border-0">
      <Td>
        <span className="flex items-start gap-2.5">
          <Light light={light} />
          <span className="min-w-0 pt-0.5">
            <span className="block font-medium text-slate-900">{name}</span>
            {under && <span className="block max-w-72 text-xs whitespace-pre-wrap text-slate-500">{under}</span>}
          </span>
        </span>
      </Td>
      <Td>{party || DASH}</Td>
      <Td>{number || DASH}</Td>
      <Td>
        {stands}
        {due && <span className={cx('mt-1 block text-xs', late ? 'font-medium text-red-700' : 'text-slate-500')}>{late ? t('Was expected by {date}', { date: formatDateOnly(due) }) : t('Expected by {date}', { date: formatDateOnly(due) })}</span>}
      </Td>
      <Td className="whitespace-nowrap">{applied ?? DASH}</Td>
      <Td className="whitespace-nowrap">{settled ?? DASH}</Td>
      <Td>
        <span className="flex items-center justify-end gap-1">{children}</span>
      </Td>
    </tr>
  );
}

const lightOf = (f: FormalityView): TrackLight => (f.step === null ? 'DONE' : f.step.state === 'URGENT' ? 'LATE' : f.step.state);

/** What one is with, how it stands and since when. */
function Fields({ id, f, state, o, days }: { id: string; f?: FormalityView; /** What the window opens with: how it stands, or the step its button names. */ state: FormalityState; o: OpsOrder; /** The working days the settings give it. */ days: number }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-state`}>{t('How it stands')}</Label>
          <Select id={`${id}-state`} name="state" defaultValue={state}>
            {FORMALITY_STATES.map((s) => (
              <option key={s} value={s}>
                {t(FORMALITY_STATE_LABEL[s])}
              </option>
            ))}
          </Select>
          <FieldError name="state" />
        </div>
        <div>
          <Label htmlFor={`${id}-party`} optional>
            {t('With')}
          </Label>
          <Input id={`${id}-party`} name="party" maxLength={120} list={`${id}-parties`} autoComplete="off" defaultValue={f?.party ?? ''} placeholder={t('A network, an authority')} />
          <datalist id={`${id}-parties`}>
            {networksIn(o.order.property.state).map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <FieldError name="party" />
        </div>
        <div>
          <Label htmlFor={`${id}-applied`} optional>
            {t('Applied on')}
          </Label>
          <Input id={`${id}-applied`} name="appliedOn" type="date" max={o.today} defaultValue={dateOnlyString(f?.appliedOn ?? null)} />
          <FieldError name="appliedOn" />
        </div>
        <div>
          <Label htmlFor={`${id}-done`} optional>
            {t('Settled on')}
          </Label>
          <Input id={`${id}-done`} name="doneOn" type="date" max={o.today} defaultValue={dateOnlyString(f?.doneOn ?? null)} />
          <FieldError name="doneOn" />
        </div>
      </div>
      <p className="text-xs text-slate-500">{t('A day left empty is today.')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-reference`} optional>
            {t('Their number')}
          </Label>
          <Input id={`${id}-reference`} name="reference" maxLength={100} defaultValue={f?.reference ?? ''} />
          <FieldError name="reference" />
        </div>
        <div>
          <Label htmlFor={`${id}-wait`} optional>
            {t('Working days it may take')}
          </Label>
          <Input id={`${id}-wait`} name="waitDays" inputMode="numeric" defaultValue={f?.waitDays ?? ''} placeholder={days > 0 ? String(days) : ''} />
          <FieldError name="waitDays" />
        </div>
      </div>
      <div>
        <Label htmlFor={`${id}-note`} optional>
          {t('Note')}
        </Label>
        <Textarea id={`${id}-note`} name="note" rows={2} maxLength={2000} defaultValue={f?.note ?? ''} />
        <FieldError name="note" />
      </div>
    </>
  );
}

/** The step that is next for one, as a window with that step filled in, and everything else behind "More". */
function Steps({ o, f, days }: { o: OpsOrder; f: FormalityView; days: number }) {
  const name = formalityWords(f);
  const known = [f.state, f.party, f.reference, f.note, f.title, dateOnlyString(f.appliedOn), dateOnlyString(f.doneOn), f.waitDays ?? ''].join('|');
  const window = (id: string, trigger: string, state: FormalityState, look: { variant?: ButtonVariant; menu?: boolean }) => (
    <Modal trigger={trigger} title={name} size="sm" variant={look.variant} triggerClassName={look.menu ? MENU_ITEM : undefined} description={f.step && f.state === state ? retell(f.step.detail) : undefined}>
      <ActionForm key={known} action={updateFormalityAction.bind(null, f.id)} className="space-y-4">
        <div>
          <Label htmlFor={`${id}-title`} optional={f.kind !== 'OTHER'}>
            {f.kind === 'OTHER' ? t('What it is') : t('Its own name')}
          </Label>
          <Input id={`${id}-title`} name="title" maxLength={120} defaultValue={f.title} />
          <FieldError name="title" />
        </div>
        <Fields id={id} f={f} state={state} o={o} days={days} />
        <SaveRow />
      </ActionForm>
    </Modal>
  );
  const next: FormalityState | null = f.state === 'TODO' ? 'APPLIED' : f.state === 'APPLIED' ? 'DONE' : null;
  const pressing = f.step?.state === 'URGENT' || f.step?.state === 'NOW';
  return (
    <>
      {next && window(`formality-next-${f.id}`, next === 'APPLIED' ? t('Applied for|a step') : t('Settled|a step'), next, { variant: pressing ? 'primary' : 'secondary' })}
      <MoreMenu label={t('More on {name}', { name })} quiet>
        {window(`formality-${f.id}`, t('Change'), f.state, { menu: true })}
        <ActionButton inMenu="danger" action={removeFormalityAction.bind(null, f.id)} confirm={t('Take “{name}” off this job? For one that was put on it by mistake. What is not needed can be marked so instead, and stays on record.', { name })}>
          {t('Take it off')}
        </ActionButton>
      </MoreMenu>
    </>
  );
}
