import type { ReactNode } from 'react';
import { DEPOSIT_METHOD_LABEL, REFUND_LABEL, formatCents, type OperationsView } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Alert, Checkbox, Dl, Label, Select, Textarea } from '@/components/ui';
import { cancelOrderAction } from '../../../orders/[id]/actions';
import { acceptHandoffAction, markJobDoneAction, returnHandoffAction } from '../../actions';
import { FinalPaymentModal } from './after';
import type { OpsOrder } from './order';

/** The steps that move the order on, at the top of the page whatever section is open. */
export function Decisions({ o }: { o: OpsOrder }) {
  const { order, view, pending, arranging, installed, today } = o;
  return (
    <>
      {(pending || arranging) && <ReturnModal o={o} />}
      {arranging && <CancelModal o={o} />}
      {pending && <AcceptModal o={o} />}
      {arranging && view && <JobDoneButton o={o} view={view} />}
      {installed && <FinalPaymentModal orderId={order.id} orderNo={order.orderNo} today={today} outlook={o.invoices?.outlook} />}
    </>
  );
}

function ReturnModal({ o }: { o: OpsOrder }) {
  const { order, snap, pending, arranging } = o;
  return (
    <Modal
      trigger={pending ? t('Refuse') : t('Return to sales')}
      title={pending ? t('Refuse this order') : t('Return this order to sales')}
      variant={pending ? 'danger' : 'secondary'}
      description={
        arranging
          ? t('For what you cannot settle without the salesperson, for example a customer you cannot reach. What you have arranged is kept, and the order comes back when sales pushes it again.')
          : t('For an order you cannot take on as it stands. Sales is notified, sorts it out and pushes the order again, or cancels it. A file that is missing is quicker to ask for directly.')
      }
    >
      <ActionForm action={returnHandoffAction.bind(null, order.id)} className="space-y-4">
        <div>
          <Label htmlFor="return-reason">{pending ? t('Why do you refuse it?') : t('Why is the salesperson needed?')}</Label>
          <Textarea
            id="return-reason"
            name="reason"
            rows={4}
            required
            placeholder={pending ? t('Be specific, for example: the proposal on file is for a different address') : t('Be specific, for example: the customer does not answer calls or e-mails since Monday')}
          />
          <FieldError name="reason" />
        </div>
        <fieldset>
          <legend className="mb-1.5 text-xs font-medium text-slate-600">{t('Which items does this concern? (optional)')}</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {snap.checklist.map((item) => (
              <Checkbox key={item.key} name="missing" value={item.key} label={t(item.label)} />
            ))}
          </div>
        </fieldset>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton variant="danger" pendingLabel={pending ? t('Refusing…') : t('Returning…')}>
            {pending ? t('Refuse') : t('Return to sales')}
          </SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

function CancelModal({ o }: { o: OpsOrder }) {
  const { order } = o;
  return (
    <Modal trigger={t('Cancel order')} title={t('Cancel this order')} variant="danger" description={t('For a job that cannot go ahead. The salesperson and the managers are told.')}>
      <ActionForm action={cancelOrderAction.bind(null, order.id)} className="space-y-4">
        <div>
          <Label htmlFor="cancel-note">{t('Why is the order being cancelled?')}</Label>
          <Textarea id="cancel-note" name="note" rows={3} required />
          <FieldError name="note" />
        </div>
        <div>
          <Label htmlFor="cancel-refund">{t('Deposit refund')}</Label>
          <Select id="cancel-refund" name="refundStatus" required defaultValue="">
            <option value="" disabled>
              {t('Choose')}
            </option>
            <option value="PENDING">{t('{status} (finance will be notified)', { status: t(REFUND_LABEL.PENDING) })}</option>
            <option value="NOT_REQUIRED">{t(REFUND_LABEL.NOT_REQUIRED)}</option>
            <option value="REFUNDED">{t(REFUND_LABEL.REFUNDED)}</option>
          </Select>
          <FieldError name="refundStatus" />
        </div>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton>{t('Keep the order')}</CancelButton>
          <SubmitButton variant="danger">{t('Cancel order')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

function AcceptModal({ o }: { o: OpsOrder }) {
  const { header, order, snap, view, settings } = o;
  const dep = snap.deposit;
  const depositProof = snap.documents.find((d) => d.typeKey === 'deposit_proof');
  const depositLine = dep
    ? dep.method === 'FINANCE'
      ? t('The finance approval for the deposit of {amount} is in order', { amount: formatCents(dep.amountCents, dep.currency) })
      : dep.method === 'GATEWAY'
        ? t('The deposit of {amount}, paid through Pylon, has arrived', { amount: formatCents(dep.amountCents, dep.currency) })
        : t('The deposit of {amount} has arrived in the account', { amount: formatCents(dep.amountCents, dep.currency) })
    : t('The deposit has arrived in the account');
  // The e-mails that go to the customer by themselves need an address somebody has confirmed.
  const addresses = order.customer.emails;
  const noConfirmedAddress = !addresses.some((a) => !a.unconfirmed);
  return (
    <Modal
      trigger={t('Accept order')}
      title={t('Accept {orderNo}', { orderNo: order.orderNo })}
      variant="primary"
      description={t('Accepting makes the job yours. Finance is told that the deposit has arrived, sales is told that you have taken the order on, and the customer gets the welcome e-mail.')}
    >
      <ActionForm action={acceptHandoffAction.bind(null, order.id)} className="space-y-4">
        {dep && (
          <Dl
            rows={[
              [t('Deposit'), `${formatCents(dep.amountCents, dep.currency)} · ${t(DEPOSIT_METHOD_LABEL[dep.method as keyof typeof DEPOSIT_METHOD_LABEL]) ?? dep.method}`],
              ...(dep.note ? ([[t('Note from sales'), <span key="n" className="whitespace-pre-wrap">{dep.note}</span>]] as [string, ReactNode][]) : []),
              ...(depositProof
                ? ([
                    [
                      t('Proof'),
                      <a key="p" href={`/api/documents/${depositProof.id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                        {depositProof.fileName}
                      </a>,
                    ],
                  ] as [string, ReactNode][])
                : []),
            ]}
          />
        )}
        <div>
          <Checkbox name="depositReceived" required defaultChecked={header.deposit === 'CONFIRMED'} label={depositLine} />
          <FieldError name="depositReceived" />
          <p className="mt-1 text-xs text-slate-500">
            {header.deposit === 'CONFIRMED' ? t('Confirmed when this order was accepted before.') : t('Check the account first. If the money is not there yet, leave the order waiting.')}
          </p>
        </div>
        {noConfirmedAddress && !view && settings.notices.WELCOME.enabled && (
          <Alert tone="amber">
            {addresses.length > 0
              ? t('Nobody has confirmed that {email} is the customer’s address, so the welcome e-mail will be held back. You can confirm the address and send it afterwards, under “Email”.', { email: addresses[0]!.email })
              : t('The customer has no e-mail address on record, so the welcome e-mail cannot go out.')}
          </Alert>
        )}
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton pendingLabel={t('Accepting…')}>{t('Accept order')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

function JobDoneButton({ o, view }: { o: OpsOrder; view: OperationsView }) {
  const { order, settings } = o;
  const openItems = view.items.filter((i) => !i.done);
  // What is still on order for the job becomes stock when it is marked done. Said before, in case it went to the site unmarked.
  const stillOnOrder = stillOnOrderWords(view.supply.purchaseOrders);
  return (
    <ActionButton
      action={markJobDoneAction.bind(null, order.id)}
      variant="primary"
      confirm={settings.notices.JOB_DONE.enabled ? openItems.length > 0 ? stillOnOrder ? t('Mark the installation for {orderNo} as done? The customer is thanked. The balance is asked for later, once the certificate of compliance is on file. Still open on the job: {openItems}. Still on order for this job: {stillOnOrder}. Once it is done, they are for stock. If they went to the site, mark them as arrived there first.', { orderNo: order.orderNo, openItems: openItems.map((i) => i.label.toLowerCase()).join(', '), stillOnOrder }) : t('Mark the installation for {orderNo} as done? The customer is thanked. The balance is asked for later, once the certificate of compliance is on file. Still open on the job: {openItems}.', { orderNo: order.orderNo, openItems: openItems.map((i) => i.label.toLowerCase()).join(', ') }) : stillOnOrder ? t('Mark the installation for {orderNo} as done? The customer is thanked. The balance is asked for later, once the certificate of compliance is on file. Still on order for this job: {stillOnOrder}. Once it is done, they are for stock. If they went to the site, mark them as arrived there first.', { orderNo: order.orderNo, stillOnOrder }) : t('Mark the installation for {orderNo} as done? The customer is thanked. The balance is asked for later, once the certificate of compliance is on file.', { orderNo: order.orderNo }) : openItems.length > 0 ? stillOnOrder ? t('Mark the installation for {orderNo} as done? The balance is asked for later, once the certificate of compliance is on file. Still open on the job: {openItems}. Still on order for this job: {stillOnOrder}. Once it is done, they are for stock. If they went to the site, mark them as arrived there first.', { orderNo: order.orderNo, openItems: openItems.map((i) => i.label.toLowerCase()).join(', '), stillOnOrder }) : t('Mark the installation for {orderNo} as done? The balance is asked for later, once the certificate of compliance is on file. Still open on the job: {openItems}.', { orderNo: order.orderNo, openItems: openItems.map((i) => i.label.toLowerCase()).join(', ') }) : stillOnOrder ? t('Mark the installation for {orderNo} as done? The balance is asked for later, once the certificate of compliance is on file. Still on order for this job: {stillOnOrder}. Once it is done, they are for stock. If they went to the site, mark them as arrived there first.', { orderNo: order.orderNo, stillOnOrder }) : t('Mark the installation for {orderNo} as done? The balance is asked for later, once the certificate of compliance is on file.', { orderNo: order.orderNo })}
    >
      {t('Job done')}
    </ActionButton>
  );
}

/**
 * What is still on order for a job, for the confirm before it is marked done: each item once, all
 * of it added up, with the purchase orders it is on, oldest first. The items are set apart by
 * semicolons, as an item's purchase orders are listed with commas. Empty when everything ordered
 * for the job has come in.
 */
function stillOnOrderWords(purchaseOrders: readonly { poNumber: string; lines: readonly { equipment: string; quantity: number; arrivedOn: Date | null }[] }[]): string {
  const items = new Map<string, { quantity: number; orders: string[] }>();
  // The purchase orders come latest first.
  for (const po of [...purchaseOrders].reverse()) {
    for (const l of po.lines) {
      if (l.arrivedOn) continue;
      const item = items.get(l.equipment) ?? { quantity: 0, orders: [] };
      item.quantity += l.quantity;
      if (!item.orders.includes(po.poNumber)) item.orders.push(po.poNumber);
      items.set(l.equipment, item);
    }
  }
  const and = (xs: string[]) => (xs.length > 1 ? t('{first} and {last}', { first: xs.slice(0, -1).join(t(', ')), last: xs[xs.length - 1] }) : (xs[0] ?? ''));
  return [...items].map(([name, item]) => t('{quantity} × {name} on {orders}', { quantity: item.quantity, name, orders: and(item.orders.map((n) => t('PO {poNumber}', { poNumber: n }))) })).join(t('; '));
}
