import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CUSTOMER_VIEWS, CUSTOMER_VIEW_LABEL, can, customerViewCounts, formatKw, formatKwh, listCustomers, listsBuyersOnly, type CustomerOrder, type CustomerView } from '@bluven/core';
import { t } from '#i18n';
import { StandingBadge } from '@/components/status';
import { Badge, Card, EmptyState, Input, PageHeader, Pagination, Table, Tabs, Td, buttonClass } from '@/components/ui';
import { fmtDate } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';

export const generateMetadata = pageTitle('Customers');

/** More orders than this of one customer are on the customer's own page. */
const SHOWN = 3;

/** Everybody we have worked for or are working for, with their orders. Each role finds the customers it may know of. */
export default async function CustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'customers.view')) notFound();
  const sp = await searchParams;
  const q = (one(sp.q) ?? '').trim();
  const asked = one(sp.view);
  // A search goes over everybody, unless a view was chosen with it.
  const view: CustomerView = CUSTOMER_VIEWS.find((v) => v === asked) ?? (q ? 'all' : 'jobs');
  // Operations only knows orders that were pushed to them: nothing of theirs is still with sales, unless it came back.
  const [result, counts] = await Promise.all([listCustomers(ctx, { view, q, page: Number(one(sp.page) ?? '1') || 1 }), customerViewCounts(ctx)]);
  const buyers = listsBuyersOnly(user);

  return (
    <>
      <PageHeader
        title={t('Customers')}
        description={
          buyers
            ? t('Everybody who has paid a deposit or got in touch with after-sales. Open a customer to see all their orders, e-mails and requests.')
            : can(user, 'support.work')
              ? t('Everybody we have worked for or are working for. Open a customer to see all their orders, e-mails and requests.')
              : can(user, 'orders.work')
                ? t('The customers whose orders are or were yours. Open one to see their orders, e-mails and requests.')
                : t('The customers whose orders are or were with operations. Open one to see their orders, e-mails and requests.')
        }
      />
      <Tabs current={view} tabs={CUSTOMER_VIEWS.map((v) => ({ key: v, label: t(CUSTOMER_VIEW_LABEL[v]), href: withParams('/customers', { view: v === 'jobs' && !q ? undefined : v, q }), count: q ? undefined : counts[v] }))} />

      <Form action="/customers" className="mb-4 flex flex-wrap items-center gap-2">
        <Input name="q" type="search" defaultValue={q} aria-label={t('Search')} placeholder={t('Name, phone, email, address or order number')} className="max-w-md" />
        <button type="submit" className={buttonClass('secondary')}>
          {t('Search')}
        </button>
        {q && (
          <Link href="/customers" className="text-xs text-slate-500 hover:text-slate-800">
            {t('Clear the search')}
          </Link>
        )}
      </Form>

      <Card>
        {result.rows.length === 0 ? (
          <EmptyState title={q ? t('No customer matches your search') : t('No customers here')}>
            {!q ? undefined : buyers ? t('To find somebody who is still with sales, enter their whole phone number, e-mail address or order number.') : t('Try fewer words, or search by phone number or order number.')}
          </EmptyState>
        ) : (
          <>
            <Table head={[t('Customer'), t('Contact|details'), t('Orders'), t('System|installed'), t('Salesperson'), t('Dates')]}>
              {result.rows.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50/60">
                  <Td className="max-w-56">
                    <Link href={`/customers/${c.id}`} className="font-medium whitespace-normal text-slate-900 hover:text-brand-700">
                      {c.name}
                    </Link>
                    {c.openRequests > 0 && (
                      <div className="mt-1">
                        <Badge tone="amber">{c.openRequests === 1 ? t('{n} open request', { n: c.openRequests }) : t('{n} open requests', { n: c.openRequests })}</Badge>
                      </div>
                    )}
                  </Td>
                  <Td className="text-slate-600">
                    <div>{c.phone}</div>
                    <div className="text-xs text-slate-500">{c.email}</div>
                  </Td>
                  <Td className="max-w-80">
                    <ul className="space-y-2">
                      {c.orders.slice(0, SHOWN).map((o) => (
                        <li key={o.id}>
                          <div className="flex flex-wrap items-center gap-2">
                            {o.opens ? (
                              <Link href={`/orders/${o.id}`} className="text-brand-700 hover:underline">
                                {o.orderNo}
                              </Link>
                            ) : (
                              <span className="text-slate-700">{o.orderNo}</span>
                            )}
                            <StandingBadge status={o.status} stage={o.stage} sideState={o.sideState} />
                          </div>
                          <div className="text-xs whitespace-normal text-slate-500">{o.address}</div>
                        </li>
                      ))}
                      {c.orders.length > SHOWN && <li className="text-xs text-slate-500">{t('and {n} more', { n: c.orders.length - SHOWN })}</li>}
                    </ul>
                  </Td>
                  <Td className="text-slate-600">{systemOf(c.orders[0]) || <span className="text-slate-300">—</span>}</Td>
                  <Td className="text-slate-600">{c.orders[0]?.salesperson ?? <span className="text-slate-300">—</span>}</Td>
                  <Td className="text-xs text-slate-500">{dateOf(c.orders[0])}</Td>
                </tr>
              ))}
            </Table>
            <Pagination page={result.page} pageCount={result.pageCount} total={result.total} hrefFor={(p) => withParams('/customers', { view: asked ? view : undefined, q, page: p > 1 ? String(p) : undefined })} />
          </>
        )}
      </Card>
    </>
  );
}

const systemOf = (o: CustomerOrder | undefined): string => (o?.system ? [formatKw(o.system.dcWatts), formatKwh(o.system.storageWh)].filter(Boolean).join(' + ') : '');

/** The date that says most about how far the latest order is. */
function dateOf(o: CustomerOrder | undefined): string {
  if (!o) return '';
  if (o.completedAt) return t('Closed {date}', { date: fmtDate(o.completedAt) });
  if (o.jobDoneAt) return t('Installed {date}', { date: fmtDate(o.jobDoneAt) });
  return t('Enquired {date}', { date: fmtDate(o.leadCreatedAt) });
}
