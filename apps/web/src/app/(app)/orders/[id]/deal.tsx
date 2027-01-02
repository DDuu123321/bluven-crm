import { DEPOSIT_METHOD_LABEL, centsToInput, formatAddress, formatCents, formatKw, formatKwh, fullName, getConfig, getOrderDeal, listVariations, proposalMeant, unitsToKiloInput, type Ctx, type OrderHeader } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Alert, Badge, Card, CardBody, CardHeader, Dl, EmptyState, Input, Label, Select, Table, Td, Textarea, buttonClass, cx } from '@/components/ui';
import { VariationsCard } from '@/components/variations';
import { fmtDate, fmtDateTime, formatDateOnly, inputDate, inputDateTime } from '@/lib/fmt';
import { pylonDesignLink } from '@/lib/pylon-link';
import { FileInput } from '@/components/file-input';
import { acceptQuoteAction, deleteQuoteAction, linkPylonAction, refreshPylonAction, unacceptQuoteAction, unlinkPylonAction, unsendQuoteAction, updateQuoteAction, voidContractAction, withdrawDepositAction } from './actions';

type Deal = Awaited<ReturnType<typeof getOrderDeal>>;
type Quote = Deal['quotes'][number];

/** A version the customer has seen is history: its figures and its file stay as they are. */
const gone = (q: Quote): boolean => !!q.sentAt || q.isAccepted;

function QuoteFields({ q, idPrefix }: { q?: Quote; idPrefix: string }) {
  return (
    <>
      <div>
        <Label htmlFor={`${idPrefix}-title`} optional>
          {t('Short description')}
        </Label>
        <Input id={`${idPrefix}-title`} name="title" defaultValue={q?.title} maxLength={200} placeholder={t('6.6 kW solar with 13.5 kWh battery')} />
        <FieldError name="title" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${idPrefix}-kw`}>{t('Solar size (kW)')}</Label>
          <Input id={`${idPrefix}-kw`} name="systemKw" inputMode="decimal" defaultValue={unitsToKiloInput(q?.dcWatts)} />
          <FieldError name="systemKw" />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-kwh`} optional>
            {t('Battery (kWh)')}
          </Label>
          <Input id={`${idPrefix}-kwh`} name="batteryKwh" inputMode="decimal" defaultValue={unitsToKiloInput(q?.storageWh)} />
          <FieldError name="batteryKwh" />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-total`}>{t('Total price ($, including GST)')}</Label>
          <Input id={`${idPrefix}-total`} name="total" inputMode="decimal" defaultValue={centsToInput(q?.totalCents)} required />
          <FieldError name="total" />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-deposit`} optional>
            {t('Deposit ($)')}
          </Label>
          <Input id={`${idPrefix}-deposit`} name="deposit" inputMode="decimal" defaultValue={centsToInput(q?.depositCents)} />
          <FieldError name="deposit" />
        </div>
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-notes`} optional>
          {t('Notes')}
        </Label>
        <Textarea id={`${idPrefix}-notes`} name="notes" rows={2} defaultValue={q?.notes} />
      </div>
    </>
  );
}

export async function DealTab({ ctx, header, editable, staff, manager }: { ctx: Ctx; header: OrderHeader; editable: boolean; staff: boolean; manager: boolean }) {
  const { order } = header;
  const [{ quotes, contract, deposits, defaultDepositPercent }, { changes, price }] = await Promise.all([getOrderDeal(ctx, order.id), listVariations(ctx, order.id)]);
  const api = `/api/orders/${order.id}`;
  const now = new Date();
  const accepted = quotes.find((q) => q.isAccepted);
  const openDeposit = deposits.find((d) => d.status === 'PENDING' || d.status === 'CONFIRMED');
  const pastDeposits = deposits.filter((d) => d.status === 'REJECTED' || d.status === 'WITHDRAWN');
  // Where more than one version can be meant, neither the version nor the amount is suggested.
  const paidFor = proposalMeant(quotes);
  const suggestedDeposit = paidFor?.depositCents ?? (paidFor?.totalCents ? Math.round((paidFor.totalCents * defaultDepositPercent) / 100) : null);
  const address = formatAddress(order.property);
  const pylonConnected = !!getConfig().pylon.apiToken;
  const pylonLink = address
    ? pylonDesignLink({ address, customerName: fullName(order.customer), email: order.customer.emails[0]?.email, phone: order.customer.phones[0]?.raw, orderNo: order.orderNo })
    : null;

  return (
    <div className="space-y-4">
      {/* What was agreed since stands first: it is what the customer pays by now. Operations writes it down. */}
      {changes.length > 0 && <VariationsCard changes={changes} price={price} />}
      {/* ------------------------------------------------------------------ quotes */}
      <Card>
        <CardHeader
          title={t('Proposals')}
          description={t('Each version is kept. The first one starts the design stage; sending one to the customer makes the order “Proposal sent”.')}
          actions={
            <>
              {manager && order.pylonProjectId && (
                <ActionButton
                  action={unlinkPylonAction.bind(null, order.id)}
                  variant="link"
                  confirm={t('Unlink this order from its project in Pylon? Do this only when the project was replaced in Pylon: the next project that carries this order number as its reference will be linked instead.')}
                >
                  {t('Unlink from Pylon')}
                </ActionButton>
              )}
              {editable && pylonConnected && order.pylonProjectId && (
                <ActionButton action={refreshPylonAction.bind(null, order.id)} variant="link" title={order.pylonSyncedAt ? t('Last read from Pylon {date}', { date: fmtDateTime(order.pylonSyncedAt) }) : t('Not read from Pylon yet')}>
                  {t('Refresh from Pylon')}
                </ActionButton>
              )}
              {editable && pylonConnected && !order.pylonProjectId && (
                <Modal
                  trigger={t('Link Pylon project')}
                  title={t('Link a project that already exists in Pylon')}
                  variant="link"
                  description={t('For a project that was started in Pylon without this order number as its reference. Open the project in Pylon and copy its address from the browser.')}
                >
                  <ActionForm action={linkPylonAction.bind(null, order.id)} className="space-y-4" keepValues stayOpen>
                    <div>
                      <Label htmlFor="pylon-ref">{t('Address of the project in Pylon')}</Label>
                      <Input id="pylon-ref" name="ref" placeholder={t('https://app.getpylon.com/library/…')} autoComplete="off" />
                      <FieldError name="ref" />
                      <p className="mt-1 text-xs text-slate-500">{t('Its designs become quote versions here, and what the customer signs or pays in Pylon will reach this order.')}</p>
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton>{t('Close')}</CancelButton>
                      <SubmitButton name="intent" value="check" variant="secondary" pendingLabel={t('Checking…')}>
                        {t('Check')}
                      </SubmitButton>
                      <SubmitButton name="intent" value="link" pendingLabel={t('Linking…')}>
                        {t('Link project')}
                      </SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )}
              {order.pylonProjectUrl ? (
                <a href={order.pylonProjectUrl} target="_blank" rel="noreferrer" className={buttonClass(pylonConnected ? 'primary' : 'secondary')}>
                  {t('Open in Pylon')}
                </a>
              ) : pylonLink ? (
                <a href={pylonLink} target="_blank" rel="noreferrer" className={buttonClass(pylonConnected ? 'primary' : 'secondary')} title={t('Opens Pylon at this address with reference {orderNo}', { orderNo: order.orderNo })}>
                  {t('Design in Pylon')}
                </a>
              ) : (
                <span className="text-xs text-slate-400">{t('Add the address to design in Pylon')}</span>
              )}
              {/* With Pylon connected the quote versions come from there by themselves: typing them in a second time only invites two versions that disagree. */}
              {editable && !pylonConnected && (
                <Modal trigger={t('Add quote version')} title={t('Add a quote version')} variant="primary" description={t('Enter the figures from the Pylon proposal and attach the file you send to the customer. Check that the terms and conditions are in it before it goes out.')}>
                  <ActionForm endpoint={`${api}/quotes`} className="space-y-4">
                    <QuoteFields idPrefix="new-quote" />
                    <div>
                      <Label htmlFor="new-quote-file" optional>
                        {t('Quote file (PDF)')}
                      </Label>
                      <FileInput id="new-quote-file" name="file" accept=".pdf,image/*" />
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton>{t('Add version')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )}
            </>
          }
        />
        {quotes.length === 0 ? (
          <EmptyState title={t('No proposal yet')}>
            {pylonConnected ? t('Design the system in Pylon. Each priced design appears here by itself as a quote version, and follows what you change in Pylon.') : t('Design the system in Pylon, then record the version you send to the customer here.')}
          </EmptyState>
        ) : (
          <Table head={[t('Version'), t('System|solar'), t('Total'), t('Deposit'), t('File'), t('Status'), '']}>
            {quotes.map((q) => (
              <tr key={q.id}>
                <Td>
                  <span className="font-medium text-slate-900">v{q.version}</span>
                  {q.title && <div className="max-w-48 text-xs text-slate-500">{q.title}</div>}
                  <div className="text-xs text-slate-400">{q.pylonDesignId ? t('from Pylon') : t('by {name}', { name: q.createdBy?.name ?? t('unknown') })} · {fmtDate(q.createdAt)}</div>
                </Td>
                <Td className="text-slate-700">
                  {[formatKw(q.dcWatts), q.storageWh ? t('{power} battery', { power: formatKwh(q.storageWh) }) : ''].filter(Boolean).join(' + ') || <span className="text-slate-300">—</span>}
                </Td>
                <Td className="tabular-nums text-slate-900">{formatCents(q.totalCents, q.currency) || <span className="text-slate-300">—</span>}</Td>
                <Td className="tabular-nums text-slate-700">{formatCents(q.depositCents, q.currency) || <span className="text-slate-300">—</span>}</Td>
                <Td>
                  {q.document ? (
                    <a href={`/api/documents/${q.document.id}`} target="_blank" rel="noreferrer" className="block max-w-40 truncate text-brand-700 hover:underline" title={q.document.fileName}>
                      {q.document.fileName}
                    </a>
                  ) : q.webProposalUrl ? (
                    <a href={q.webProposalUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                      {t('Web proposal')}
                    </a>
                  ) : (
                    <span className="text-slate-300">—</span>
                  )}
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {q.isAccepted && <Badge tone="green">{t('Accepted by customer')}</Badge>}
                    {q.sentAt ? <Badge tone="violet" title={fmtDateTime(q.sentAt)}>{t('Sent {date}', { date: fmtDate(q.sentAt) })}</Badge> : <Badge>{t('Not sent')}</Badge>}
                  </div>
                </Td>
                <Td className="text-right">
                  {editable && (
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {!q.isAccepted && (
                        <ActionButton
                          action={acceptQuoteAction.bind(null, q.id)}
                          confirm={t('Mark v{version} as the version the customer is going ahead with? It is the one operations will work from, and it can no longer be edited.', { version: q.version })}
                          size="sm"
                          variant={accepted ? 'ghost' : 'secondary'}
                        >
                          {t('Customer accepted')}
                        </ActionButton>
                      )}
                      {/* A wrong click is taken back here, until a signed copy or a deposit says which version it was. */}
                      {q.isAccepted && !openDeposit && contract?.quoteId !== q.id && (
                        <ActionButton action={unacceptQuoteAction.bind(null, q.id)} confirm={t('The customer has not accepted v{version} after all? No version is marked as accepted then.', { version: q.version })} size="sm" variant="ghost" saysOnPage>
                          {t('Customer has not accepted')}
                        </ActionButton>
                      )}
                      {/* Only a mark made by hand: what went out by e-mail or through Pylon did go. */}
                      {q.sentAt && q.sentVia === 'MANUAL' && !q.isAccepted && contract?.quoteId !== q.id && (
                        <ActionButton action={unsendQuoteAction.bind(null, q.id)} confirm={t('v{version} has not gone to the customer after all? It can be changed again then.', { version: q.version })} size="sm" variant="ghost" saysOnPage>
                          {t('Not sent after all')}
                        </ActionButton>
                      )}
                      {!q.sentAt && !q.isAccepted && (
                      <Modal trigger={t('Mark as sent')} title={t('Quote v{version} was sent to the customer', { version: q.version })} size="sm" variant="primary" description={t('This moves the order to Proposal sent.')}>
                        <ActionForm endpoint={`/api/quotes/${q.id}/sent`} className="space-y-4">
                          <div>
                            <Label htmlFor={`sent-${q.id}`}>{t('When was it sent?')}</Label>
                            <Input id={`sent-${q.id}`} name="sentAt" type="datetime-local" defaultValue={inputDateTime(now)} max={inputDateTime(now)} className="max-w-60" />
                            <input type="hidden" name="sentAtDefault" value={inputDateTime(now)} />
                          </div>
                          <div>
                            <Label htmlFor={`sent-file-${q.id}`} optional>
                              {q.document ? t('Replace the file with what you actually sent') : t('The file you sent')}
                            </Label>
                            <FileInput id={`sent-file-${q.id}`} name="file" accept=".pdf,image/*" />
                            <p className="mt-1 text-xs text-slate-500">{t('For example the quote pages cut from the Pylon proposal.')}</p>
                          </div>
                          <FormMessage />
                          <div className="flex justify-end gap-2">
                            <CancelButton />
                            <SubmitButton>{t('Mark as sent')}</SubmitButton>
                          </div>
                        </ActionForm>
                      </Modal>
                      )}
                      {(gone(q) ? !q.document : true) && (
                      <Modal
                        trigger={q.document ? t('Replace file') : t('Attach file')}
                        title={t('The file of quote v{version}', { version: q.version })}
                        size="sm"
                        description={
                          gone(q)
                            ? t('The proposal as it went to the customer. Operations get it with the order.')
                            : t('The PDF you will send to the customer, for example the quote pages cut from the Pylon proposal. Attach it to an e-mail from the Email tab and the version is recorded as sent when the e-mail goes out.')
                        }
                      >
                        <ActionForm endpoint={`/api/quotes/${q.id}/file`} className="space-y-4">
                          <div>
                            <Label htmlFor={`file-${q.id}`}>{t('Quote file (PDF)')}</Label>
                            <FileInput id={`file-${q.id}`} name="file" required accept=".pdf,image/*" />
                            <FieldError name="file" />
                          </div>
                          <FormMessage />
                          <div className="flex justify-end gap-2">
                            <CancelButton />
                            <SubmitButton>{q.document ? t('Replace file') : t('Attach file')}</SubmitButton>
                          </div>
                        </ActionForm>
                      </Modal>
                      )}
                      {!gone(q) && (
                        <>
                          <Modal trigger={t('Edit')} title={t('Edit quote v{version}', { version: q.version })} size="sm">
                            <ActionForm action={updateQuoteAction.bind(null, q.id)} keepValues className="space-y-4">
                              <QuoteFields q={q} idPrefix={`edit-${q.id}`} />
                              <FormMessage />
                              <div className="flex justify-end gap-2">
                                <CancelButton />
                                <SubmitButton>{t('Save')}</SubmitButton>
                              </div>
                            </ActionForm>
                          </Modal>
                          <ActionButton action={deleteQuoteAction.bind(null, q.id)} confirm={t('Delete quote v{version}?', { version: q.version })} size="sm" variant="ghost">
                            {t('Delete')}
                          </ActionButton>
                        </>
                      )}
                    </div>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* ---------------------------------------------------------------- contract */}
        <Card id="signed-copy">
          <CardHeader
            title={t('Signed copy')}
            description={t('Optional. If the customer signed something, by e-mail or on the Pylon web proposal, the signed copy is kept here. The deposit and the push to operations do not wait for it.')}
          />
          <CardBody className="space-y-4">
            {contract ? (
              <>
                <Dl
                  rows={[
                    [t('Signed on'), formatDateOnly(contract.signedOn)],
                    [t('Quote version'), contract.quote ? `v${contract.quote.version}` : null],
                    [
                      t('File'),
                      <a key="f" href={`/api/documents/${contract.document.id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                        {contract.document.fileName}
                      </a>,
                    ],
                    [t('Archived'), (contract.createdBy ? t('{date} by {name}', { date: fmtDateTime(contract.createdAt), name: contract.createdBy.name }) : contract.source === 'PYLON' ? t('{date} from Pylon', { date: fmtDateTime(contract.createdAt) }) : `${fmtDateTime(contract.createdAt)}`)],
                  ]}
                />
                {editable && (
                  <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                    <Modal trigger={t('Replace')} title={t('Replace the signed copy')} size="sm" description={t('The current one is kept in the history and no longer counts.')}>
                      <ContractForm api={api} quotes={quotes} defaultQuoteId={contract.quoteId ?? quotes[0]?.id} today={inputDate(now)} replace idPrefix="replace-contract" />
                    </Modal>
                    <Modal trigger={t('Remove')} title={t('Remove the signed copy')} size="sm" variant="danger" description={t('The file stays in the history. The stage of the order does not change.')}>
                      <ActionForm action={voidContractAction.bind(null, contract.id)} className="space-y-4">
                        <div>
                          <Label htmlFor="void-reason">{t('Why is it being removed?')}</Label>
                          <Textarea id="void-reason" name="reason" rows={2} required />
                          <FieldError name="reason" />
                        </div>
                        <FormMessage />
                        <div className="flex justify-end gap-2">
                          <CancelButton />
                          <SubmitButton variant="danger">{t('Remove signed copy')}</SubmitButton>
                        </div>
                      </ActionForm>
                    </Modal>
                  </div>
                )}
              </>
            ) : !editable ? (
              <p className="text-sm text-slate-500">{t('No signed copy has been filed.')}</p>
            ) : quotes.length === 0 ? (
              <p className="text-sm text-slate-500">{t('A signed copy is filed against a quote version. There is none yet.')}</p>
            ) : (
              <ContractForm api={api} quotes={quotes} defaultQuoteId={quotes.find((q) => q.sentAt)?.id ?? quotes[0]!.id} today={inputDate(now)} idPrefix="contract" />
            )}
          </CardBody>
        </Card>

        {/* ----------------------------------------------------------------- deposit */}
        <Card id="deposit">
          <CardHeader
            title={t('Deposit')}
            description={t('When the customer has paid, record it here with the proof of payment. Operations confirm that the money has arrived when they accept the order; the balance is collected after installation.')}
          />
          <CardBody className="space-y-4">
            {openDeposit ? (
              <>
                <Dl
                  rows={[
                    [
                      t('Status'),
                      openDeposit.status === 'CONFIRMED' ? <Badge key="s" tone="green">{t('Received')}</Badge> : <Badge key="s" tone="amber">{t('Recorded, to be confirmed by operations')}</Badge>,
                    ],
                    [t('Amount'), formatCents(openDeposit.amountCents, openDeposit.currency)],
                    // Whoever sees the account found another amount: that one counts, and the balance follows it.
                    ...(openDeposit.status === 'CONFIRMED' && openDeposit.receivedAmountCents !== null && openDeposit.receivedAmountCents !== openDeposit.amountCents
                      ? ([[t('Received'), t('{amount}, as corrected against the account', { amount: formatCents(openDeposit.receivedAmountCents, openDeposit.currency) })]] as [string, string][])
                      : []),
                    [t('Paid by'), t(DEPOSIT_METHOD_LABEL[openDeposit.method])],
                    [t('For'), accepted ? (accepted.totalCents !== null ? t('Quote v{version}, {amount}', { version: accepted.version, amount: formatCents(accepted.totalCents, accepted.currency) }) : t('Quote v{version}', { version: accepted.version })) : null],
                    [t('Recorded'), (openDeposit.submittedBy ? t('{date} by {name}', { date: fmtDateTime(openDeposit.submittedAt), name: openDeposit.submittedBy.name }) : `${fmtDateTime(openDeposit.submittedAt)}`)],
                    [
                      t('Proof'),
                      openDeposit.proofDocument ? (
                        <a key="p" href={`/api/documents/${openDeposit.proofDocument.id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                          {openDeposit.proofDocument.fileName}
                        </a>
                      ) : openDeposit.receiptUrl ? (
                        <a key="p" href={openDeposit.receiptUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                          {t('Gateway receipt')}
                        </a>
                      ) : null,
                    ],
                    ...(openDeposit.note ? [[t('Your note'), openDeposit.note] as [string, string]] : []),
                    ...(openDeposit.status === 'CONFIRMED'
                      ? ([
                          [t('Confirmed'), (openDeposit.decidedBy ? t('{date} by {name}', { date: fmtDateTime(openDeposit.decidedAt), name: openDeposit.decidedBy.name }) : `${fmtDateTime(openDeposit.decidedAt)}`)],
                        ] as [string, string][])
                      : []),
                  ]}
                />
                {staff && openDeposit.status === 'PENDING' && (
                  <div className="border-t border-slate-100 pt-3">
                    <ActionButton action={withdrawDepositAction.bind(null, openDeposit.id)} confirm={t('Withdraw this record? The order goes back to the stage before the deposit, and you can record a corrected one afterwards.')}>
                      {t('Withdraw')}
                    </ActionButton>
                  </div>
                )}
              </>
            ) : !editable ? (
              <p className="text-sm text-slate-500">{t('No deposit has been recorded.')}</p>
            ) : (
              <ActionForm endpoint={`${api}/deposit`} className="space-y-4">
                {quotes.length > 1 && (
                  <div>
                    <Label htmlFor="deposit-quote">{t('Proposal the customer accepted')}</Label>
                    <Select id="deposit-quote" name="quoteId" required defaultValue={paidFor?.id ?? ''}>
                      <option value="" disabled>
                        {t('Choose a version')}
                      </option>
                      {quotes.map((q) => (
                        <option key={q.id} value={q.id}>
                          v{q.version} · {formatCents(q.totalCents, q.currency) || t('no price')}
                          {q.title ? ` · ${q.title}` : ''}
                        </option>
                      ))}
                    </Select>
                    <FieldError name="quoteId" />
                  </div>
                )}
                {quotes.length === 0 && <Alert tone="slate">{t('There is no quote version on this order yet. You can record the deposit now; the proposal the customer accepted has to be on file before the order goes to operations.')}</Alert>}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="deposit-amount">{t('Amount paid ($)')}</Label>
                    <Input id="deposit-amount" name="amount" inputMode="decimal" required defaultValue={centsToInput(suggestedDeposit)} />
                    <FieldError name="amount" />
                  </div>
                  <div>
                    <Label htmlFor="deposit-method">{t('Paid by')}</Label>
                    <Select id="deposit-method" name="method" defaultValue="BANK_TRANSFER">
                      <option value="BANK_TRANSFER">{t(DEPOSIT_METHOD_LABEL.BANK_TRANSFER)}</option>
                      <option value="FINANCE">{t(DEPOSIT_METHOD_LABEL.FINANCE)}</option>
                    </Select>
                    <FieldError name="method" />
                  </div>
                </div>
                <div>
                  <Label htmlFor="deposit-files">{t('Payment screenshot, receipt or finance approval')}</Label>
                  <FileInput id="deposit-files" name="files" multiple required accept=".pdf,image/*" />
                  <FieldError name="files" />
                </div>
                <div>
                  <Label htmlFor="deposit-note" optional>
                    {t('Note')}
                  </Label>
                  <Textarea id="deposit-note" name="note" rows={2} placeholder={t('Payer name or reference to look for in the account')} />
                </div>
                <FormMessage />
                <SubmitButton pendingLabel={t('Recording…')}>{t('Record deposit')}</SubmitButton>
              </ActionForm>
            )}

            {pastDeposits.length > 0 && (
              <div className="border-t border-slate-100 pt-3">
                <p className="mb-1.5 text-xs font-medium text-slate-500">{t('Earlier records')}</p>
                <ul className="space-y-1.5 text-sm">
                  {pastDeposits.map((d) => (
                    <li key={d.id} className={cx('rounded-md px-3 py-2', d.status === 'REJECTED' ? 'bg-red-50 text-red-800' : 'bg-slate-50 text-slate-600')}>
                      {d.status === 'REJECTED' ? t('{amount} · not accepted by {name} on {date}', { amount: formatCents(d.amountCents, d.currency), name: d.decidedBy?.name ?? t('operations'), date: fmtDate(d.decidedAt) }) : t('{amount} · withdrawn on {date}', { amount: formatCents(d.amountCents, d.currency), date: fmtDate(d.decidedAt) })}
                      {d.status === 'REJECTED' && d.decisionNote && <p className="mt-0.5 whitespace-pre-wrap">{d.decisionNote}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

function ContractForm({ api, quotes, defaultQuoteId, today, replace, idPrefix }: { api: string; quotes: Quote[]; defaultQuoteId?: string; today: string; replace?: boolean; idPrefix: string }) {
  return (
    <ActionForm endpoint={`${api}/contract`} className="space-y-4">
      {replace && <input type="hidden" name="replace" value="true" />}
      <div>
        <Label htmlFor={`${idPrefix}-files`}>{t('Signed copy')}</Label>
        <FileInput id={`${idPrefix}-files`} name="files" multiple required accept=".pdf,image/*" />
        <p className="mt-1 text-xs text-slate-500">{t('A PDF, or photos of each signed page.')}</p>
        <FieldError name="files" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${idPrefix}-date`}>{t('Date signed')}</Label>
          <Input id={`${idPrefix}-date`} name="signedOn" type="date" required defaultValue={today} max={today} />
          <FieldError name="signedOn" />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-quote`}>{t('Quote version signed')}</Label>
          <Select id={`${idPrefix}-quote`} name="quoteId" required defaultValue={defaultQuoteId}>
            {quotes.map((q) => (
              <option key={q.id} value={q.id}>
                v{q.version} · {formatCents(q.totalCents, q.currency) || t('no price')}
                {q.sentAt ? '' : t(' (not marked as sent)')}
              </option>
            ))}
          </Select>
          <FieldError name="quoteId" />
        </div>
      </div>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel={t('Filing…')}>{replace ? t('Replace signed copy') : t('File signed copy')}</SubmitButton>
      </div>
    </ActionForm>
  );
}
