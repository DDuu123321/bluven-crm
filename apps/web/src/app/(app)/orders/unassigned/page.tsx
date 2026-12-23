import Form from 'next/form';
import Link from 'next/link';
import { can, formatAddress, fullName, listSalespeople, listUnassignedOrders, type LeadDetails } from '@bluven/core';
import { notFound } from 'next/navigation';
import { t } from '#i18n';
import { ActionForm, FormMessage, SubmitButton } from '@/components/client';
import { Badge, Card, EmptyState, Input, PageHeader, Pagination, Select, Table, Tabs, Td, buttonClass } from '@/components/ui';
import { fmtDateTime, relativeTime } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { assignAction } from '../actions';

export const generateMetadata = pageTitle('Unassigned leads');

export default async function UnassignedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'orders.assign')) notFound();
  const sp = await searchParams;
  const history = one(sp.tab) === 'history';
  const q = one(sp.q) ?? '';
  const page = Number(one(sp.page) ?? '1') || 1;
  const [result, salespeople] = await Promise.all([listUnassignedOrders(ctx, { history, q, page, pageSize: 50 }), listSalespeople(ctx.db)]);
  const now = new Date();

  return (
    <>
      <PageHeader title={t('Unassigned leads')} description={t('Leads that nobody is working on yet. Tick the ones to hand out, choose a salesperson, and assign.')} />
      <Tabs
        current={history ? 'history' : 'new'}
        tabs={[
          { key: 'new', label: t('Waiting for a salesperson'), href: '/orders/unassigned' },
          { key: 'history', label: t('Imported history'), href: '/orders/unassigned?tab=history' },
        ]}
      />
      <Card className="mb-4">
        <Form action="/orders/unassigned" className="flex flex-wrap items-end gap-3 px-5 py-3">
          {history && <input type="hidden" name="tab" value="history" />}
          <div className="min-w-56 flex-1">
            <label htmlFor="q" className="mb-1 block text-xs font-medium text-slate-600">
              {t('Search')}
            </label>
            <Input id="q" name="q" type="search" defaultValue={q} placeholder={t('Name, phone, email or address')} />
          </div>
          <button type="submit" className={buttonClass('secondary')}>
            {t('Search')}
          </button>
        </Form>
      </Card>

      <Card>
        {result.rows.length === 0 ? (
          <EmptyState title={history ? t('No imported history') : t('The pool is empty')}>
            {history ? t('Leads imported in backfill mode appear here.') : t('New leads from the Bluven website and other sources will appear here as they arrive.')}
          </EmptyState>
        ) : (
          <ActionForm action={assignAction}>
            <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 px-5 py-3">
              <div>
                <label htmlFor="ownerId" className="mb-1 block text-xs font-medium text-slate-600">
                  {t('Assign selected to')}
                </label>
                <Select id="ownerId" name="ownerId" required defaultValue="">
                  <option value="" disabled>
                    {t('Choose a salesperson')}
                  </option>
                  {salespeople.map((s) => (
                    <option key={s.id} value={s.id}>
                      {t('{name} ({openOrders} open)', { name: s.name, openOrders: s.openOrders })}
                    </option>
                  ))}
                </Select>
              </div>
              <SubmitButton pendingLabel={t('Assigning…')}>{t('Assign')}</SubmitButton>
              <FormMessage className="flex-1" />
            </div>
            <Table head={['', t('Lead'), t('Contact'), t('Address'), t('Interested in'), t('Came in through'), t('Received|date')]}>
              {result.rows.map((o) => {
                const details = o.leadDetails as LeadDetails;
                return (
                  <tr key={o.id} className="hover:bg-slate-50/60">
                    <Td className="w-8">
                      <input type="checkbox" name="orderId" value={o.id} aria-label={t('Select {name}', { name: fullName(o.customer) })} className="size-4 rounded border-slate-300 accent-brand-600" />
                    </Td>
                    <Td>
                      <Link href={`/orders/${o.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                        {fullName(o.customer)}
                      </Link>
                      <div className="text-xs text-slate-500">{o.orderNo}</div>
                      {o.possibleDuplicateOfId && !o.duplicateDismissedAt && (
                        <div className="mt-1">
                          <Badge tone="amber">{t('Possible duplicate')}</Badge>
                        </div>
                      )}
                    </Td>
                    <Td className="text-slate-600">
                      <div>{o.customer.phones[0]?.raw}</div>
                      <div className="text-xs text-slate-500">{o.customer.emails[0]?.email}</div>
                    </Td>
                    <Td className="max-w-56 text-slate-600">{formatAddress(o.property) || <span className="text-slate-300">—</span>}</Td>
                    <Td className="text-slate-600">
                      {details.components?.map((c) => t(c)).join(t(', ')) || <span className="text-slate-300">—</span>}
                      {details.monthlyBill !== undefined && <div className="text-xs text-slate-500">{t('Bill about ${monthlyBill}/month', { monthlyBill: details.monthlyBill })}</div>}
                    </Td>
                    <Td className="text-slate-600">{t(o.source.name)}</Td>
                    <Td className="text-slate-600">
                      <span title={fmtDateTime(o.leadCreatedAt)}>{relativeTime(o.leadCreatedAt, now)}</span>
                    </Td>
                  </tr>
                );
              })}
            </Table>
          </ActionForm>
        )}
        <Pagination
          page={result.page}
          pageCount={result.pageCount}
          total={result.total}
          hrefFor={(p) => withParams('/orders/unassigned', { tab: history ? 'history' : undefined, q: q || undefined, page: p > 1 ? String(p) : undefined })}
        />
      </Card>
    </>
  );
}
