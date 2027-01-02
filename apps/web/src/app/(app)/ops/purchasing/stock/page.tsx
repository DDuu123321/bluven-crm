import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Fragment } from 'react';
import { ArrowLeftRight, ShoppingCart, Truck } from 'lucide-react';
import { EQUIPMENT_CATEGORIES, EQUIPMENT_CATEGORY_LABEL, can, getStockOverview, listTransfers, sizeWords, type StockOverview, type StockOverviewRow } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { FilterCheck, FilterSearch, FilterSelect } from '@/components/list-filters';
import { modelFacts } from '@/components/model-filters';
import { Badge, Card, CardHeader, EmptyState, Input, Label, LinkButton, PageHeader, Pagination, Stat, buttonClass, cx } from '@/components/ui';
import { clauses, formatDayMonth } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { createWarehouseAction } from '../../actions';
import { TransferList } from './on-the-way';
import { AddressField, ServesField, servesWords } from './serves';

export const generateMetadata = pageTitle('Stock');

const PATH = '/ops/purchasing/stock';

/** How the stock stands: what is to be done about it, every model the company works with, and the warehouses. */
export default async function StockPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const sp = await searchParams;
  const values = { q: (one(sp.q) ?? '').trim(), kind: one(sp.kind) ?? '', warehouse: one(sp.warehouse) ?? '', only: one(sp.only) === '1' };
  const [{ warehouses, stock, toDo, onOrder, notInUse }, onTheWay] = await Promise.all([
    getStockOverview(ctx, { q: values.q, category: values.kind, warehouseId: values.warehouse || undefined, inStock: values.only, page: Number(one(sp.page) ?? '1') || 1 }),
    listTransfers(ctx),
  ]);
  const narrowed = !!(values.q || values.kind || values.warehouse || values.only);

  return (
    <>
      <PageHeader title={t('Stock')} description={t('The models the company works with: how many there are, whom they are kept for, and how many are on their way.')} actions={warehouses.length === 0 && <AddWarehouse first />} />
      {warehouses.length === 0 ? (
        <Card>
          <EmptyState title={t('No warehouse is on the list yet')}>{t('Add the places where goods are kept. Then count what is on their shelves: the first count is the opening stock.')}</EmptyState>
        </Card>
      ) : (
        <div className="space-y-5">
          <ToDo toDo={toDo} onOrder={onOrder} moving={onTheWay} />
          <Card>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-slate-100 px-5 py-3.5">
              <Form action={PATH} scroll={false} className="flex min-w-0 grow basis-full flex-wrap items-center gap-2 xl:basis-0">
                <FilterSearch id="model-search" name="q" label={t('Search the models')} value={values.q} placeholder={t('Maker or model number')} className="min-w-56 flex-1 sm:max-w-xs" />
                {warehouses.length > 1 && (
                  <FilterSelect id="stock-warehouse" name="warehouse" label={t('Warehouse')} value={values.warehouse}>
                    <option value="">{t('All|warehouses')}</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </FilterSelect>
                )}
                <FilterSelect id="stock-kind" name="kind" label={t('Kind')} value={values.kind}>
                  <option value="">{t('All|kinds')}</option>
                  {EQUIPMENT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {t(EQUIPMENT_CATEGORY_LABEL[c])}
                    </option>
                  ))}
                </FilterSelect>
                <FilterCheck name="only" label={t('Only what is in stock')} checked={values.only} />
                <button type="submit" className={buttonClass('secondary')}>
                  {t('Search')}
                </button>
                {narrowed && (
                  <Link href={PATH} scroll={false} className="text-xs text-slate-500 hover:text-slate-800">
                    {t('Clear the search')}
                  </Link>
                )}
              </Form>
              {notInUse > 0 && !values.q && <p className="text-xs text-slate-500">{t('{n} more approved models are not in use. A search finds them.', { n: notInUse.toLocaleString('en-AU') })}</p>}
            </div>
            {stock.items.length === 0 ? (
              narrowed ? (
                <EmptyState title={t('No model matches your search')}>{t('Try fewer letters, or only the number of the model.')}</EmptyState>
              ) : (
                <EmptyState title={t('No model is in use yet')}>{t('Models come here once a job needs them, they are ordered, or a warehouse was counted.')}</EmptyState>
              )
            ) : (
              <Models items={stock.items} />
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-slate-100">
              <div className="min-w-64 flex-1">
                <Pagination
                  page={stock.page}
                  pageCount={stock.pageCount}
                  total={stock.total}
                  hrefFor={(p) => withParams(PATH, { q: values.q, kind: values.kind, warehouse: values.warehouse, only: values.only ? '1' : undefined, page: p > 1 ? String(p) : undefined })}
                />
              </div>
              <p className="px-5 pb-3 text-xs text-slate-500 sm:py-3">{t('Free is what is on the shelf, less what is kept for jobs.')}</p>
            </div>
          </Card>
          {onTheWay.length > 0 && (
            <Card id="brought-over">
              <CardHeader title={t('Brought over, on the way')} />
              <TransferList rows={onTheWay} />
            </Card>
          )}
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900">{t('Warehouses')}</h2>
              <AddWarehouse />
            </div>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {warehouses.map((w) => (
                <Warehouse key={w.id} warehouse={w} />
              ))}
            </ul>
          </section>
        </div>
      )}
    </>
  );
}

/** Adds a warehouse. `first`: there is none yet, so it is what the page is for. */
function AddWarehouse({ first }: { first?: boolean }) {
  return (
    <Modal trigger={t('Add a warehouse')} title={t('Add a warehouse')} variant={first ? 'primary' : 'secondary'} size={first ? 'md' : 'sm'} description={t('A place where goods are kept.')}>
      <ActionForm action={createWarehouseAction} className="space-y-4">
        <div>
          <Label htmlFor="new-warehouse-name">{t('Name')}</Label>
          <Input id="new-warehouse-name" name="name" required maxLength={80} placeholder={t('For example: Main warehouse')} />
          <FieldError name="name" />
        </div>
        <AddressField id="new-warehouse-address" address="" />
        <ServesField states={[]} />
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Add')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

/** When something that is on its way comes, for the line under a figure. */
function whenWords(all: number, late: number, firstOn: Date | null): string {
  if (all === 0) return t('Nothing is on the way.');
  if (late > 0) return late === 1 ? t('1 should have come by now.') : t('{n} should have come by now.', { n: late });
  return firstOn ? t('The next is expected on {date}.', { date: formatDayMonth(firstOn) }) : t('None of them has a day yet.');
}

/** What is to be done about the stock, and what is on its way to it. */
function ToDo({ toDo, onOrder, moving }: Pick<StockOverview, 'toDo' | 'onOrder'> & { moving: Awaited<ReturnType<typeof listTransfers>> }) {
  const days = moving.flatMap((x) => (x.expectedOn ? [x.expectedOn] : [])).sort((a, b) => a.getTime() - b.getTime());
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Stat
        label={t('Goods to order|stock')}
        value={toDo.order}
        tone={toDo.order > 0 ? 'warn' : undefined}
        icon={<ShoppingCart strokeWidth={1.75} />}
        href="/ops/purchasing"
        hint={toDo.bring > 0 ? (toDo.bring === 1 ? t('1 more can be brought over from another warehouse.') : t('{n} more can be brought over from another warehouse.', { n: toDo.bring })) : toDo.order > 0 ? t('What jobs miss and no warehouse has.') : t('Every job has what it needs, or it is on the way.')}
      />
      <Stat label={t('Purchase orders on the way')} value={onOrder.orders} tone={onOrder.late > 0 ? 'bad' : undefined} icon={<Truck strokeWidth={1.75} />} href="/ops/purchasing?tab=orders" hint={whenWords(onOrder.orders, onOrder.late, onOrder.firstOn)} />
      <Stat label={t('Brought over, on the way')} value={moving.length} tone={moving.some((x) => x.late) ? 'bad' : undefined} icon={<ArrowLeftRight strokeWidth={1.75} />} href={moving.length > 0 ? '#brought-over' : undefined} hint={whenWords(moving.length, moving.filter((x) => x.late).length, days[0] ?? null)} />
    </div>
  );
}

/** What is to be done about a model that jobs miss some of, or that there is enough of it. */
function NextStep({ item: i }: { item: StockOverviewRow }) {
  if (i.steps.length === 0) return i.onShelf > 0 || i.coming.units > 0 ? <Badge tone="green" dot>{t('Enough')}</Badge> : null;
  const places = i.at.filter((a) => a.free > 0).map((a) => t('{free} at {warehouse}', { free: a.free, warehouse: a.warehouse }));
  return (
    <div className="space-y-2">
      {i.steps.map((s) => (
        <div key={s.kind}>
          <Badge tone={s.kind === 'BRING' ? 'blue' : 'red'} dot>
            {s.kind === 'BRING' ? t('Missing {n}, can be brought over', { n: s.units }) : t('Missing {n}, to be ordered', { n: s.units })}
          </Badge>
          <p className="mt-1 text-xs break-words text-slate-500">{clauses(t('For {jobs}', { jobs: s.jobs.join(t(', ')) }), s.kind === 'BRING' && places.length > 0 ? t('free: {places}', { places: places.join(t(', ')) }) : '')}</p>
        </div>
      ))}
    </div>
  );
}

/** What of a model is on its way: when the first of it comes, and how many of them are for jobs. */
function comingWords({ units, forJobs, firstOn, late }: StockOverviewRow['coming']): string[] {
  if (units === 0) return [];
  return [
    !firstOn ? t('no day yet') : late ? t('should have come {date}', { date: formatDayMonth(firstOn) }) : t('from {date}', { date: formatDayMonth(firstOn) }),
    forJobs === 0 ? '' : forJobs === units ? t('all of them for jobs') : t('{n} of them for jobs', { n: forJobs }),
  ].filter(Boolean);
}

/** Under which heading a model stands: its kind, or that the company does not work with it. */
const groupOf = (i: StockOverviewRow): string => (!i.inUse ? t('Other approved models') : !i.isActive ? t('Switched off') : t(EQUIPMENT_CATEGORY_LABEL[i.category]));

const NUMBER = 'px-3 py-3 text-right align-top tabular-nums';

/**
 * The models, a row each: how many are on the shelves, kept for jobs, free and on their way, and
 * what is to be done. On a telephone only what is free has a column; the rest stands under the name.
 */
function Models({ items }: { items: StockOverviewRow[] }) {
  const head = 'py-2.5 font-medium';
  return (
    <table className="w-full table-fixed border-collapse text-left text-sm">
      <colgroup>
        <col />
        <col className="hidden w-20 md:table-column" />
        <col className="hidden w-28 md:table-column" />
        <col className="w-16 md:w-20" />
        <col className="hidden w-44 md:table-column" />
        <col className="hidden w-64 lg:table-column" />
      </colgroup>
      <thead>
        <tr className="border-b border-slate-200 text-xs text-slate-500">
          <th scope="col" className={cx(head, 'pr-3 pl-5')}>
            {t('Model|equipment')}
          </th>
          <th scope="col" className={cx(head, 'hidden px-3 text-right md:table-cell')}>
            {t('On the shelf')}
          </th>
          <th scope="col" className={cx(head, 'hidden px-3 text-right md:table-cell')}>
            {t('Kept for jobs')}
          </th>
          <th scope="col" className={cx(head, 'px-3 text-right')}>
            {t('Free')}
          </th>
          <th scope="col" className={cx(head, 'hidden px-3 text-right md:table-cell')}>
            {t('On the way|stock')}
          </th>
          <th scope="col" className={cx(head, 'hidden pr-5 pl-8 lg:table-cell')}>
            {t('Next step|stock')}
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {items.map((i, n) => {
          const group = groupOf(i);
          const coming = comingWords(i.coming);
          const places = i.at.filter((a) => a.onShelf !== 0).map((a) => `${a.warehouse} ${a.onShelf}`);
          const under = i.inUse ? places.join(t(', ')) || t('None in stock') : [modelFacts(i, i.equipment), sizeWords(i) ?? ''].filter(Boolean).join(' · ');
          const nothing = i.onShelf === 0 && i.held === 0 && i.coming.units === 0 && i.steps.length === 0;
          return (
            <Fragment key={i.equipmentId}>
              {(n === 0 || groupOf(items[n - 1]!) !== group) && (
                <tr className="bg-slate-50/80">
                  {/* As many cells as there are columns at this width. One more, and the table makes room for it out of the names. */}
                  <th colSpan={2} scope="colgroup" className="px-5 py-1.5 text-left text-xs font-medium text-slate-500">
                    {group}
                  </th>
                  <td colSpan={3} className="hidden md:table-cell" />
                  <td className="hidden lg:table-cell" />
                </tr>
              )}
              <tr className={cx('transition-colors hover:bg-slate-50/70', !i.isActive && 'opacity-60')}>
                <td className="py-3 pr-3 pl-5 align-top">
                  <Link href={`${PATH}/models/${i.equipmentId}`} className="font-medium break-words text-slate-900 hover:text-brand-700">
                    {i.equipment}
                  </Link>
                  {under && <span className="block text-xs break-words text-slate-500">{under}</span>}
                  {i.held !== 0 && <span className="block text-xs text-slate-500 md:hidden">{t('{n} kept for jobs', { n: i.held })}</span>}
                  {coming.length > 0 && <span className={cx('block text-xs md:hidden', i.coming.late ? 'font-medium text-red-700' : 'text-slate-500')}>{clauses(t('{n} on the way', { n: i.coming.units }), ...coming)}</span>}
                  <div className="mt-1.5 empty:hidden lg:hidden">
                    <NextStep item={i} />
                  </div>
                </td>
                <td className={cx(NUMBER, 'hidden md:table-cell', i.onShelf < 0 ? 'text-red-700' : i.onShelf === 0 ? 'text-slate-300' : 'text-slate-900')}>{i.onShelf}</td>
                <td className={cx(NUMBER, 'hidden md:table-cell', i.held === 0 ? 'text-slate-300' : 'text-slate-900')}>{i.held}</td>
                <td className={cx(NUMBER, i.free < 0 ? 'font-semibold text-red-700' : i.free === 0 ? (nothing ? 'text-slate-300' : 'font-semibold text-slate-400') : 'font-semibold text-emerald-700')}>{i.free}</td>
                <td className={cx(NUMBER, 'hidden md:table-cell', i.coming.units === 0 ? 'text-slate-300' : 'text-slate-900')}>
                  {i.coming.units}
                  {coming.map((words, line) => (
                    <span key={words} className={cx('block text-xs', line === 0 && i.coming.late ? 'font-medium text-red-700' : 'text-slate-500')}>
                      {words}
                    </span>
                  ))}
                </td>
                <td className="hidden py-3 pr-5 pl-8 align-top lg:table-cell">
                  <NextStep item={i} />
                </td>
              </tr>
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

/** A warehouse with how much is in it. */
function Warehouse({ warehouse: w }: { warehouse: StockOverview['warehouses'][number] }) {
  const figures: [string, number][] = [
    [t('On the shelf'), w.onShelf],
    [t('Kept for jobs'), w.held],
    [t('Free'), w.free],
  ];
  return (
    <li className="flex flex-col rounded-xl border border-slate-200/80 bg-surface p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href={`${PATH}/${w.id}`} className="text-sm font-semibold break-words text-slate-900 hover:text-brand-700">
            {w.name}
          </Link>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
            {w.states.length > 0 && <Badge tone="blue">{servesWords(w.states)}</Badge>}
            {!w.isActive && <Badge>{t('Switched off')}</Badge>}
            {w.models === 0 ? t('Nothing on record yet') : w.models === 1 ? t('1 model') : t('{n} models', { n: w.models })}
          </p>
        </div>
        <LinkButton href={`${PATH}/${w.id}`} size="sm" className="shrink-0">
          {w.isActive ? t('Open and count') : t('Open')}
        </LinkButton>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2">
        {figures.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className={cx('mt-0.5 text-lg leading-tight font-semibold tabular-nums', value < 0 ? 'text-red-700' : value === 0 ? 'text-slate-300' : 'text-slate-900')}>{value.toLocaleString('en-AU')}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}
