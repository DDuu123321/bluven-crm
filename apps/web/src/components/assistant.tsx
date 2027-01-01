// What the assistant wrote or read, shown the same way wherever it appears. Everything here is
// labelled as the assistant's work, so nobody takes it for something a colleague checked.
import { formatCents } from '@bluven/core/domain';
import { HINT_LABEL, writtenForOthers, type BillReadingView, type HandoffBrief, type OrderBills, type OrderSummaryView, type WritesIn } from '@bluven/integrations';
import { pageLanguage, retell, t } from '#i18n';
import { ActionButton, ActionForm, FormMessage, SubmitButton } from '@/components/client';
import { Badge, Card, CardBody, CardHeader, Dl } from '@/components/ui';
import { fmtDateTime, formatDateOnly, sentenceGap } from '@/lib/fmt';
import type { ActionResult } from '@/lib/action-types';

type Action = () => Promise<ActionResult>;

function Items({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h3 className="text-xs font-medium text-slate-500">{title}</h3>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-slate-800">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** The small print under anything the assistant produced. */
export function AssistantNote({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-slate-500">{children}</p>;
}

/** For what was written before the assistant wrote both languages. */
function OtherLanguageNote() {
  return <p className="text-xs text-amber-700">{pageLanguage() === 'zh' ? t('This is in English only so far. Press “Write again” to have it in Chinese as well.') : t('This is in Chinese only so far. Press “Write again” to have it in English as well.')}</p>;
}

/**
 * The summary of an order. `write` is the action that writes it (again); without it the card is
 * read-only. `hintAction` takes or dismisses a suggested property detail. Writing takes about half
 * a minute, in which the person may well look at another tab: `orderId` is what the button knows
 * the work by when they come back.
 */
export function SummaryCard({ summary, available, write, hintAction, orderId }: { summary: OrderSummaryView | null; available: boolean; write?: Action; hintAction?: (formData: FormData) => Promise<ActionResult>; orderId?: string }) {
  if (!summary && (!available || !write)) return null;
  // Nothing written yet: one line that offers to write it, so that it does not take the best place on the page.
  if (!summary) {
    return (
      <Card id="summary" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-[13px] font-semibold tracking-[-0.005em] text-slate-900">
            {t('Summary')} <Badge tone="violet">{t('Written by AI')}</Badge>
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{t('No summary yet. The assistant writes one from everything on record: the enquiry, the timeline, the e-mails, the quote and the bill. It takes about half a minute.')}</p>
        </div>
        <ActionButton action={write!} size="sm" workName={orderId && `summary:${orderId}`}>
          {t('Write a summary')}
        </ActionButton>
      </Card>
    );
  }
  return (
    <Card id="summary">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {t('Summary')}{' '}<Badge tone="violet">{t('Written by AI')}</Badge>
            {summary.outOfDate && (summary.onItsWay ? <Badge>{t('Being brought up to date')}</Badge> : <Badge tone="amber">{t('Not up to date')}</Badge>)}
          </span>
        }
        actions={
          available &&
          write && (
            <ActionButton action={write} size="sm" workName={orderId && `summary:${orderId}`}>
              {t('Write again')}
            </ActionButton>
          )
        }
      />
      <CardBody className="space-y-3">
          <p className="text-sm font-medium text-slate-900">{summary.content.headline}</p>
          {summary.content.situation && <p className="text-sm text-slate-800">{summary.content.situation}</p>}
          {summary.content.nextStep && (
            <p className="rounded-md bg-brand-50 px-3 py-2 text-sm text-slate-900 ring-1 ring-brand-200 ring-inset">
              <span className="font-medium">{t('Next:')}</span>
              {sentenceGap()}
              {summary.content.nextStep}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Items title={t('What the customer wants')} items={summary.content.wants} />
            <Items title={t('Concerns and open questions')} items={summary.content.concerns} />
          </div>
          <Items title={t('What we promised')} items={summary.content.promises} />
          {summary.content.facts.length > 0 && (
            <div>
              <h3 className="mb-1 text-xs font-medium text-slate-500">{t('Worth knowing')}</h3>
              <Dl
                rows={summary.content.facts.map((f) => [
                  f.label,
                  <span key={f.label}>
                    {f.value} <span className="text-xs text-slate-400">· {f.source}</span>
                  </span>,
                ])}
              />
            </div>
          )}
          {hintAction && summary.hints.length > 0 && (
            <div className="rounded-md border border-dashed border-slate-300 px-3 py-2">
              <h3 className="text-xs font-medium text-slate-500">{t('The property record is missing these. Take them over?')}</h3>
              <ul className="mt-1.5 space-y-1.5">
                {summary.hints.map((h) => (
                  <li key={`${h.field}=${h.value}`}>
                    <ActionForm action={hintAction} className="flex flex-wrap items-center gap-2 text-sm">
                      <input type="hidden" name="field" value={h.field} />
                      <input type="hidden" name="value" value={h.value} />
                      <span className="text-slate-800">
                        {t(HINT_LABEL[h.field])}: <span className="font-medium">{t(h.value)}</span> <span className="text-xs text-slate-400">· {h.source}</span>
                      </span>
                      <SubmitButton size="sm" variant="secondary" name="intent" value="use" pendingLabel="…">
                        {t('Use')}
                      </SubmitButton>
                      <SubmitButton size="sm" variant="ghost" name="intent" value="dismiss" pendingLabel="…">
                        {t('Dismiss')}
                      </SubmitButton>
                      <FormMessage className="py-1 text-xs" />
                    </ActionForm>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {write && available && summary.otherLanguage && <OtherLanguageNote />}
          <AssistantNote>
            {summary.generatedByName ? summary.outOfDate ? t('Written {date} at {generatedByName}’s request, from what was on record then. Something has been added since. It can be wrong: check the timeline before relying on a detail.', { date: fmtDateTime(summary.generatedAt), generatedByName: summary.generatedByName }) : t('Written {date} at {generatedByName}’s request, from what was on record then. It can be wrong: check the timeline before relying on a detail.', { date: fmtDateTime(summary.generatedAt), generatedByName: summary.generatedByName }) : summary.outOfDate ? t('Written {date} automatically, after the customer wrote, from what was on record then. Something has been added since. It can be wrong: check the timeline before relying on a detail.', { date: fmtDateTime(summary.generatedAt) }) : t('Written {date} automatically, after the customer wrote, from what was on record then. It can be wrong: check the timeline before relying on a detail.', { date: fmtDateTime(summary.generatedAt) })}
          </AssistantNote>
      </CardBody>
    </Card>
  );
}

/** The brief for operations, section by section. */
export function BriefSections({ brief }: { brief: HandoffBrief }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-900">{brief.overview}</p>
      <Items title={t('What is to be installed')} items={brief.system} />
      <Items title={t('The site')} items={brief.site} />
      <Items title={t('The customer')} items={brief.customer} />
      <Items title={t('Promised by sales')} items={brief.promises} />
      {brief.open.length > 0 && (
        <div className="rounded-md bg-amber-50 px-3 py-2 ring-1 ring-amber-200 ring-inset">
          <Items title={t('To check before booking')} items={brief.open} />
        </div>
      )}
    </div>
  );
}

/** The brief of one submission with its small print, or what to expect while there is none yet. */
export function BriefCard({ brief, writtenAt, available, automatic, writesIn, write, orderId }: { brief: HandoffBrief | null; writtenAt: Date | null; available: boolean; automatic: boolean; writesIn: WritesIn; write?: Action; orderId?: string }) {
  if (!brief && !available) return null;
  return (
    <Card id="brief">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {t('Brief for operations')}{' '}<Badge tone="violet">{t('Written by AI')}</Badge>
          </span>
        }
        actions={
          available &&
          write && (
            <ActionButton action={write} size="sm" workName={orderId && `brief:${orderId}`}>
              {brief ? t('Write again') : t('Write it now')}
            </ActionButton>
          )
        }
      />
      <CardBody className="space-y-3">
        {brief ? (
          <>
            <BriefSections brief={brief} />
            {write && available && writtenForOthers(brief.overview, pageLanguage(), writesIn) && <OtherLanguageNote />}
            <AssistantNote>{t('Written {date} from the order as it was pushed. It can be wrong or incomplete: the documents and the timeline are the record.', { date: fmtDateTime(writtenAt) })}</AssistantNote>
          </>
        ) : (
          <p className="text-sm text-slate-500">{automatic ? t('The brief is being written. It appears here within a minute or two of the push.') : t('No brief has been written for this submission.')}</p>
        )}
      </CardBody>
    </Card>
  );
}

function BillFacts({ r }: { r: BillReadingView }) {
  return (
    <Dl
      rows={[
        [t('Retailer'), r.retailer],
        ['NMI', r.nmi],
        [t('Period'), r.periodFrom && r.periodTo ? t('{from} to {to}', { from: formatDateOnly(r.periodFrom), to: formatDateOnly(r.periodTo) }) : null],
        [t('Usage'), r.usageKwh !== null ? (r.dailyKwh !== null ? t('{usageKwh} kWh · {dailyKwh} kWh a day', { usageKwh: r.usageKwh, dailyKwh: r.dailyKwh }) : t('{usageKwh} kWh', { usageKwh: r.usageKwh })) : r.dailyKwh !== null ? t('{dailyKwh} kWh a day', { dailyKwh: r.dailyKwh }) : null],
        [t('Amount'), r.amountCents !== null ? formatCents(r.amountCents) : null],
        [t('Tariff'), t(r.tariff)],
        ...(r.exportKwh !== null ? [[t('Solar export'), t('{exportKwh} kWh (they already have solar)', { exportKwh: r.exportKwh })] as [string, string]] : []),
        ...(r.accountHolder ? [[t('Account holder'), r.accountHolder] as [string, string]] : []),
        ...(r.notes ? [[t('Notes'), retell(r.notes)] as [string, string]] : []),
      ]}
    />
  );
}

/**
 * What was read from the order's electricity bills. `read` reads a bill (again) and `takeValue`
 * puts the bill's meter number or retailer into the property; without them the card is read-only.
 */
export function BillsCard({ bills, available, read, takeValue }: { bills: OrderBills; available: boolean; read?: (documentId: string) => Action; takeValue?: (readingId: string, field: 'nmi' | 'retailer') => Action }) {
  if (bills.readings.length === 0 && (bills.unread.length === 0 || !available)) return null;
  return (
    <Card id="bills">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {t('Electricity bill')}{' '}<Badge tone="violet">{t('Read by AI')}</Badge>
          </span>
        }
      />
      <ul className="divide-y divide-slate-100">
        {bills.readings.map((r) => (
          <li key={r.id} className="space-y-2 px-5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <a href={`/api/documents/${r.documentId}`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
                {r.fileName}
              </a>
              {available && read && (
                <ActionButton action={read(r.documentId)} size="sm" variant="ghost" workName={`bill:${r.documentId}`}>
                  {t('Read again')}
                </ActionButton>
              )}
            </div>
            {!r.isBill ? (
              <p className="text-sm text-amber-800">{retell(r.notes) || t('This does not look like an electricity bill.')}</p>
            ) : (
              <>
                <BillFacts r={r} />
                {r.addressMatch === 'no' && (
                  <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200 ring-inset">
                    {t('The bill is for {supplyAddress}, which is not the address of this order. Nothing was filled in from it automatically.', { supplyAddress: r.supplyAddress })}
                  </p>
                )}
                {r.addressMatch === 'unknown' && (r.missing.nmi || r.missing.retailer) && (
                  <p className="text-xs text-slate-500">{t('The address on this bill could not be compared with the address of this order, so nothing was filled in from it automatically.')}</p>
                )}
                {r.filled.length > 0 && <p className="text-xs text-slate-500">{t('Filled in on the property from this bill: {filled}.', { filled: r.filled.map((f) => (f === 'nmi' ? 'NMI' : retell(f))).join(t(', ')) })}</p>}
                {/* Whatever the comparison of the addresses said, a person can take a value over: when the property has another one, and when it has none. */}
                {(['nmi', 'retailer'] as const).map(
                  (field) =>
                    (r.differs[field] || r.missing[field]) && (
                      <div key={field} className="flex flex-wrap items-center gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200 ring-inset">
                        <span>
                          {r.differs[field] ? (field === 'nmi' ? t('The property has another NMI than this bill ({label}).', { label: r[field] }) : t('The property has another retailer than this bill ({label}).', { label: r[field] })) : (field === 'nmi' ? t('The property has no NMI yet. This bill shows {label}.', { label: r[field] }) : t('The property has no retailer yet. This bill shows {label}.', { label: r[field] }))}
                        </span>
                        {takeValue && (
                          <ActionButton action={takeValue(r.id, field)} size="sm">
                            {t('Use the bill’s')}
                          </ActionButton>
                        )}
                      </div>
                    ),
                )}
              </>
            )}
          </li>
        ))}
        {available &&
          bills.unread.map((u) => (
            <li key={u.documentId} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
              <span className="text-slate-700">
                {u.fileName} <span className="text-xs text-slate-400">· {u.readable ? t('not read yet') : t('only PDFs and pictures can be read')}</span>
              </span>
              {u.readable && read && (
                <ActionButton action={read(u.documentId)} size="sm" workName={`bill:${u.documentId}`}>
                  {t('Read now')}
                </ActionButton>
              )}
            </li>
          ))}
      </ul>
      <CardBody className="border-t border-slate-100 py-2">
        <AssistantNote>{t('Read from the file by the assistant. Check the bill itself before using a number in a design.')}</AssistantNote>
      </CardBody>
    </Card>
  );
}
