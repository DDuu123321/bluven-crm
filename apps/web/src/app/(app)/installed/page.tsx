import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DEVICE_STATE_LABEL, EQUIPMENT_CATEGORIES, EQUIPMENT_CATEGORY_LABEL, can, isManager, keepsDevices, searchDevices, seesOperations, type DeviceRowView } from '@bluven/core';
import { t } from '#i18n';
import { WarrantyWords } from '@/components/devices';
import { Badge, Card, Checkbox, EmptyState, Input, PageHeader, Pagination, Select, Table, Td, buttonClass } from '@/components/ui';
import { formatDateOnly } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';

export const generateMetadata = pageTitle('Installed equipment');

/** More serial numbers than this of one lot are on the customer's own page. */
const SERIALS_SHOWN = 3;

/** The register of what has been installed anywhere: for finding whose a serial number is, and whom a recall concerns. */
export default async function InstalledPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!(seesOperations(user) || isManager(user))) notFound();
  const sp = await searchParams;
  const q = (one(sp.q) ?? '').trim();
  const category = one(sp.category) ?? '';
  const warranty = one(sp.warranty) ?? '';
  const all = one(sp.all) === '1';
  const result = await searchDevices(ctx, { q, category, warranty, all, page: Number(one(sp.page) ?? '1') || 1 });
  const filtered = !!(q || category || warranty || all);
  /** Where this person reads the order something was installed with. */
  const orderHref = (id: string) => (can(user, 'ops.handoffs') ? `/ops/orders/${id}?tab=goods#installed` : can(user, 'support.work') && !isManager(user) ? `/support/orders/${id}#installed` : `/orders/${id}`);

  return (
    <>
      <PageHeader
        title={t('Installed equipment')}
        description={t('What stands at our customers’, by model and serial number, with the day it was switched on and how long its warranties last. It is put here when an installation is marked as done.')}
      />
      <Form action="/installed" className="mb-4 flex flex-wrap items-center gap-2">
        <Input name="q" type="search" defaultValue={q} aria-label={t('Search')} placeholder={t('Serial number, model, customer, address or order number')} className="max-w-md" />
        <Select name="category" defaultValue={category} aria-label={t('Kind')} className="w-auto">
          <option value="">{t('Every kind')}</option>
          {EQUIPMENT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(EQUIPMENT_CATEGORY_LABEL[c])}
            </option>
          ))}
        </Select>
        <Select name="warranty" defaultValue={warranty} aria-label={t('Maker’s warranty')} className="w-auto">
          <option value="">{t('Any warranty')}</option>
          <option value="IN">{t('Under the maker’s warranty')}</option>
          <option value="OUT">{t('Maker’s warranty ended')}</option>
          <option value="UNKNOWN">{t('Warranty not on record')}</option>
        </Select>
        <Checkbox name="all" value="1" defaultChecked={all} label={t('Also what was replaced or taken out')} />
        <button type="submit" className={buttonClass('secondary')}>
          {t('Search')}
        </button>
        {filtered && (
          <Link href="/installed" className="text-xs text-slate-500 hover:text-slate-800">
            {t('Clear the search')}
          </Link>
        )}
      </Form>

      <Card>
        {result.rows.length === 0 ? (
          <EmptyState title={filtered ? t('Nothing installed matches your search') : t('Nothing is on record yet')}>
            {filtered ? t('Try fewer words, or a part of the serial number.') : t('The equipment of a job comes here by itself when its installation is marked as done.')}
          </EmptyState>
        ) : (
          <>
            <Table head={[t('Equipment'), t('Serial numbers'), t('Customer'), t('In use since'), t('Warranty')]}>
              {result.rows.map((d) => (
                <tr key={d.id} className={d.state === 'IN_USE' ? '' : 'opacity-70'}>
                  <Td className="max-w-64">
                    <Link href={`/customers/${d.customer.id}#device-${d.id}`} className="font-medium whitespace-normal text-slate-900 hover:text-brand-700">
                      {d.quantity > 1 && <span className="tabular-nums">{d.quantity} × </span>}
                      {d.name}
                    </Link>
                    <span className="block text-xs text-slate-500">{t(EQUIPMENT_CATEGORY_LABEL[d.category])}</span>
                    {d.state !== 'IN_USE' && (
                      <span className="mt-1 block">
                        <Badge>{d.endedOn ? t('{state} on {date}', { state: t(DEVICE_STATE_LABEL[d.state]), date: formatDateOnly(d.endedOn) }) : t(DEVICE_STATE_LABEL[d.state])}</Badge>
                      </span>
                    )}
                  </Td>
                  <Td className="max-w-64 font-mono text-[13px] text-slate-700">
                    <Serials device={d} q={q} />
                  </Td>
                  <Td className="max-w-72">
                    <span className="text-slate-900">{d.customer.name}</span>
                    {d.customer.phone && <span className="text-slate-500"> · {d.customer.phone}</span>}
                    <span className="block text-xs whitespace-normal text-slate-500">{d.address}</span>
                    {d.orderId && d.orderNo && (
                      <Link href={orderHref(d.orderId)} className="text-xs text-brand-700 hover:underline">
                        {d.orderNo}
                      </Link>
                    )}
                  </Td>
                  <Td className="text-slate-600">{formatDateOnly(d.installedOn)}</Td>
                  <Td className="max-w-72 whitespace-normal">{d.state === 'IN_USE' ? <WarrantyWords warranties={d.warranties} compact /> : <span className="text-slate-300">—</span>}</Td>
                </tr>
              ))}
            </Table>
            <Pagination page={result.page} pageCount={result.pageCount} total={result.total} hrefFor={(p) => withParams('/installed', { q, category, warranty, all: all ? '1' : undefined, page: p > 1 ? String(p) : undefined })} />
          </>
        )}
      </Card>
      {keepsDevices(ctx) && <p className="mt-3 text-xs text-slate-500">{t('Open one to enter its serial number, to replace it, or to correct it: this is done on the customer’s page or on the job.')}</p>}
    </>
  );
}

/** The serial numbers, those that were searched for first: a lot of panels has dozens. */
function Serials({ device: d, q }: { device: DeviceRowView; q: string }) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (serial: string) => words.some((w) => serial.toLowerCase().includes(w));
  const serials = [...d.serials.filter(hit), ...d.serials.filter((s) => !hit(s))];
  if (serials.length === 0) return <span className="font-sans text-sm text-slate-400">{t('Not entered')}</span>;
  return (
    <>
      {serials.slice(0, SERIALS_SHOWN).map((s) => (
        <span key={s} className={hit(s) ? 'block font-semibold text-slate-900' : 'block'}>
          {s}
        </span>
      ))}
      {serials.length > SERIALS_SHOWN && <span className="block font-sans text-xs text-slate-500">{t('and {n} more', { n: serials.length - SERIALS_SHOWN })}</span>}
    </>
  );
}
