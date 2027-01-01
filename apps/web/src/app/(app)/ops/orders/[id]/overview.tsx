import { acceptedBefore, latestQuoteReading, requestsOf, type OperationsView } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { OpsNotes } from '@/components/operations';
import { RequestsCard } from '@/components/requests';
import { Card, CardBody, CardHeader, Label, Textarea, cx } from '@/components/ui';
import { fmtDateTime, sentences } from '@/lib/fmt';
import { addOpsNoteAction } from '../../actions';
import { OpsBrief, SalesNotesCard, SoldCard } from './customer';
import type { OpsOrder } from './order';
import { QuoteToAccept, quoteReaderFor } from './quote';
import { JobRecordCard, TracksCard } from './tracks';

/**
 * The first section. Before the order is accepted: what the decision is made by. After that: the
 * job as its lines, each with what is to do on it, and beside them what was written about it.
 */
export async function OverviewTab({ o, base }: { o: OpsOrder; base: string }) {
  const { ctx, order, latest, view, active, pending, deciding } = o;
  // Before they accept, what the quote lists. The assistant reads it soon after the push, and again when asked.
  const [quote, reader, listStands] = pending ? await Promise.all([latestQuoteReading(ctx.db, order.id), quoteReaderFor(ctx, order.id), acceptedBefore(ctx.db, latest.id)]) : [null, undefined, false];
  const requests = await requestsOf(ctx, { orderId: order.id });
  // The job is the reader's to arrange while the order is with operations. Otherwise it is there to read.
  const theirs = !!view && active && latest.decision === 'ACCEPTED' && view.tracks.length > 0;
  const accepted = latest.decidedBy ? t('Accepted {date} by {name}.', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name }) : t('Accepted {date}.', { date: fmtDateTime(latest.decidedAt) });
  return (
    <div className={cx('grid grid-cols-1 items-start gap-4', deciding ? 'lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : 'xl:grid-cols-[minmax(0,5fr)_minmax(0,2fr)]')}>
      <div className="min-w-0 space-y-4">
        {pending && (quote || reader) && <QuoteToAccept reading={quote} reader={reader} hasList={!!view && view.supply.lines.length > 0} listStands={listStands} />}
        {deciding && <SoldCard o={o} />}
        {view && theirs && <TracksCard o={o} view={view} base={base} description={sentences(accepted, order.stage === 'IN_PROGRESS' ? '' : t('The job was done {date}.', { date: fmtDateTime(order.jobDoneAt) }))} />}
        {view && !theirs && <JobRecordCard view={view} />}
      </div>
      <div className="min-w-0 space-y-4">
        {deciding && (
          <>
            <OpsBrief o={o} />
            <SalesNotesCard o={o} />
          </>
        )}
        {requests.length > 0 && <RequestsCard requests={requests} />}
        {view && <NotesCard o={o} view={view} />}
      </div>
    </div>
  );
}

/** What operations wrote about the job. */
function NotesCard({ o, view }: { o: OpsOrder; view: OperationsView }) {
  const { order, active } = o;
  return (
    <Card id="notes">
      <CardHeader title={t('Notes on the job')} description={t('Anything out of the ordinary. The managers read them, sales does not.')} />
      <CardBody className="space-y-3">
        {active && (
          <ActionForm action={addOpsNoteAction.bind(null, order.id)} className="space-y-2">
            <Label htmlFor="ops-note">{t('Add a note')}</Label>
            <Textarea id="ops-note" name="body" rows={2} required />
            <FieldError name="body" />
            <FormMessage />
            <SubmitButton pendingLabel={t('Saving…')}>{t('Add note')}</SubmitButton>
          </ActionForm>
        )}
        <OpsNotes notes={view.notes} />
      </CardBody>
    </Card>
  );
}
