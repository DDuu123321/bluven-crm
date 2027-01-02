import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OLD_ORDER_NO, ORDER_NO_PREFIXES, STATE_UNKNOWN, can, countOldOrderNos, financeHref, formatOrderNo, listOrderNumbers, listStateCounts, orderStatuses } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton, ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { FilterSearch, FilterSelect } from '@/components/list-filters';
import { OrderNumberWindow } from '@/components/order-number';
import { StandingBadge } from '@/components/status';
import { Alert, Card, CardBody, CardHeader, EmptyState, Input, Label, PageHeader, Pagination, Table, Td, buttonClass } from '@/components/ui';
import { fmtDate } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { nextOrderNumbersAction, renumberOldOrdersAction } from '../actions';

export const generateMetadata = pageTitle('Order numbers');

/** The numbers of the orders: with which one each state goes on, and every order, to give it another. Finance keeps them. */
export default async function OrderNumbersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'finance.numbers')) notFound();
  const sp = await searchParams;
  const q = (one(sp.q) ?? '').trim();
  const begins = one(sp.begins) ?? '';
  const [counts, old, result] = await Promise.all([listStateCounts(ctx), countOldOrderNos(ctx), listOrderNumbers(ctx, { q, begins, page: Number(one(sp.page) ?? '1') || 1 })]);
  const statuses = await orderStatuses(ctx.db, result.rows.map((o) => o.id), new Date());
  const filtered = !!(q || begins);

  return (
    <>
      <PageHeader
        title={t('Order numbers')}
        description={t('A number begins with the state and counts up within it. An order gets it when the lead comes in. While its state is not known the number begins with {prefix}, and it changes by itself once the address is there.', { prefix: STATE_UNKNOWN })}
      />

      <Card className="mb-4" id="next">
        <CardHeader title={t('The next number of each state')} description={t('If the company has used numbers before the CRM, enter the one after its last. Numbers that an order has already are left out.')} />
        <CardBody>
          {/* Shown again with what was saved: the fields follow the numbers that were given meanwhile. */}
          <ActionForm action={nextOrderNumbersAction} keepValues className="space-y-4">
            {/* Saved, the fields are made anew and show the whole number for what was typed as "44". */}
            <div key={counts.map((c) => c.next).join()} className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9">
              {counts.map((c) => (
                <div key={c.prefix} className="min-w-0">
                  <Label htmlFor={`next-${c.prefix}`}>{c.prefix}</Label>
                  <Input id={`next-${c.prefix}`} name={`next.${c.prefix}`} defaultValue={formatOrderNo(c.prefix, c.next)} required maxLength={12} autoComplete="off" className="tabular-nums" />
                  <p className="mt-1 text-xs text-slate-500">{c.highest ? t('Highest so far {number}', { number: formatOrderNo(c.prefix, c.highest) }) : c.prefix === STATE_UNKNOWN ? t('State not known yet') : t('None given yet')}</p>
                  <FieldError name={`next.${c.prefix}`} />
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <SubmitButton>{t('Save')}</SubmitButton>
              <FormMessage />
            </div>
          </ActionForm>
        </CardBody>
      </Card>

      {old > 0 && (
        <div className="mb-4">
          <Alert tone="amber" title={old === 1 ? t('{n} order has a number of the old kind, which begins with BLV', { n: old }) : t('{n} orders have a number of the old kind, which begins with BLV', { n: old })}>
            <p className="mt-1 mb-3">{t('Each of them can get the next number of its state, the oldest first. Set the next numbers above before that, if the company has used some already. An order is still found by its old number.')}</p>
            <ActionButton action={renumberOldOrdersAction} size="sm" saysOnPage confirm={t('Give every order with an old number the next number of its state? One that should have another number can be changed afterwards in the list.')}>
              {t('Give them new numbers')}
            </ActionButton>
          </Alert>
        </div>
      )}

      <Card>
        <CardHeader title={t('The orders')} description={t('Newest first. Change the number of one that has another number in the company’s own list.')} />
        <Form action="/finance/numbers" className="flex flex-wrap items-center gap-2 px-4 py-3">
          <FilterSearch id="q" name="q" label={t('Search')} value={q} placeholder={t('Order number, name or suburb')} className="min-w-56 flex-1" />
          <button type="submit" className={buttonClass('secondary')}>
            {t('Search')}
          </button>
          <FilterSelect id="begins" name="begins" label={t('Begins with')} value={begins}>
            <option value="">{t('Any')}</option>
            {ORDER_NO_PREFIXES.map((prefix) => (
              <option key={prefix} value={`${prefix}-`}>
                {prefix}
              </option>
            ))}
            {old > 0 && <option value={OLD_ORDER_NO}>BLV</option>}
          </FilterSelect>
          {filtered && (
            <Link href="/finance/numbers" className="text-xs text-slate-500 hover:text-slate-800">
              {t('Clear the search')}
            </Link>
          )}
        </Form>
        {result.rows.length === 0 ? (
          <EmptyState title={filtered ? t('No order matches your search') : t('There is no order yet')} />
        ) : (
          <>
            <Table head={[t('Order number'), t('Customer'), t('Suburb'), t('Status'), t('Received|date'), '']} minWidth="48rem">
              {result.rows.map((o) => (
                <tr key={o.id}>
                  <Td className="tabular-nums">
                    <div className="font-medium text-slate-900">{o.orderNo}</div>
                    {o.former.length > 0 && <div className="text-xs whitespace-normal text-slate-500">{t('before: {numbers}', { numbers: o.former.join(t(', ')) })}</div>}
                  </Td>
                  <Td>
                    {o.opens ? (
                      <Link href={financeHref(o.id)} className="text-slate-900 hover:text-brand-700">
                        {o.customerName}
                      </Link>
                    ) : (
                      <span className="text-slate-900">{o.customerName}</span>
                    )}
                  </Td>
                  <Td className="text-slate-600">{[o.suburb, o.state].filter(Boolean).join(' ') || <span className="text-slate-300">—</span>}</Td>
                  <Td>
                    <StandingBadge status={statuses.get(o.id)} stage={o.stage} sideState={o.sideState} />
                  </Td>
                  <Td className="text-slate-600">{fmtDate(o.receivedAt)}</Td>
                  <Td className="text-right">
                    <OrderNumberWindow orderId={o.id} orderNo={o.orderNo} customerName={o.customerName} size="sm" lazy />
                  </Td>
                </tr>
              ))}
            </Table>
            <Pagination page={result.page} pageCount={result.pageCount} total={result.total} hrefFor={(p) => withParams('/finance/numbers', { q, begins, page: p > 1 ? String(p) : undefined })} />
          </>
        )}
      </Card>
    </>
  );
}
