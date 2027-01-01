import type { ReactNode } from 'react';
import { LINE_KIND_LABEL, lineKey, partsWords, type AcceptedReading, type Ctx } from '@bluven/core';
import { assistantConfigured, getQuoteReading } from '@bluven/integrations';
import { pageLanguage, t } from '#i18n';
import { ActionButton } from '@/components/client';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui';
import { sentenceGap } from '@/lib/fmt';
import { readQuoteAction } from '../../actions';
import { AssistantNotes, readingNotes, readingWords } from './equipment';

/** Has the assistant read the accepted quote, or read it again. Only where the assistant is set up. */
export function QuoteReader({ orderId, read, waiting }: { orderId: string; read: boolean; waiting: boolean }) {
  return (
    <>
      {waiting && <span>{t('The assistant reads it within a few minutes of the push.')}</span>}
      <ActionButton
        action={readQuoteAction.bind(null, orderId)}
        variant="link"
        size="sm"
        // What was read before is gone once it is read again, so a slip of the hand is asked first.
        confirm={read ? t('Read the quote again? What the assistant reads now takes the place of what it read before. If that differs from the job’s list, the list is to be checked again before anything more is ordered.') : undefined}
      >
        {read ? t('Read it again') : t('Read the quote')}
      </ActionButton>
    </>
  );
}

/** The same for an order, or nothing where the assistant is not set up. It reads the quote soon after the push. */
export async function quoteReaderFor(ctx: Ctx, orderId: string): Promise<ReactNode> {
  if (!assistantConfigured()) return undefined;
  const quote = await getQuoteReading(ctx, orderId, pageLanguage());
  return quote ? <QuoteReader orderId={orderId} read={!!quote.reading} waiting={quote.waiting} /> : undefined;
}

/**
 * What the quote of the submission waiting to be accepted lists, as the assistant read it. To
 * read only: once the order is accepted, a job's empty list is taken from it and checked. A job
 * that has a list already, from a submission accepted before, keeps it, to be checked against
 * this quote. Where that was this very submission, whose acceptance was taken back, the list
 * stands as it is.
 */
export function QuoteToAccept({
  reading,
  reader,
  hasList,
  listStands,
}: {
  reading: AcceptedReading | null;
  reader?: ReactNode;
  /** The order has a job whose list has something on it, from a submission accepted before. */
  hasList: boolean;
  /** That was this very submission, and its acceptance was taken back: the list was made from this quote. */
  listStands: boolean;
}) {
  const notes = readingNotes(reading);
  const onAccept = hasList
    ? listStands
      ? t('This job already has a list, from when this submission was accepted before: accepting the order leaves it as it is.')
      : t('This job already has a list: accepting the order keeps it, and marks it to be checked against this quote before anything more is ordered.')
    : t('When you accept the order, the job’s list is taken from it, and you check it before anything is ordered.');
  return (
    <Card id="quote-lists">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {t('What the quote lists')}
            {reading && reading.design.length > 0 && <Badge tone="violet">{t('From Pylon')}</Badge>}
            {!(reading?.status === 'READ' && !reading.readAt) && <Badge tone="violet">{t('Read by AI')}</Badge>}
          </span>
        }
        description={`${reading?.status === 'READ' ? readingWords(reading) : t('As the assistant reads it from the quote of this submission.')}${sentenceGap()}${onAccept}`}
      />
      {reading?.status === 'READ' && reading.items.length > 0 ? (
        <ul className="divide-y divide-slate-100">
          {reading.items.map((item, i) => (
            <li key={i} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-5 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">
                  {item.quantity} × {item.name}
                </p>
                {item.parts ? (
                  <p className="text-xs text-slate-500">{partsWords(item)}</p>
                ) : (
                  item.equipmentId && lineKey(item.text) !== lineKey(item.name) && <p className="text-xs text-slate-500">{t('On the quote: {text}', { text: item.text })}</p>
                )}
              </div>
              {item.kind !== 'GOODS' ? <Badge>{t(LINE_KIND_LABEL[item.kind])}</Badge> : !item.equipmentId && <Badge tone="amber">{t('Not in the catalogue')}</Badge>}
            </li>
          ))}
        </ul>
      ) : (
        <CardBody className="text-sm text-slate-600">{reading?.status === 'READ' ? t('The quote was read, but nothing on it could be listed.') : readingWords(reading)}</CardBody>
      )}
      {notes && (
        <CardBody className="border-t border-slate-100 text-sm text-slate-700">
          <AssistantNotes notes={notes} />
        </CardBody>
      )}
      {((reading?.documentIds.length ?? 0) > 0 || reader) && (
        <CardBody className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 text-sm">
          {(reading?.documentIds ?? []).map((documentId, i) => (
            <a key={documentId} href={`/api/documents/${documentId}`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
              {i > 0 ? t('Open the quote ({n})', { n: i + 1 }) : t('Open the quote')}
            </a>
          ))}
          {reader && <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">{reader}</span>}
        </CardBody>
      )}
    </Card>
  );
}
