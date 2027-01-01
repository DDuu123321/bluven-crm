import { STAGE_HINT, getJobCost, getOperationsView, getOrderInvoices, seesCosts, supplyLabel, type Ctx, type SessionUser } from '@bluven/core';
import { getMailPause } from '@bluven/integrations';
import { t } from '#i18n';
import { InvoiceCard } from '@/components/invoices';
import { AfterInstallation, JobCostCard, NoticeList, OpsItemList, OpsNotes, SupplyBadge, SupplyLines } from '@/components/operations';
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState } from '@/components/ui';
import { fmtDateTime } from '@/lib/fmt';

/**
 * What operations has arranged, for the managers to read. Only operations changes any of it,
 * on their own page of the order. The salesperson does not get this tab, unless they look after
 * customers after the sale as well; the costs stay with those who see costs.
 */
export async function OperationsTab({ ctx, user, orderId }: { ctx: Ctx; user: SessionUser; orderId: string }) {
  const [view, mailPause] = await Promise.all([getOperationsView(ctx, orderId), getMailPause(ctx.db)]);
  const [cost, invoices] = view ? await Promise.all([seesCosts(user) ? getJobCost(ctx, orderId) : null, getOrderInvoices(ctx, orderId)]) : [null, null];
  if (!view) {
    return (
      <Card>
        <EmptyState title={t('Nothing from operations yet')}>{t('What operations arranges for this job appears here once they have accepted the order.')}</EmptyState>
      </Card>
    );
  }
  const open = view.items.filter((i) => !i.done).length;
  const withSales = view.stage === 'RETURNED' || view.stage === 'PUSHED';

  return (
    <div className="space-y-4">
      {withSales ? (
        <Alert tone="amber">
          {view.stage === 'RETURNED' ? t('Operations sent this order back to sales. What they had arranged so far is kept below.') : t('Pushed to operations again. What they had arranged before is kept below.')}
        </Alert>
      ) : (
        <Alert tone={view.stage === 'COMPLETED' ? 'green' : 'blue'}>
          {t('{label} Accepted {date}.', { label: t(STAGE_HINT[view.stage]), date: fmtDateTime(view.acceptedAt) })}
        </Alert>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card>
            <CardHeader
              title={t('What operations has arranged')}
              description={t('Kept by operations. They work on these side by side.')}
              actions={open === 0 ? <Badge tone="green">{t('All settled')}</Badge> : <Badge tone="slate">{t('{open} open', { open })}</Badge>}
            />
            <OpsItemList items={view.items} />
          </Card>
          {view.supply.tracked && (
            <Card>
              <CardHeader
                title={t('What the customer bought')}
                description={t('Everything on the quote, and how the goods come: ordered, from stock or another way. The electrician and the date are booked once all of them are here.')}
                actions={view.supply.closed ? undefined : <SupplyBadge state={view.supply.state} label={supplyLabel(view.supply.supply)} />}
              />
              <SupplyLines supply={view.supply} />
            </Card>
          )}
          {cost && <JobCostCard cost={cost} />}
          {invoices?.live && <InvoiceCard invoice={invoices.live} />}
          {view.jobDoneAt && (
            <Card>
              <CardHeader title={t('After the installation')} description={t('The customer is asked for the balance by e-mail when the job is done. What is not paid by its day goes to the salesperson to collect; operations and finance see the account.')} />
              <CardBody>
                <AfterInstallation view={view} />
              </CardBody>
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader title={t('Notes from operations')} />
            <CardBody>
              <OpsNotes notes={view.notes} />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={t('E-mails to the customer')} description={t('Sent by themselves at each step: the welcome, the dates, the thank-you when the job is done, and the invoice with the final payment.')} />
            <NoticeList notices={view.notices} pausedUntil={mailPause?.until ?? null} />
          </Card>
        </div>
      </div>
    </div>
  );
}
