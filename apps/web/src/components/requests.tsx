// Customers' requests, shown the same way wherever they come up.
import type { ReactNode } from 'react';
import Link from 'next/link';
import { REQUEST_CHANNEL_LABEL, REQUEST_LINE_LABEL, REQUEST_STATE_LABEL, TAKEN_DOWN_CHANNELS, type RequestListRow, type RequestState, type VisitStep } from '@bluven/core';
import { retell, t } from '#i18n';
import { createRequestAction } from '@/app/(app)/support/actions';
import { fmtDateTime } from '@/lib/fmt';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from './client';
import { Badge, Card, CardHeader, Input, Label, Select, Textarea, type ButtonSize, type ButtonVariant, type Tone } from './ui';

const STATE_TONE: Record<RequestState, Tone> = { OPEN: 'amber', WAITING: 'blue', CLOSED: 'slate' };

/** Whose move it is. While a visit is agreed and its day is to come, it is the visit that is waited for, and not a word of the customer's. */
export function RequestBadge({ state, visit }: { state: RequestState; visit?: VisitStep | null }) {
  return <Badge tone={STATE_TONE[state]}>{state === 'WAITING' && visit ? t('Visit arranged') : t(REQUEST_STATE_LABEL[state])}</Badge>;
}

const STEP_TONE: Record<VisitStep['state'], string> = { URGENT: 'font-medium text-red-700', NOW: 'font-medium text-amber-800', WAITING: 'text-slate-500' };

/** What is next with the visit of a request, in one line. */
export function RequestVisitLine({ visit }: { visit: VisitStep | null }) {
  if (!visit) return null;
  return (
    <span className={`block text-xs ${STEP_TONE[visit.state]}`}>
      {t(visit.title)}
      {visit.detail && <span className="font-normal text-slate-500"> · {retell(visit.detail)}</span>}
    </span>
  );
}

/** Who has the request: a team, or the salesperson it was passed on to. */
export const requestWith = (r: Pick<RequestListRow, 'line' | 'assignee'>): string => (r.line === 'SALES' ? (r.assignee ?? t('The managers')) : t(REQUEST_LINE_LABEL[r.line]));

/** The requests of a customer, or about an order, one line each. */
export function RequestsCard({ requests, description, actions, empty }: { requests: RequestListRow[]; description?: ReactNode; actions?: ReactNode; empty?: ReactNode }) {
  return (
    <Card id="requests">
      <CardHeader title={t('Requests|customers')} description={description} actions={actions} />
      {requests.length === 0 ? (
        <p className="px-5 py-3 text-sm text-slate-500">{empty ?? t('No requests yet.')}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-5 py-2.5 text-sm">
              <div className="min-w-0">
                <Link href={`/support/${r.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                  {r.subject}
                </Link>
                <p className="text-xs text-slate-500">{[r.requestNo, r.orderNo, fmtDateTime(r.lastAt), ...(r.state === 'CLOSED' ? [] : [t('with {name}', { name: requestWith(r) })])].filter(Boolean).join(' · ')}</p>
                <RequestVisitLine visit={r.visit} />
              </div>
              <RequestBadge state={r.state} visit={r.visit} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * Takes down that a customer got in touch some other way than by writing to the after-sales
 * address. Without a customer it asks who it was: after-sales then says which customer that is.
 */
export function NewRequest({ customer, variant = 'primary', size }: { customer?: { id: string; orders: { id: string; label: string }[] }; variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <Modal trigger={t('Enter a request')} title={t('Enter a request')} variant={variant} size={size} description={t('For a call, a visit or a message that did not come to the after-sales mailbox. It goes to after-sales.')}>
      <ActionForm action={createRequestAction} className="space-y-4">
        {customer && <input type="hidden" name="customerId" value={customer.id} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="request-channel">{t('How they got in touch')}</Label>
            <Select id="request-channel" name="channel" defaultValue="PHONE">
              {TAKEN_DOWN_CHANNELS.map((channel) => (
                <option key={channel} value={channel}>
                  {t(REQUEST_CHANNEL_LABEL[channel])}
                </option>
              ))}
            </Select>
            <FieldError name="channel" />
          </div>
          {customer ? (
            <div>
              <Label htmlFor="request-order">{t('About which order')}</Label>
              <Select id="request-order" name="orderId" defaultValue={customer.orders.length === 1 ? customer.orders[0]!.id : ''}>
                <option value="">{t('Not sure')}</option>
                {customer.orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </Select>
              <FieldError name="orderId" />
            </div>
          ) : (
            <div>
              <Label htmlFor="request-name">{t('Their name')}</Label>
              <Input id="request-name" name="contactName" autoComplete="off" maxLength={200} />
              <FieldError name="contactName" />
            </div>
          )}
          {!customer && (
            <>
              <div>
                <Label htmlFor="request-phone" optional>
                  {t('Their phone number')}
                </Label>
                <Input id="request-phone" name="contactPhone" type="tel" autoComplete="off" />
                <FieldError name="contactPhone" />
              </div>
              <div>
                <Label htmlFor="request-email" optional>
                  {t('Their e-mail address')}
                </Label>
                <Input id="request-email" name="contactEmail" type="email" autoComplete="off" />
                <FieldError name="contactEmail" />
              </div>
            </>
          )}
        </div>
        <div>
          <Label htmlFor="request-subject">{t('What it is about')}</Label>
          <Input id="request-subject" name="subject" maxLength={200} placeholder={t('The battery shows an error')} />
          <FieldError name="subject" />
        </div>
        <div>
          <Label htmlFor="request-body" optional>
            {t('What they said')}
          </Label>
          <Textarea id="request-body" name="body" rows={4} />
          <FieldError name="body" />
        </div>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Enter the request')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}
