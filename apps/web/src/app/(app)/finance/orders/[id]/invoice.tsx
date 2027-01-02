import { NOTICE_KIND_LABEL, formatCents, type InvoiceView, type OrderInvoices } from '@bluven/core';
import { retell, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { CompanyDetailsMissing, InvoiceCard, VoidedInvoices, XeroState } from '@/components/invoices';
import { Alert, Card, CardBody, CardHeader, Checkbox, Input, Label, Textarea } from '@/components/ui';
import { sentences } from '@/lib/fmt';
import { makeInXeroAction, makeInvoiceAction, sendInvoiceAction, takeOutOfXeroAction, tryXeroAgainAction, voidInvoiceAction } from '../../actions';

/** What the invoice's part of the page needs to know of the order. */
export interface FinanceOrder {
  orderId: string;
  /** Not cancelled or set aside. */
  active: boolean;
  /** The final payment is in. */
  closed: boolean;
  /** Whoever looks at it can fill in the company's details. */
  admin: boolean;
  today: string;
}

const dollars = (cents: number | null): string => (cents === null ? '' : (cents / 100).toFixed(2));

/** Whether an invoice is in Xero, or is to be. */
const meantForXero = (invoice: InvoiceView): boolean => invoice.xero !== null && invoice.xero.standing !== 'OUT' && invoice.xero.standing !== 'LEAVING';

/** How an invoice stands in Xero, and what finance can do about it. */
function InXero({ invoice, on }: { invoice: InvoiceView; on: boolean }) {
  const { id, number, isVoid, xero } = invoice;
  const standing = xero?.standing ?? null;
  const there = standing === 'MADE' || standing === 'STOPPED' || standing === 'WAITING';
  return (
    <XeroState mark={xero} link>
      {xero && (standing === 'STOPPED' || standing === 'STUCK' || xero.nextTryAt) && (
        <ActionButton action={tryXeroAgainAction.bind(null, id)} variant={xero.nextTryAt ? 'secondary' : 'primary'} size="sm">
          {t('Try again')}
        </ActionButton>
      )}
      {/* Xero voids nothing that has been paid. */}
      {!isVoid && there && !xero?.paid && (
        <ActionButton action={takeOutOfXeroAction.bind(null, id)} size="sm" confirm={t('Take {number} out of Xero? It stays valid here. In Xero a draft is deleted, and an approved invoice is voided.', { number })}>
          {t('Take it out of Xero')}
        </ActionButton>
      )}
      {!isVoid && on && !there && standing !== 'LEAVING' && standing !== 'STUCK' && (
        <ActionButton action={makeInXeroAction.bind(null, id)} size="sm" confirm={t('Make {number} in Xero? Only when nobody has typed it there already.', { number })}>
          {t('Make it in Xero')}
        </ActionButton>
      )}
    </XeroState>
  );
}

/** What finance fills in for an invoice. `from`: the one that is replaced, whose details are the start. */
function InvoiceForm({ o, invoices, from }: { o: FinanceOrder; invoices: OrderInvoices; from: OrderInvoices['live'] }) {
  const { prefill } = invoices;
  const start = from ?? { billToName: prefill.billToName, billToAddress: prefill.billToAddress, description: prefill.description, payableCents: prefill.payableCents, rebateCents: prefill.rebateApplies ? null : 0 };
  const id = from ? 'replace' : 'invoice';
  return (
    <ActionForm action={makeInvoiceAction.bind(null, o.orderId)} keepValues className="space-y-4">
      {from && (
        <div>
          <Label htmlFor={`${id}-reason`}>{t('What is wrong with {number}', { number: from.number })}</Label>
          <Input id={`${id}-reason`} name="reason" required maxLength={300} placeholder={t('For example: the customer’s name was misspelt')} />
          <FieldError name="reason" />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-payable`}>{t('What the customer pays in all, including GST ($)')}</Label>
          <Input id={`${id}-payable`} name="payable" inputMode="decimal" required defaultValue={dollars(start.payableCents)} />
          <p className="mt-1 text-xs text-slate-500">{prefill.payableCents !== null ? t('The accepted proposal says {amount}.', { amount: formatCents(prefill.payableCents) }) : t('The accepted proposal has no total on record.')}</p>
          <FieldError name="payable" />
        </div>
        <div>
          <Label htmlFor={`${id}-rebate`}>{t('STC discount already taken off that price ($)')}</Label>
          <Input id={`${id}-rebate`} name="rebate" inputMode="decimal" required defaultValue={dollars(start.rebateCents)} />
          <p className="mt-1 text-xs text-slate-500">
            {sentences(
              t('The discount on the proposal for the STCs the customer assigns to us. Enter 0 if there is none.'),
              prefill.notedRebateCents !== null ? t('Noted for the rebate of this job: {amount}.', { amount: formatCents(prefill.notedRebateCents) }) : '',
            )}
          </p>
          <FieldError name="rebate" />
        </div>
      </div>
      <p className="text-xs text-slate-500">{t('The GST is worked out on the price before the STC discount, as the tax office asks. The invoice shows both prices.')}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-name`}>{t('Invoice to')}</Label>
          <Input id={`${id}-name`} name="billToName" required maxLength={200} defaultValue={start.billToName} />
          <FieldError name="billToName" />
        </div>
        <div>
          <Label htmlFor={`${id}-date`}>{t('Date of issue')}</Label>
          <Input id={`${id}-date`} name="issuedOn" type="date" required defaultValue={o.today} max={o.today} />
          <FieldError name="issuedOn" />
        </div>
      </div>
      <div>
        <Label htmlFor={`${id}-address`}>{t('Address')}</Label>
        <Textarea id={`${id}-address`} name="billToAddress" required rows={2} maxLength={300} defaultValue={start.billToAddress} />
        <FieldError name="billToAddress" />
      </div>
      <div>
        <Label htmlFor={`${id}-description`}>{t('What it is for')}</Label>
        <Textarea id={`${id}-description`} name="description" required rows={6} maxLength={2000} defaultValue={start.description} />
        <p className="mt-1 text-xs text-slate-500">{t('Taken from the list of this job. The customer reads it as it stands here, so keep it in English.')}</p>
        <FieldError name="description" />
      </div>
      {invoices.xero.on && (
        <div>
          {/* A box that is not ticked says nothing: this says that it was there to be ticked. */}
          <input type="hidden" name="xeroAsked" value="1" />
          <Checkbox
            name="inXero"
            defaultChecked={!from || meantForXero(from)}
            label={
              <>
                {t('Make it in Xero as well')}
                <span className="block text-xs text-slate-500">{t('Not when somebody has typed this order’s invoice there already.')}</span>
              </>
            }
          />
        </div>
      )}
      <FormMessage />
      <div className="flex justify-end gap-2">
        {from && <CancelButton />}
        <SubmitButton pendingLabel={t('Making it…')}>{from ? t('Void {number} and make the new one', { number: from.number }) : t('Make the invoice')}</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** The invoice of the order for finance: making it, sending it, replacing one that is wrong. */
export function FinanceInvoice({ o, invoices }: { o: FinanceOrder; invoices: OrderInvoices }) {
  const { live, voided, outlook, companyComplete, held } = invoices;
  const { active, closed } = o;
  return (
    <div className="space-y-4">
      {!companyComplete && <CompanyDetailsMissing admin={o.admin} />}
      {live ? (
        <InvoiceCard
          invoice={live}
          description={
            live.automatic
              ? t('Made by the CRM when the final payment was confirmed.')
              : outlook.automatic && !closed
                ? t('It goes to the customer by itself once the final payment is confirmed, with that payment on it. You can also send it now.')
                : live.createdBy
                  ? t('Made by {name}.', { name: live.createdBy })
                  : undefined
          }
          xero={(live.xero || invoices.xero.on) && <InXero invoice={live} on={invoices.xero.on} />}
        >
          {active && !live.sending && (
            <ActionButton
              action={sendInvoiceAction.bind(null, live.id)}
              variant={live.sentAt && !live.problem ? 'secondary' : 'primary'}
              size="sm"
              confirm={live.balanceCents > 0 ? t('Send {number} to the customer? It says that {amount} is still open.', { number: live.number, amount: formatCents(live.balanceCents) }) : t('Send {number} to the customer?', { number: live.number })}
            >
              {live.sentAt ? t('Send it again') : t('Send it to the customer')}
            </ActionButton>
          )}
          {active && companyComplete && (
            <Modal trigger={t('Replace it')} title={t('A new invoice in place of {number}', { number: live.number })} size="sm" description={t('An invoice that was made is not changed. The one there is voided, and the new one gets a number of its own.')}>
              <InvoiceForm o={o} invoices={invoices} from={live} />
            </Modal>
          )}
          <Modal trigger={t('Void it')} title={t('Void {number}', { number: live.number })} size="sm" description={t('For an invoice that should not be there at all. Its number and its file stay on record. The customer is not told.')}>
            <ActionForm action={voidInvoiceAction.bind(null, live.id)} className="space-y-4">
              <div>
                <Label htmlFor="void-reason">{t('Why')}</Label>
                <Input id="void-reason" name="reason" required maxLength={300} />
                <FieldError name="reason" />
              </div>
              <FormMessage />
              <div className="flex justify-end gap-2">
                <CancelButton />
                <SubmitButton variant="danger">{t('Void it')}</SubmitButton>
              </div>
            </ActionForm>
          </Modal>
        </InvoiceCard>
      ) : (
        <>
          {held && active && (
            <Alert tone="amber" title={t('The invoice did not go out with the final payment')}>
              {retell(held)}
            </Alert>
          )}
          <Card id="invoice">
            <CardHeader
              title={t('No invoice yet')}
              description={
                closed || !outlook.automatic
                  ? t('Make it here, look at it, then send it to the customer.')
                  : outlook.missing === null
                    ? t('Nothing to do: the CRM makes it from the accepted proposal and sends it once the final payment is confirmed. Make it here if something on it should read differently.')
                    : t('Make it here before the final payment is confirmed. It then goes to the customer by itself.')
              }
            />
            {active && companyComplete && (
              <CardBody>
                <InvoiceForm o={o} invoices={invoices} from={null} />
              </CardBody>
            )}
          </Card>
        </>
      )}
      <VoidedInvoices voided={voided} xero={(v) => <InXero invoice={v} on={invoices.xero.on} />} />
      <p className="text-xs text-slate-500">{t('What the e-mail says, whose mailbox it goes out from and whether it goes out by itself is set by an administrator under “Operations and customer e-mails”, “{label}”.', { label: t(NOTICE_KIND_LABEL.INVOICE) })}</p>
    </div>
  );
}
