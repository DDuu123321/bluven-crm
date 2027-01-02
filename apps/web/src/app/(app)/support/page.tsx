import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { REQUEST_CHANNEL_LABEL, REQUEST_LISTS, REQUEST_LIST_LABEL, can, listIgnoredSenders, listRequests, requestListCounts, requestNews, type RequestList } from '@bluven/core';
import { supportMailboxes, zohoSettings } from '@bluven/integrations';
import { rich, t } from '#i18n';
import { ActionForm, FormMessage, SubmitButton } from '@/components/client';
import { NewsBadge } from '@/components/customer-news';
import { NewRequest, RequestBadge, RequestVisitLine, requestWith } from '@/components/requests';
import { Alert, Badge, Card, EmptyState, Input, PageHeader, Pagination, Table, Tabs, Td, buttonClass } from '@/components/ui';
import { fmtDate, fmtDateTime, relativeTime, sentenceGap } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { allowSenderAction } from './actions';

export const generateMetadata = pageTitle('Requests|customers');

/** What customers got in touch about: everything for after-sales and the managers, for the others what concerns them. */
export default async function RequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'customers.view')) notFound();
  const sp = await searchParams;
  const asked = one(sp.list);
  const list: RequestList = REQUEST_LISTS.find((l) => l === asked) ?? 'todo';
  const q = (one(sp.q) ?? '').trim();
  const works = can(user, 'support.work');
  const [result, counts, mailboxes, leftOut] = await Promise.all([
    listRequests(ctx, { list, q, page: Number(one(sp.page) ?? '1') || 1 }),
    requestListCounts(ctx),
    works && zohoSettings() ? supportMailboxes(ctx.db) : null,
    works ? listIgnoredSenders(ctx) : [],
  ]);
  const now = new Date();
  const out = mailboxes?.filter((m) => m.needsReconnect) ?? [];
  // Which of them a customer wrote on since this person last looked.
  const news = await requestNews(ctx, result.rows.map((r) => r.id));

  return (
    <>
      <PageHeader
        title={t('Requests|customers')}
        description={
          works
            ? t('What customers got in touch about. An e-mail to the after-sales address opens a request by itself; a call or a visit is entered by hand.')
            : rich(t('The requests of customers that were passed on to you, and those you may read. To enter a new one, find the <a>customer</a> first.'), { a: (c) => <Link href="/customers" className="font-medium text-brand-700 hover:underline">{c}</Link> })
        }
        actions={works && <NewRequest />}
      />

      {mailboxes && (mailboxes.length === 0 || out.length > 0) && (
        <div className="mb-4 space-y-2">
          {mailboxes.length === 0 && (
            <Alert tone="blue" title={t('No mailbox is connected for after-sales yet')}>
              {t('Until one is, e-mails to the after-sales address do not arrive here.')}
              {sentenceGap()}
              <Link href="/account/email" className="font-medium underline">
                {t('Set it up under “Your mailbox”')}
              </Link>
            </Alert>
          )}
          {out.map((m) => (
            <Alert key={m.id} tone="red" title={t('The after-sales mailbox {address} has to be connected again', { address: m.address })}>
              {t('New e-mails are not arriving. Whoever connected it does that under their account.')}
            </Alert>
          ))}
        </div>
      )}

      <Tabs current={q ? '' : list} tabs={REQUEST_LISTS.map((l) => ({ key: l, label: t(REQUEST_LIST_LABEL[l]), href: l === 'todo' ? '/support' : `/support?list=${l}`, count: l === 'closed' ? undefined : counts[l] }))} />

      <Form action="/support" className="mb-4 flex flex-wrap items-center gap-2">
        <Input name="q" type="search" defaultValue={q} aria-label={t('Search requests')} placeholder={t('Search by request number, name, phone, e-mail, address or order number')} className="max-w-md" />
        <button type="submit" className={buttonClass('secondary')}>
          {t('Search')}
        </button>
        {q && (
          <Link href="/support" className="text-xs text-slate-500 hover:text-slate-800">
            {t('Clear the search')}
          </Link>
        )}
      </Form>

      <Card>
        {result.rows.length === 0 ? (
          <EmptyState title={q ? t('No request matches your search') : list === 'todo' ? t('Nothing to do') : t('No requests here')}>
            {q ? undefined : list === 'todo' && works ? t('New requests appear here as soon as a customer gets in touch.') : undefined}
          </EmptyState>
        ) : (
          <>
            <Table head={[t('Request'), t('From|person'), t('Order'), t('With|person'), t('Last heard'), ...(q ? [t('Status')] : [])]}>
              {result.rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/60">
                  <Td className="max-w-96">
                    <Link href={`/support/${r.id}`} className="font-medium whitespace-normal text-slate-900 hover:text-brand-700">
                      {r.subject}
                    </Link>
                    <div className="text-xs text-slate-500">
                      {r.requestNo} · {t(REQUEST_CHANNEL_LABEL[r.channel])} · {fmtDate(r.openedAt)}
                    </div>
                    <RequestVisitLine visit={r.visit} />
                    <NewsBadge news={news.get(r.id)} />
                  </Td>
                  <Td className="max-w-64 text-slate-700">
                    <div className="truncate">{r.who}</div>
                    {!r.known && <Badge tone="violet">{t('Not matched to a customer yet')}</Badge>}
                  </Td>
                  <Td className="text-slate-600">{r.orderNo ?? <span className="text-slate-300">—</span>}</Td>
                  <Td className="text-slate-600">{requestWith(r)}</Td>
                  <Td className="text-slate-600">
                    <span title={fmtDateTime(r.lastAt)}>{relativeTime(r.lastAt, now)}</span>
                  </Td>
                  {q && (
                    <Td>
                      <RequestBadge state={r.state} visit={r.visit} />
                    </Td>
                  )}
                </tr>
              ))}
            </Table>
            <Pagination page={result.page} pageCount={result.pageCount} total={result.total} hrefFor={(p) => withParams('/support', { list: q || list === 'todo' ? undefined : list, q, page: p > 1 ? String(p) : undefined })} />
          </>
        )}
      </Card>

      {leftOut.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-slate-500 hover:text-slate-800">{leftOut.length === 1 ? t('Mail from {n} address is left out', { n: leftOut.length }) : t('Mail from {n} addresses is left out', { n: leftOut.length })}</summary>
          <p className="mt-2 max-w-2xl text-slate-500">{t('A colleague said that these are no customers. What they write to the after-sales address stays in the mailbox.')}</p>
          <ul className="mt-2 max-w-2xl divide-y divide-slate-100 rounded-lg border border-slate-200 bg-surface">
            {leftOut.map((s) => (
              <li key={s.address} className="px-4 py-2">
                <ActionForm action={allowSenderAction} className="flex flex-wrap items-center justify-between gap-2">
                  <input type="hidden" name="address" value={s.address} />
                  <span className="min-w-0 break-all text-slate-700">
                    {s.address} <span className="text-xs text-slate-400">{t('since {date}', { date: fmtDate(s.createdAt) })}</span>
                  </span>
                  <SubmitButton size="sm" variant="secondary">
                    {t('Let in again')}
                  </SubmitButton>
                  <FormMessage className="w-full" />
                </ActionForm>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
