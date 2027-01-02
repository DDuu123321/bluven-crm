import type { ReactNode } from 'react';
import { BEST_TIME_LABEL, DEPOSIT_METHOD_LABEL, dateOnlyString, formatCents, formatKw, formatKwh, parseDateOnly, type LeadDetails } from '@bluven/core';
import { assistantConfigured, getAssistantSettings, getOrderBills, getOrderSummary, storedBrief } from '@bluven/integrations';
import { pageLanguage, retell, t } from '#i18n';
import { BillsCard, BriefCard, SummaryCard } from '@/components/assistant';
import { ActionButton } from '@/components/client';
import { CorrectDepositModal } from '@/components/deposit-correction';
import { RefreshSoon } from '@/components/refresh-soon';
import { Badge, Card, CardBody, CardHeader, Dl, LinkButton } from '@/components/ui';
import { fmtDateTime, formatDateOnly } from '@/lib/fmt';
import { summariseAction, writeBriefAction } from '../../../orders/[id]/actions';
import { hasRebateAction } from '../../actions';
import type { OpsOrder } from './order';

/** Who the customer is, what the site is like and what sales agreed with them. */
export async function CustomerTab({ o }: { o: OpsOrder }) {
  const { ctx, order, latest, snap, deciding } = o;
  const lead = snap.order.leadDetails as LeadDetails;
  const [summary, bills] = await Promise.all([getOrderSummary(ctx, order.id, pageLanguage()), getOrderBills(ctx, order.id, pageLanguage())]);
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <Card>
          <CardHeader
            title={t('Customer')}
            actions={
              <LinkButton href={`/customers/${order.customerId}`} size="sm">
                {t('Everything about them')}
              </LinkButton>
            }
          />
          <CardBody>
            <Dl
              rows={[
                [t('Name|person'), snap.customer.name],
                [t('Phone'), snap.customer.phones.join(', ')],
                [t('Email'), snap.customer.emails.join(', ')],
                [t('Best time to contact'), lead.bestTime ? (t(BEST_TIME_LABEL[lead.bestTime as keyof typeof BEST_TIME_LABEL]) ?? lead.bestTime) : null],
                [t('Notes'), snap.customer.notes ? <span key="n" className="whitespace-pre-wrap">{snap.customer.notes}</span> : null],
              ]}
            />
          </CardBody>
        </Card>
        <SiteCard o={o} />
        <BillsCard bills={bills} available={false} />
      </div>
      <div className="space-y-4">
        {/* Before the order is accepted these are what is decided by, and stand on the first section. */}
        {!deciding && (
          <>
            <SoldCard o={o} />
            <SalesNotesCard o={o} />
            <OpsBrief o={o} />
          </>
        )}
        {/* Operations read it to decide, so it is there as soon as it is written. */}
        {summary?.onItsWay && <RefreshSoon />}
        <SummaryCard summary={summary} available={assistantConfigured()} write={o.arranges ? summariseAction.bind(null, order.id) : undefined} orderId={order.id} />
        <Card>
          <CardHeader title={t('Checklist at the time of the push')} description={t('Submission {version}, pushed {date}', { version: latest.version, date: fmtDateTime(latest.pushedAt) })} />
          <ul className="divide-y divide-slate-100">
            {snap.checklist.map((item) => (
              <li key={item.key} className="flex items-start justify-between gap-3 px-5 py-2.5 text-sm">
                <div>
                  <p className="font-medium text-slate-900">{t(item.label)}</p>
                  <p className="text-slate-500">{retell(item.detail)}</p>
                </div>
                {latest.returnMissing.includes(item.key) ? <Badge tone="red">{t('Flagged')}</Badge> : <Badge tone="green">{t('Provided')}</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

/** The house, as sales described it with the push. */
export function SiteCard({ o }: { o: OpsOrder }) {
  const { property } = o.snap;
  return (
    <Card>
      <CardHeader title={t('Site')} />
      <CardBody>
        <Dl
          rows={[
            [t('Address'), property.address],
            [t('Property type'), property.propertyType && t(property.propertyType)],
            ['NMI', property.nmi],
            [t('Retailer'), property.retailer],
            [t('Supply'), property.phase && t(property.phase)],
            [t('Roof'), property.roofType && t(property.roofType)],
            [t('Storeys'), property.storeys],
            [t('Site notes'), property.notes ? <span key="n" className="whitespace-pre-wrap">{property.notes}</span> : null],
          ]}
        />
      </CardBody>
    </Card>
  );
}

/** What was sold, the deposit, and whether the job comes with a rebate. */
export function SoldCard({ o }: { o: OpsOrder }) {
  const { header, order, snap, view, canAddFiles, arranges } = o;
  const dep = snap.deposit;
  // What the submission said is how it was when the order was pushed. What was received may have been corrected since.
  const live = view?.deposit ?? null;
  const depositCents = live?.receivedCents ?? dep?.amountCents ?? null;
  const agreedCents = view?.balance.expected.totalCents ?? null;
  // Sales says before the push whether the job comes with a rebate. Operations can correct it while the order is with them.
  const hasRebate = order.hasRebate;
  return (
    <Card>
      <CardHeader title={t('What was sold')} />
      <CardBody>
        <Dl
          rows={[
            [t('System|solar'), snap.quote ? [formatKw(snap.quote.dcWatts), snap.quote.storageWh ? t('{power} battery', { power: formatKwh(snap.quote.storageWh) }) : ''].filter(Boolean).join(' + ') : null],
            [t('Description'), snap.quote?.title],
            [t('Quote version'), snap.quote ? `v${snap.quote.version}` : null],
            [t('Total price'), snap.quote ? formatCents(snap.quote.totalCents, snap.quote.currency) : null],
            // What was agreed since is in the balance below, so what the customer pays in all is said as well.
            ...(agreedCents !== null && snap.quote && agreedCents !== snap.quote.totalCents ? ([[t('With the changes agreed since'), formatCents(agreedCents, snap.quote.currency)]] as [string, ReactNode][]) : []),
            ...(snap.contract ? ([[t('Signed copy on file'), t('signed {date}', { date: formatDateOnly(parseDateOnly(snap.contract.signedOn)) })]] as [string, ReactNode][]) : []),
            [
              t('Deposit'),
              dep ? (
                <span key="d" className="flex flex-wrap items-center gap-2">
                  {formatCents(depositCents ?? dep.amountCents, dep.currency)} · {t(DEPOSIT_METHOD_LABEL[dep.method as keyof typeof DEPOSIT_METHOD_LABEL]) ?? dep.method}
                  {header.deposit === 'CONFIRMED' ? <Badge tone="green">{t('Confirmed as received')}</Badge> : <Badge tone="amber">{t('To be confirmed when you accept')}</Badge>}
                  {arranges && live?.confirmed && live.receivedCents !== null && (
                    <CorrectDepositModal
                      deposit={{ id: live.id, receivedCents: live.receivedCents, receivedOn: dateOnlyString(live.receivedOn) || undefined, bankReference: live.bankReference }}
                      orderNo={order.orderNo}
                      today={o.today}
                      variant="link"
                    />
                  )}
                </span>
              ) : null,
            ],
            ...(live && live.receivedCents !== null && live.receivedCents !== live.recordedCents
              ? ([[t('Recorded by sales'), t('{amount}, corrected since', { amount: formatCents(live.recordedCents, live.currency) })]] as [string, ReactNode][])
              : []),
            ...(dep?.note ? ([[t('Note on the deposit'), <span key="n" className="whitespace-pre-wrap">{dep.note}</span>]] as [string, ReactNode][]) : []),
            [t('Balance to collect'), (agreedCents ?? snap.quote?.totalCents) != null && depositCents !== null ? formatCents(Math.max(0, (agreedCents ?? snap.quote!.totalCents!) - depositCents), snap.quote?.currency) : null],
            [
              t('Rebate'),
              <span key="r" className="flex flex-wrap items-center gap-2">
                {hasRebate === null ? t('Sales did not say. Handled as a job with a rebate.') : hasRebate ? t('The job comes with a rebate') : t('No rebate on this job')}
                {arranges && canAddFiles && !view?.rebate.appliedAt && (
                  <ActionButton
                    action={hasRebateAction.bind(null, order.id, hasRebate === false ? 'yes' : 'no')}
                    variant="link"
                    confirm={hasRebate === false ? t('Change this job to one with a rebate? You will be reminded to apply for it after the installation.') : t('Change this job to one without a rebate? The step of applying for it is left out.')}
                  >
                    {hasRebate === false ? t('There is one after all') : t('There is none')}
                  </ActionButton>
                )}
              </span>,
            ],
          ]}
        />
      </CardBody>
    </Card>
  );
}

/** What the salesperson wrote for operations with the push. */
export function SalesNotesCard({ o }: { o: OpsOrder }) {
  const { snap } = o;
  if (!snap.order.notes) return null;
  return (
    <Card>
      <CardHeader title={t('Notes from sales')} />
      <CardBody>
        <p className="text-sm leading-relaxed whitespace-pre-wrap text-slate-800">{snap.order.notes}</p>
      </CardBody>
    </Card>
  );
}

/** The assistant's brief of the job. */
export async function OpsBrief({ o }: { o: OpsOrder }) {
  const { ctx, order, latest } = o;
  const settings = await getAssistantSettings(ctx.db);
  const available = assistantConfigured();
  // Shortly after a push the brief is on its way; later, a missing one has to be asked for.
  const onItsWay = available && latest.decision === 'PENDING' && new Date().getTime() - latest.pushedAt.getTime() < 10 * 60_000 && settings.autoBrief;
  return <BriefCard brief={storedBrief(latest.brief, pageLanguage())} writtenAt={latest.briefAt} available={available} automatic={onItsWay} writesIn={settings.writesIn} write={writeBriefAction.bind(null, order.id)} orderId={order.id} />;
}
