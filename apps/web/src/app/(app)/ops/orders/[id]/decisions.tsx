import type { ReactNode } from 'react';
import { DEPOSIT_METHOD_LABEL, NOTICE_DELAY_MINUTES, REFUND_LABEL, dateOnlyString, formatCents, type OperationsView } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, MENU_ITEM, MENU_ITEM_DANGER, Modal, MoreMenu, SubmitButton } from '@/components/client';
import { FinalPaymentModal } from '@/components/final-payment';
import { Alert, Checkbox, Dl, Input, Label, Select, Textarea, type ButtonSize } from '@/components/ui';
import { cancelOrderAction } from '../../../orders/[id]/actions';
import { acceptHandoffAction, markJobDoneAction, markJobNotDoneAction, returnHandoffAction, undoAcceptanceAction } from '../../actions';
import type { OpsOrder } from './order';

/**
 * The steps that move the order on, at the top of the page whatever section is open: the one that
 * is next stands out, and the rarer ones are behind "More". Among those is the step that takes
 * the last one back: a click on the wrong order, or the wrong button, is put right where it was made.
 */
export function Decisions({ o }: { o: OpsOrder }) {
  const { order, view, pending, arranging, installed, today } = o;
  // "Installation done" is the next step from the day of the installation on. Before that it is in the
  // menu: at the top, next to a job whose goods are still to come, it would read as how the job stands.
  const dayHasCome = !!view?.todo.some((i) => i.key === 'jobDone');
  return (
    <>
      {pending && <ReturnModal o={o} />}
      {pending && <AcceptModal o={o} />}
      {arranging && view && dayHasCome && <JobDoneModal o={o} view={view} />}
      {installed && view && <FinalPaymentModal orderId={order.id} orderNo={order.orderNo} today={today} outlook={o.invoices?.outlook} expectedCents={view.balance.askedCents ?? view.balance.expected.balanceCents} size="md" />}
      {(arranging || installed) && (
        <MoreMenu label={t('More')}>
          {arranging && view && !dayHasCome && <JobDoneModal o={o} view={view} inMenu />}
          {arranging && <ReturnModal o={o} inMenu />}
          {arranging && (
            <ActionButton
              inMenu
              action={undoAcceptanceAction.bind(null, order.id)}
              confirm={t(
                'Take the acceptance of {orderNo} back? The order waits for your decision again, under “To accept”. If this acceptance confirmed the deposit, it is unconfirmed again, and a welcome e-mail that has not gone out does not go. What you have arranged on the job stays.',
                { orderNo: order.orderNo },
              )}
            >
              {t('Not accepted after all')}
            </ActionButton>
          )}
          {installed && (
            <ActionButton
              inMenu
              action={markJobNotDoneAction.bind(null, order.id)}
              confirm={t(
                'Mark {orderNo} as not done after all? The job is being arranged again and its goods are held for it as before. Nothing is asked of the customer: a thank-you e-mail that has not gone out does not go, and the salesperson no longer has a balance to collect.',
                { orderNo: order.orderNo },
              )}
            >
              {t('Not done after all')}
            </ActionButton>
          )}
          {arranging && <CancelModal o={o} />}
        </MoreMenu>
      )}
    </>
  );
}

function ReturnModal({ o, inMenu }: { o: OpsOrder; inMenu?: boolean }) {
  const { order, snap, pending, arranging } = o;
  return (
    <Modal
      trigger={pending ? t('Refuse') : t('Return to sales')}
      title={pending ? t('Refuse this order') : t('Return this order to sales')}
      variant={pending ? 'danger' : 'secondary'}
      triggerClassName={inMenu ? MENU_ITEM : undefined}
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
    <Modal trigger={t('Cancel order')} title={t('Cancel this order')} triggerClassName={MENU_ITEM_DANGER} description={t('For a job that cannot go ahead. The salesperson and the managers are told.')}>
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
      description={t('Accepting makes the job yours. Finance is told that the deposit has arrived, sales is told that you have taken the order on, and the customer gets the welcome e-mail, which goes out in {minutes} minutes.', { minutes: NOTICE_DELAY_MINUTES })}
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

/**
 * The installation is done: since when the system is on, and what the customer is asked to pay, as
 * the thank-you e-mail asks for it. Offered at the top of the page, and where the electrician's
 * word is shown that the work is finished.
 */
export function JobDoneModal({ o, view, inMenu, size }: { o: OpsOrder; view: OperationsView; inMenu?: boolean; /** Small: beside the electrician's word. */ size?: ButtonSize }) {
  const { order, settings } = o;
  const id = size ? 'said-done' : 'done';
  // The day it went on: as the electrician says, or the day that was booked, if that has come.
  const said = view.visits.find((v) => v.kind === 'INSTALL')?.said?.on ?? view.job.installDate;
  const on = said && dateOnlyString(said) <= o.today ? dateOnlyString(said) : o.today;
  const openItems = view.items.filter((i) => !i.done);
  // What is still on order for the job becomes stock when it is marked done. Said before, in case it went to the site unmarked.
  const stillOnOrder = stillOnOrderWords(view.supply.purchaseOrders);
  const { totalCents, depositCents, balanceCents } = view.balance.expected;
  return (
    <Modal
      trigger={t('Installation done')}
      title={t('The installation for {orderNo} is done', { orderNo: order.orderNo })}
      variant="primary"
      size={size}
      triggerClassName={inMenu ? MENU_ITEM : undefined}
      description={
        settings.notices.JOB_DONE.enabled
          ? t('The customer is thanked by e-mail and asked for the balance in the same letter, to be paid within {days} working days. It goes out in {minutes} minutes.', { days: settings.balanceDays, minutes: NOTICE_DELAY_MINUTES })
          : t('The thank-you e-mail is switched off, so nobody asks the customer for the balance. It goes to the salesperson to collect.')
      }
    >
      <ActionForm action={markJobDoneAction.bind(null, order.id)} className="space-y-4">
        <div>
          <Label htmlFor={`${id}-on`}>{t('Switched on')}</Label>
          <Input id={`${id}-on`} name="commissionedOn" type="date" required max={o.today} defaultValue={on} />
          <p className="mt-1 text-xs text-slate-500">{t('The day the system was switched on. The warranties and the rebate count from it.')}</p>
          <FieldError name="commissionedOn" />
        </div>
        <div>
          <Label htmlFor={`${id}-balance`} optional>
            {t('Balance the customer is asked for ($)')}
          </Label>
          <Input id={`${id}-balance`} name="balance" inputMode="decimal" defaultValue={balanceCents !== null ? (balanceCents / 100).toFixed(2) : ''} />
          <FieldError name="balance" />
          <p className="mt-1 text-xs text-slate-500">
            {totalCents !== null && depositCents !== null
              ? t('The agreed total of {total} less the deposit of {deposit}. What was added or taken off since is recorded under “Goods”, as a change, so that the invoice follows it. Enter 0 if nothing is left to pay.', { total: formatCents(totalCents), deposit: formatCents(depositCents) })
              : t('The CRM does not know the total and the deposit of this order. Enter what is left to pay, or leave it empty to ask without an amount.')}
          </p>
        </div>
        {openItems.length > 0 && (
          <Alert tone="amber" title={t('Still open on the job')}>
            {openItems.map((i) => t(i.label)).join(t(', '))}
          </Alert>
        )}
        {stillOnOrder && (
          <Alert tone="amber" title={t('Still on order for this job')}>
            {t('{stillOnOrder}. Once the job is done, they are for stock. If they went to the site, mark them as arrived there first.', { stillOnOrder })}
          </Alert>
        )}
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Installation done')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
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
