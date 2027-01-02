import Form from 'next/form';
import Link from 'next/link';
import { can, formatAddress, fullName, knownOrigins, listClaimableLeads, listSalespeople, listUnassignedOrders, orderNews, type Ctx, type LeadDetails } from '@bluven/core';
import { notFound } from 'next/navigation';
import { t } from '#i18n';
import { ClaimLead } from '@/components/claim-lead';
import { ActionForm, FormMessage, SubmitButton } from '@/components/client';
import { NewsBadge } from '@/components/customer-news';
import { Badge, Card, EmptyState, Input, PageHeader, Pagination, Select, Table, Tabs, Td, buttonClass } from '@/components/ui';
import { fmtDateTime, relativeTime } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { assignAction } from '../actions';

export const generateMetadata = pageTitle('Unassigned leads');

export default async function UnassignedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  const sp = await searchParams;
  const q = one(sp.q) ?? '';
  const page = Number(one(sp.page) ?? '1') || 1;
  const claims = can(user, 'leads.claim');
  if (!can(user, 'orders.assign')) {
    if (!claims) notFound();
    return <LeadsToTake ctx={ctx} q={q} page={page} />;
  }
  const history = one(sp.tab) === 'history';
  const [result, salespeople, origins, originOf] = await Promise.all([listUnassignedOrders(ctx, { history, q, page, pageSize: 50 }), listSalespeople(ctx.db), claims ? leadOrigins(ctx) : [], knownOrigins(ctx.db)]);
  const now = new Date();
  // A lead nobody has yet whose customer wrote or enquired again: the managers are the ones who were told.
  const news = await orderNews(ctx, result.rows.map((o) => o.id));

  return (
    <>
      <PageHeader title={t('Unassigned leads')} description={t('Leads that nobody is working on yet. Tick the ones to hand out, choose a salesperson, and assign. Salespeople can also take a lead themselves.')} />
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
          <>
            {/* The ticks in the table belong to this form without being inside it: each row has a form of its own. */}
            <ActionForm id="assign" action={assignAction} className="flex flex-wrap items-end gap-3 border-b border-slate-100 px-5 py-3">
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
            </ActionForm>
            <Table head={['', t('Lead'), t('Contact'), t('Address'), t('Interested in'), t('Came in through'), t('Received|date'), ...(claims ? [''] : [])]}>
              {result.rows.map((o) => {
                const details = o.leadDetails as LeadDetails;
                const origin = originOf(o);
                return (
                  <tr key={o.id} className="hover:bg-slate-50/60">
                    <Td className="w-8">
                      <input type="checkbox" form="assign" name="orderId" value={o.id} aria-label={t('Select {name}', { name: fullName(o.customer) })} className="size-4 rounded border-slate-300 accent-brand-600" />
                    </Td>
                    <Td>
                      <Link href={`/orders/${o.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                        {fullName(o.customer)}
                      </Link>
                      <div className="text-xs text-slate-500">{o.orderNo}</div>
                      <NewsBadge news={news.get(o.id)} />
                      {o.possibleDuplicateOfId && !o.duplicateDismissedAt && (
                        <div className="mt-1">
                          <Badge tone="amber">{t('Possible duplicate')}</Badge>
                        </div>
                      )}
                    </Td>
                    <Td className="text-slate-600">
                      <div>{o.customer.phones[0]?.raw ?? t('No phone number')}</div>
                      <div className="text-xs text-slate-500">{o.customer.emails[0]?.email}</div>
                    </Td>
                    <Td className="max-w-56 text-slate-600">{formatAddress(o.property) || <span className="text-slate-300">—</span>}</Td>
                    <Td className="text-slate-600">
                      {details.components?.map((c) => t(c)).join(t(', ')) || <span className="text-slate-300">—</span>}
                      {details.monthlyBill !== undefined && <div className="text-xs text-slate-500">{t('Bill about ${monthlyBill}/month', { monthlyBill: details.monthlyBill })}</div>}
                    </Td>
                    <Td className="text-slate-600">
                      {t(o.source.name)}
                      {origin && origin.label !== o.source.name && <div className="text-xs text-slate-500">{t(origin.label)}</div>}
                    </Td>
                    <Td className="text-slate-600">
                      <span title={fmtDateTime(o.leadCreatedAt)}>{relativeTime(o.leadCreatedAt, now)}</span>
                    </Td>
                    {claims && (
                      <Td className="text-right">
                        <ClaimLead id={o.id} name={fullName(o.customer)} opened={!!o.openedAt} known={origin} origins={origins} variant="secondary" />
                      </Td>
                    )}
                  </tr>
                );
              })}
            </Table>
          </>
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

const leadOrigins = (ctx: Ctx) => ctx.db.leadOrigin.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' }, select: { id: true, label: true } });

/** What a salesperson can take by themselves. How to reach the customer shows once the lead is theirs. */
async function LeadsToTake({ ctx, q, page }: { ctx: Ctx; q: string; page: number }) {
  const [result, origins] = await Promise.all([listClaimableLeads(ctx, { q, page, pageSize: 50 }), leadOrigins(ctx)]);
  const now = new Date();
  return (
    <>
      <PageHeader title={t('Unassigned leads')} description={t('Leads that nobody is working on yet. Open the job and the lead is yours. The phone number, the email address and the street show from then on.')} />
      <Card className="mb-4">
        <Form action="/orders/unassigned" className="flex flex-wrap items-end gap-3 px-5 py-3">
          <div className="min-w-56 flex-1">
            <label htmlFor="q" className="mb-1 block text-xs font-medium text-slate-600">
              {t('Search')}
            </label>
            <Input id="q" name="q" type="search" defaultValue={q} placeholder={t('Name, suburb or postcode')} />
          </div>
          <button type="submit" className={buttonClass('secondary')}>
            {t('Search')}
          </button>
        </Form>
      </Card>
      <Card>
        {result.rows.length === 0 ? (
          <EmptyState title={q ? t('No leads match your search') : t('No leads to take right now')}>
            {q ? t('Search by name, suburb or postcode.') : t('New leads from the Bluven website and other sources will appear here as they arrive.')}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {result.rows.map((lead) => (
              <li key={lead.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900">
                    {lead.name}
                    <span className="ml-2 text-xs font-normal text-slate-500">{lead.orderNo}</span>
                  </p>
                  <p className="mt-0.5 text-sm text-slate-600">
                    {[lead.area, lead.components.map((c) => t(c)).join(t(', ')), lead.monthlyBill !== null && t('Bill about ${monthlyBill}/month', { monthlyBill: lead.monthlyBill }), lead.emailOnly && t('E-mail address only, no phone number')].filter(Boolean).join(' · ')}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {[lead.source, lead.origin && lead.origin.label !== lead.source && lead.origin.label].map((name) => name && t(name)).filter(Boolean).join(' · ')} · <span title={fmtDateTime(lead.leadCreatedAt)}>{relativeTime(lead.leadCreatedAt, now)}</span>
                  </p>
                </div>
                <div className="shrink-0">
                  <ClaimLead id={lead.id} name={lead.name} opened={lead.opened} known={lead.origin} origins={origins} />
                </div>
              </li>
            ))}
          </ul>
        )}
        <Pagination page={result.page} pageCount={result.pageCount} total={result.total} hrefFor={(p) => withParams('/orders/unassigned', { q: q || undefined, page: p > 1 ? String(p) : undefined })} />
      </Card>
    </>
  );
}
