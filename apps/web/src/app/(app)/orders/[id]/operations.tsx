import { STAGE_HINT, getJobCost, getOperationsView, supplyLabel, type Ctx } from '@bluven/core';
import { getMailPause } from '@bluven/integrations';
import { AfterInstallation, JobCostCard, NoticeList, OpsItemList, OpsNotes, SupplyBadge, SupplyLines } from '@/components/operations';
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState } from '@/components/ui';
import { fmtDateTime } from '@/lib/fmt';

/**
 * What operations has arranged, for the managers to read. Only operations changes any of it,
 * on their own page of the order. The salesperson does not get this tab.
 */
export async function OperationsTab({ ctx, orderId }: { ctx: Ctx; orderId: string }) {
  const [view, mailPause] = await Promise.all([getOperationsView(ctx, orderId), getMailPause(ctx.db)]);
  const cost = view ? await getJobCost(ctx, orderId) : null;
  if (!view) {
    return (
      <Card>
        <EmptyState title="Nothing from operations yet">What operations arranges for this job appears here once they have accepted the order.</EmptyState>
      </Card>
    );
  }
  const open = view.items.filter((i) => !i.done).length;
  const withSales = view.stage === 'RETURNED' || view.stage === 'PUSHED';

  return (
    <div className="space-y-4">
      {withSales ? (
        <Alert tone="amber">
          {view.stage === 'RETURNED' ? 'Operations sent this order back to sales. What they had arranged so far is kept below.' : 'Pushed to operations again. What they had arranged before is kept below.'}
        </Alert>
      ) : (
        <Alert tone={view.stage === 'COMPLETED' ? 'green' : 'blue'}>
          {STAGE_HINT[view.stage]} Accepted {fmtDateTime(view.acceptedAt)}.
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card>
            <CardHeader
              title="What operations has arranged"
              description="Kept by operations. They work on these side by side."
              actions={open === 0 ? <Badge tone="green">All settled</Badge> : <Badge tone="slate">{open} open</Badge>}
            />
            <OpsItemList items={view.items} />
          </Card>
          {view.supply.tracked && (
            <Card>
              <CardHeader
                title="What the customer bought"
                description="Everything on the quote, and how the goods come: ordered, from stock or another way. The electrician and the date are booked once all of them are here."
                actions={<SupplyBadge state={view.supply.state} label={supplyLabel(view.supply.supply)} />}
              />
              <SupplyLines supply={view.supply} />
            </Card>
          )}
          {cost && <JobCostCard cost={cost} />}
          {view.jobDoneAt && (
            <Card>
              <CardHeader title="After the installation" description="Operations ask for the balance once the certificate of compliance is on file. The salesperson collects it; operations and finance see the account." />
              <CardBody>
                <AfterInstallation view={view} />
              </CardBody>
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Notes from operations" />
            <CardBody>
              <OpsNotes notes={view.notes} />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="E-mails to the customer" description="Sent by themselves at each step: the welcome, the dates, and the thank-you when the job is done." />
            <NoticeList notices={view.notices} pausedUntil={mailPause?.until ?? null} />
          </Card>
        </div>
      </div>
    </div>
  );
}
