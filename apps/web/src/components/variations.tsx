// The changes to what was sold, on the pages of an order: what each is about, what it does to the
// price, and how the customer answered. Operations writes them down and notes the answer; everybody
// else who may open the order reads them.
import {
  AGREED_HOW_LABEL,
  VARIATION_ASKER_LABEL,
  VARIATION_STATE_LABEL,
  formatCents,
  pricePlusMinus,
  variationLineWords,
  type AgreedPrice,
  type LineKind,
  type VariationState,
  type VariationView,
} from '@bluven/core';
import { retell, t } from '#i18n';
import { agreeVariationAction, changeVariationAction, createVariationAction, declineVariationAction, reopenVariationAction, variationSeenAction, withdrawVariationAction } from '@/app/(app)/ops/orders/actions';
import { fmtDate } from '@/lib/fmt';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, MENU_ITEM, Modal, MoreMenu, SubmitButton } from './client';
import { Badge, Card, CardHeader, Input, Label, Select, type Tone } from './ui';
import { AgreementFields, VariationForm, type VariationFormLine } from './variation-form';

const TONE: Record<VariationState, Tone> = { OPEN: 'amber', AGREED: 'green', DECLINED: 'slate', WITHDRAWN: 'slate' };

/** What is needed to write a change down, or to correct one. */
export interface VariationWork {
  orderId: string;
  /** The job's list as it is now. */
  lines: { id: string; kind: LineKind; name: string; quantity: number }[];
  documents: { id: string; fileName: string }[];
  /** The installation is done: only the price can change. */
  listFixed: boolean;
}

/** The changes of an order, newest first, and what they make of its price. */
export function VariationsCard({ changes, price, work, empty }: { changes: readonly VariationView[]; price: AgreedPrice; /** With it, they can be written down and settled here. Left out: to read. */ work?: VariationWork; empty?: string }) {
  return (
    <Card id="variations">
      <CardHeader
        title={t('Changes since the proposal')}
        description={changes.length === 0 ? (empty ?? t('None so far. What is added or taken off after the customer accepted is written down here, and the list, the balance and the invoice follow it.')) : priceWords(price)}
        actions={
          work && (
            <Modal trigger={t('Record a change')} title={t('A change to what was sold')} size="sm" description={t('It counts once the customer has agreed. They can do so on their own page, or you note how they did.')}>
              <VariationForm key={changes.length} action={createVariationAction.bind(null, work.orderId)} id="variation-new" lines={formLines(work)} documents={work.documents} fresh listFixed={work.listFixed} />
            </Modal>
          )
        }
      />
      {changes.length > 0 && (
        <ul className="divide-y divide-slate-100">
          {changes.map((v) => (
            <li key={v.id} id={`variation-${v.number}`} className="scroll-mt-24 px-5 py-3.5">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <span className="font-medium text-slate-900">{t('Change {n}', { n: v.number })}</span>
                    <Badge tone={TONE[v.state]}>{t(VARIATION_STATE_LABEL[v.state])}</Badge>
                    <span className="text-slate-700 tabular-nums">{v.priceCents === 0 ? t('No difference in price') : pricePlusMinus(v.priceCents)}</span>
                  </p>
                  <p className="mt-1 text-sm whitespace-pre-wrap text-slate-800">{v.description}</p>
                  {v.lines.length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-sm text-slate-600">
                      {v.lines.map((l, i) => (
                        <li key={i}>{retell(variationLineWords(l))}</li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-1 text-xs text-slate-500">{answerWords(v)}</p>
                  {v.agreedNote && <p className="mt-0.5 text-xs whitespace-pre-wrap text-slate-500">{v.agreedNote}</p>}
                  {v.document && (
                    <a href={`/api/documents/${v.document.id}`} target="_blank" rel="noreferrer" className="mt-0.5 inline-block text-xs font-medium text-brand-700 hover:underline">
                      {v.document.fileName}
                    </a>
                  )}
                  {v.ofEarlierQuote && <p className="mt-1 text-xs text-slate-500">{t('It changed a proposal that has been replaced since. Its price is not added to the new one.')}</p>}
                </div>
                {work && <VariationSteps v={v} work={work} />}
              </div>
              {v.toSee.length > 0 && (
                <div className="mt-3 rounded-lg bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950 ring-1 ring-amber-600/20 ring-inset">
                  <p className="font-medium">{t('The list could not follow here')}</p>
                  <ul className="mt-1 space-y-0.5">
                    {v.toSee.map((l, i) => (
                      <li key={i}>
                        {retell(variationLineWords(l))}
                        {l.why && <span className="block text-xs">{retell(l.why)}</span>}
                      </li>
                    ))}
                  </ul>
                  {work && (
                    <div className="mt-2">
                      <ActionButton action={variationSeenAction.bind(null, v.id)} size="sm" title={t('For when the list has been brought in line by hand, or there is nothing to do.')}>
                        {t('Seen to')}
                      </ActionButton>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** What the customer pays in all, and how it is put together. */
function priceWords(p: AgreedPrice): string | undefined {
  if (p.totalCents === null || p.quoteCents === null) return undefined;
  if (p.changesCents === 0) return t('The price is as in the proposal: {total}.', { total: formatCents(p.totalCents) });
  return t('The customer pays {total} in all: {quote} for the proposal, {changes} for the changes they agreed to.', { total: formatCents(p.totalCents), quote: formatCents(p.quoteCents), changes: pricePlusMinus(p.changesCents) });
}

/** Who wanted it, and how it was answered. */
function answerWords(v: VariationView): string {
  const asked = `${t(VARIATION_ASKER_LABEL[v.askedBy])} · ${v.createdBy ? t('written down {date} by {name}', { date: fmtDate(v.createdAt), name: v.createdBy }) : t('written down {date}', { date: fmtDate(v.createdAt) })}`;
  if (v.state === 'OPEN' || !v.settledAt) return asked;
  const how = v.agreedHow ? ` (${t(AGREED_HOW_LABEL[v.agreedHow])}${v.agreedName ? t(', {name}', { name: v.agreedName }) : ''})` : '';
  const answer = v.state === 'AGREED' ? t('agreed {date}', { date: fmtDate(v.settledAt) }) : v.state === 'DECLINED' ? t('declined {date}', { date: fmtDate(v.settledAt) }) : t('withdrawn {date}', { date: fmtDate(v.settledAt) });
  return `${asked} · ${answer}${how}`;
}

/** The list as the form shows it: with a change, how many that makes of each line. */
function formLines(work: VariationWork, v?: VariationView): VariationFormLine[] {
  return work.lines.map((l) => {
    const to = v?.lines.find((x) => x.lineId === l.id)?.to;
    return { id: l.id, kind: l.kind, name: l.name, now: l.quantity, ...(to === undefined ? {} : { to }) };
  });
}

function VariationSteps({ v, work }: { v: VariationView; work: VariationWork }) {
  const id = `variation-${v.id}`;
  if (v.state !== 'OPEN')
    return (
      <MoreMenu label={t('More on change {n}', { n: v.number })} quiet>
        <ActionButton
          inMenu
          action={reopenVariationAction.bind(null, v.id)}
          confirm={
            v.state === 'AGREED'
              ? t('Did the customer not agree to this change after all? It waits for their answer again, and the list and the price go back to what they were.')
              : t('Open this change again? It waits for the customer’s answer, as before.')
          }
        >
          {v.state === 'AGREED' ? t('They did not agree after all') : t('Open it again|a change')}
        </ActionButton>
      </MoreMenu>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Modal trigger={t('They agreed')} title={t('The customer agreed to change {n}', { n: v.number })} size="sm" description={t('The list, the balance and the invoice follow the change from here on.')}>
        <ActionForm action={agreeVariationAction.bind(null, v.id)} className="space-y-4">
          <div>
            <Label htmlFor={`${id}-how`}>{t('How')}</Label>
            <Select id={`${id}-how`} name="how" defaultValue="WRITING">
              <option value="WRITING">{t('They agreed in writing')}</option>
              <option value="SPOKEN">{t('They agreed by word of mouth')}</option>
            </Select>
            <FieldError name="how" />
          </div>
          <AgreementFields id={id} documents={work.documents} />
          <Foot label={t('Save')} />
        </ActionForm>
      </Modal>
      <MoreMenu label={t('More on change {n}', { n: v.number })} quiet>
        <Modal trigger={t('Correct it')} title={t('Correct change {n}', { n: v.number })} size="sm" triggerClassName={MENU_ITEM}>
          <VariationForm
            key={`${v.description}|${v.priceCents}|${JSON.stringify(v.lines)}`}
            action={changeVariationAction.bind(null, v.id)}
            id={`${id}-edit`}
            lines={formLines(work, v)}
            added={v.lines.filter((l) => l.lineId === null).map((l) => ({ equipmentId: l.equipmentId, kind: l.kind, name: l.name, quantity: l.to }))}
            documents={work.documents}
            askedBy={v.askedBy}
            description={v.description}
            priceCents={v.priceCents}
            listFixed={work.listFixed}
          />
        </Modal>
        <Modal trigger={t('They declined')} title={t('The customer declined change {n}', { n: v.number })} size="sm" triggerClassName={MENU_ITEM} description={t('What was sold stays as it is.')}>
          <ActionForm action={declineVariationAction.bind(null, v.id)} className="space-y-4">
            <div>
              <Label htmlFor={`${id}-declined`} optional>
                {t('What they said')}
              </Label>
              <Input id={`${id}-declined`} name="note" maxLength={1000} />
              <FieldError name="note" />
            </div>
            <Foot label={t('Save')} />
          </ActionForm>
        </Modal>
        <ActionButton inMenu="danger" action={withdrawVariationAction.bind(null, v.id)} confirm={t('Withdraw this change? The customer no longer finds it on their page. It stays on record here.')}>
          {t('Withdraw it')}
        </ActionButton>
      </MoreMenu>
    </div>
  );
}

function Foot({ label }: { label: string }) {
  return (
    <>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel={t('Saving…')}>{label}</SubmitButton>
      </div>
    </>
  );
}
