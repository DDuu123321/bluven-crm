import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  EQUIPMENT_CATEGORY_LABEL,
  NotFoundError,
  can,
  getModelStock,
  listWarehouses,
  passingChoices,
  sizeWords,
  sourceKey,
  type ComingGoods,
  type JobShare,
  type ModelStockView,
  type PassingChoice,
} from '@bluven/core';
import { t } from '#i18n';
import { FilterSelect } from '@/components/list-filters';
import { modelFacts } from '@/components/model-filters';
import { isPast, unitsWords } from '@/components/stock-places';
import { Badge, Card, CardHeader, LinkButton, PageHeader, Pagination, Table, Td, cx } from '@/components/ui';
import { clauses, formatDayMonth } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { PassOn, TakeOver, installWords, passFrom } from '../../../../passing';
import { BringOver } from '../../../../transfers';
import { LedgerTable } from '../../ledger';

export const generateMetadata = pageTitle('Stock');

const STOCK = '/ops/purchasing/stock';

/** One model: how many there are and where, whom they are kept for, what is on its way, and every time some came or went. */
export default async function ModelStockPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const chosen = one(sp.warehouse) ?? '';
  let view: ModelStockView;
  try {
    view = await getModelStock(ctx, id, { warehouseId: chosen || undefined, page: Number(one(sp.page) ?? '1') || 1 });
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { model, coming, jobs, steps, ledger } = view;
  const path = `${STOCK}/models/${model.equipmentId}`;
  const warehouses = await listWarehouses(ctx.db);
  const inUse = new Set(warehouses.map((w) => w.id));
  const free = model.at.filter((a) => a.free > 0 && inUse.has(a.warehouseId)).sort((a, b) => b.free - a.free);
  const short = jobs.filter((j) => j.missing > 0 && j.takes);

  return (
    <>
      <PageHeader
        back={{ href: STOCK, label: t('Stock') }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {model.equipment}
            {!model.isActive && <Badge>{t('Switched off')}</Badge>}
          </span>
        }
        description={[t(EQUIPMENT_CATEGORY_LABEL[model.category]), sizeWords(model) ?? '', modelFacts(model, model.equipment)].filter(Boolean).join(' · ')}
        actions={
          <>
            <LinkButton size="sm" href={`/ops/purchasing/equipment?q=${encodeURIComponent(model.equipment)}`}>
              {t('In the catalogue')}
            </LinkButton>
            {free.length > 0 && warehouses.length > 1 && (
              <BringOver
                id="bring-model"
                trigger={t('Bring to another warehouse')}
                title={t('{equipment}: to another warehouse', { equipment: model.equipment })}
                equipmentId={model.equipmentId}
                from={free.map((a) => ({ warehouseId: a.warehouseId, warehouse: a.warehouse, free: a.free }))}
                to={warehouses}
                toFirst=""
                quantity={null}
              />
            )}
            {short.length > 0 && steps.some((s) => s.kind === 'ORDER') && (
              <LinkButton variant="primary" size="sm" href={`/ops/purchasing/new?${short.map((j) => `need=${j.lineId}`).join('&')}`}>
                {t('Order what is missing')}
              </LinkButton>
            )}
          </>
        }
      />
      <div className="space-y-5">
        <Figures view={view} />
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Jobs model={model} jobs={jobs} />
          <Coming coming={coming} />
        </div>
        <Card id="ledger">
          <CardHeader
            title={t('What came and went')}
            description={t('A row each time: what it was, who did it, and how many there were after it. A mistake is taken back by a row of its own, and the first one stays.')}
            actions={
              view.warehouses.length > 1 && (
                <Form action={path} scroll={false}>
                  <FilterSelect id="ledger-warehouse" name="warehouse" label={t('Warehouse')} value={chosen}>
                    <option value="">{t('All|warehouses')}</option>
                    {view.warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </FilterSelect>
                </Form>
              )
            }
          />
          <LedgerTable ledger={ledger} of="MODEL" />
          {ledger.pageCount > 1 && (
            <div className="border-t border-slate-100">
              <Pagination page={ledger.page} pageCount={ledger.pageCount} total={ledger.total} hrefFor={(p) => `${withParams(path, { warehouse: chosen, page: p > 1 ? String(p) : undefined })}#ledger`} />
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

/** The four numbers of a model, each with where they are. */
function Figures({ view: { model, coming, jobs } }: { view: ModelStockView }) {
  const at = (n: 'onShelf' | 'free') => model.at.filter((a) => a[n] !== 0).map((a) => `${a.warehouse} ${a[n]}`).join(t(', '));
  const keptFor = jobs.filter((j) => j.places.some((p) => p.kind === 'SHELF')).length;
  const units = coming.reduce((sum, g) => sum + g.quantity, 0);
  const forJobs = coming.reduce((sum, g) => sum + g.quantity - g.spare, 0);
  const figures: { label: string; value: number; hint: string; look?: string }[] = [
    { label: t('On the shelf'), value: model.onShelf, hint: at('onShelf') || t('None in stock') },
    { label: t('Kept for jobs'), value: model.held, hint: keptFor === 0 ? t('For no job') : keptFor === 1 ? t('For 1 job') : t('For {n} jobs', { n: keptFor }) },
    { label: t('Free'), value: model.free, hint: at('free') || t('Nothing to spare'), look: model.free > 0 ? 'text-emerald-700' : undefined },
    { label: t('On the way|stock'), value: units, hint: units === 0 ? t('Nothing is on the way.') : forJobs === 0 ? t('All of them for stock') : forJobs === units ? t('All of them for jobs') : t('{n} of them for jobs already', { n: forJobs }) },
  ];
  return (
    <Card>
      <dl className="grid grid-cols-2 lg:grid-cols-4">
        {figures.map((f, i) => (
          // Thin lines between them: two by two on a narrow page, all in a row where there is room.
          <div key={f.label} className={cx('border-slate-100 px-5 py-4', i % 2 === 1 && 'border-l', i > 1 && 'border-t lg:border-t-0', i === 2 && 'lg:border-l')}>
            <dt className="text-xs font-medium text-slate-500">{f.label}</dt>
            <dd className={cx('mt-2 text-[26px] leading-none font-semibold tracking-tight tabular-nums', f.value < 0 ? 'text-red-700' : (f.look ?? 'text-slate-900'))}>{f.value}</dd>
            <dd className="mt-2 text-xs break-words text-slate-500">{f.hint}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

const LINK = 'text-xs font-medium text-brand-700 underline-offset-2 hover:underline';

/** The jobs that have some of the model or wait for some, and the way to pass it from one to another. */
function Jobs({ model, jobs }: { model: ModelStockView['model']; jobs: JobShare[] }) {
  const choices: PassingChoice[] = passingChoices(jobs);
  return (
    <Card id="jobs">
      <CardHeader title={t('Whom they are kept for')} />
      {jobs.length === 0 ? (
        <p className="px-5 py-3.5 text-sm text-slate-500">{t('No job has any, and none waits for some.')}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {jobs.map((j) => {
            const window = { id: j.lineId, equipmentId: model.equipmentId, equipment: model.equipment };
            return (
              <li key={j.lineId} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-5 gap-y-1.5 px-5 py-3 text-sm sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_7rem]">
                <div className="min-w-0">
                  <Link href={`/ops/orders/${j.orderId}?tab=goods#equipment`} className="font-medium break-words text-slate-900 hover:text-brand-700">
                    {j.orderNo} {j.customerName}
                  </Link>
                  <span className="block text-xs text-slate-500">{installWords(j)}</span>
                </div>
                <ul className="min-w-0 space-y-0.5">
                  {j.places.map((p) => (
                    <li key={sourceKey(p)} className={cx(p.kind === 'SHELF' ? 'text-slate-900' : isPast(p.expectedOn) ? 'font-medium text-red-700' : 'text-brand-700')}>
                      {unitsWords(p.units, p)}
                    </li>
                  ))}
                  {j.missing > 0 && <li className="font-medium text-red-700">{t('{n} missing', { n: j.missing })}</li>}
                </ul>
                <div className="col-start-2 flex flex-col items-start gap-1 sm:col-start-auto sm:items-end sm:text-right">
                  <PassOn {...window} id={`pass-${window.id}`} from={passFrom(choices, { from: j.orderId })} triggerClassName={LINK} />
                  {j.missing > 0 && <TakeOver {...window} id={`take-${window.id}`} job={j.orderNo} from={passFrom(choices, { to: j.orderId })} triggerClassName={LINK} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** Whom goods on their way are for, each on a line of its own: the job they were ordered for, or the jobs that some of the stock on its way is kept for. */
function forWords(g: ComingGoods): string[] {
  if (g.job) return [t('for {job}', { job: g.job.orderNo })];
  if (g.kept.length === 0) return [t('for stock')];
  return [...g.kept.map((k) => t('{n} for {job}', { n: k.quantity, job: k.orderNo })), ...(g.spare > 0 ? [t('{n} free', { n: g.spare })] : [])];
}

/** What of the model is on its way, and when it comes. */
function Coming({ coming }: { coming: ComingGoods[] }) {
  return (
    <Card id="coming">
      <CardHeader title={t('On the way|stock')} />
      {coming.length === 0 ? (
        <p className="px-5 py-3.5 text-sm text-slate-500">{t('Nothing is on the way.')}</p>
      ) : (
        <Table head={[t('Comes with'), <span key="n" className="block text-right">{t('Units')}</span>, <span key="d" className="block pl-3">{t('Expected on')}</span>]} widths={['46%', '30%', '24%']} minWidth="20rem">
          {coming.map((g) => (
            <tr key={sourceKey(g)}>
              <Td className="break-words">
                {g.order ? (
                  <Link href={`/ops/purchasing/${g.order.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                    {t('PO {poNumber}', { poNumber: g.order.poNumber })}
                  </Link>
                ) : (
                  <Link href={`${STOCK}#brought-over`} className="font-medium text-slate-900 hover:text-brand-700">
                    {t('From {warehouse}', { warehouse: g.from ?? '' })}
                  </Link>
                )}
                <span className="block text-xs text-slate-500">{clauses(g.order?.supplier ?? '', g.toSite ? t('to the customer') : g.warehouse ? t('to {warehouse}', { warehouse: g.warehouse }) : t('nobody has said where to'))}</span>
              </Td>
              <Td className="text-right text-slate-900 tabular-nums">
                {g.quantity}
                {forWords(g).map((words) => (
                  <span key={words} className="block text-xs whitespace-nowrap text-slate-500">
                    {words}
                  </span>
                ))}
              </Td>
              <Td className={cx('whitespace-nowrap', g.late ? 'font-medium text-red-700' : 'text-slate-700')}>
                <span className="block pl-3">{g.expectedOn ? formatDayMonth(g.expectedOn) : <span className="text-slate-400">{t('No day yet')}</span>}</span>
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
