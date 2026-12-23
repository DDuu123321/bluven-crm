import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can, formatBytes, listRetentionOrders } from '@bluven/core';
import { t } from '#i18n';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Table, Td } from '@/components/ui';
import { fmtDate } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';

export const generateMetadata = pageTitle('Documents to review');

const ENDED: Record<string, string> = { LOST: 'Lost', CANCELLED: 'Cancelled', COMPLETED: 'Completed' };

export default async function RetentionPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'orders.assign')) notFound();
  const { rows, total, settings } = await listRetentionOrders(ctx);

  return (
    <>
      <PageHeader
        title={t('Documents to review')}
        description={settings.years === 1 ? t('Documents are kept for {years} year after an order ended, unless their type says otherwise. These orders have documents at or near the end of that period. Open one to keep them for another year or to delete them.', { years: settings.years }) : t('Documents are kept for {years} years after an order ended, unless their type says otherwise. These orders have documents at or near the end of that period. Open one to keep them for another year or to delete them.', { years: settings.years })}
      />
      <Card>
        <CardHeader
          title={total === 1 ? t('{total} order waiting for a decision', { total }) : t('{total} orders waiting for a decision', { total })}
          description={settings.autoDelete ? t('Automatic deletion is on: what nobody decides about is deleted on the date shown.') : t('Nothing is deleted until someone decides.')}
        />
        {rows.length === 0 ? (
          <EmptyState title={t('Nothing to review')}>{t('No order has documents within {reminderDays} days of the end of their retention period.', { reminderDays: settings.reminderDays })}</EmptyState>
        ) : (
          <Table head={[t('Order'), t('Customer'), t('Salesperson'), t('Ended'), t('Period ends'), t('Documents'), ...(settings.autoDelete ? [t('Deleted on')] : [])]}>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td>
                  <Link href={`/orders/${r.id}?tab=documents#retention`} className="font-medium text-brand-700 hover:underline">
                    {r.orderNo}
                  </Link>
                </Td>
                <Td className="text-slate-900">{r.customerName}</Td>
                <Td className="text-slate-600">{r.ownerName ?? t('Unassigned')}</Td>
                <Td className="whitespace-nowrap text-slate-600">
                  {t(ENDED[r.ended]!)} {fmtDate(r.endedAt)}
                </Td>
                <Td className="whitespace-nowrap">
                  {fmtDate(r.deadline)} {r.past ? <Badge tone="red">{t('Past')}</Badge> : <Badge tone="amber">{t('Soon')}</Badge>}
                </Td>
                <Td className="whitespace-nowrap text-slate-600">
                  {r.documents} · {formatBytes(r.sizeBytes)}
                </Td>
                {settings.autoDelete && <Td className="whitespace-nowrap text-slate-600">{r.autoDeleteAt ? fmtDate(r.autoDeleteAt) : ''}</Td>}
              </tr>
            ))}
          </Table>
        )}
        {total > rows.length && <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">{t('The {n} most urgent are shown.', { n: rows.length })}</p>}
      </Card>
    </>
  );
}
