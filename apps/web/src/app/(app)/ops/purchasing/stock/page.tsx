import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Fragment } from 'react';
import { can, getStockOverview, listTransfers, sizeWords, type StockOverview } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { GroupRow, ModelFilters, modelFacts } from '@/components/model-filters';
import { Badge, Card, CardHeader, EmptyState, Input, Label, LinkButton, PageHeader, Pagination, Table, Td, cx } from '@/components/ui';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { createWarehouseAction } from '../../actions';
import { TransferList } from './on-the-way';
import { AddressField, ServesField, servesWords } from './serves';

export const generateMetadata = pageTitle('Stock');

const PATH = '/ops/purchasing/stock';

/** The warehouses, and below them every model there is with how many are where. */
export default async function StockPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const sp = await searchParams;
  const values = { q: (one(sp.q) ?? '').trim(), kind: one(sp.kind) ?? '', brand: one(sp.brand) ?? '', only: one(sp.only) === '1' };
  const [{ warehouses, stock }, onTheWay] = await Promise.all([
    getStockOverview(ctx, { q: values.q, category: values.kind, brand: values.brand, inStock: values.only, page: Number(one(sp.page) ?? '1') || 1 }),
    listTransfers(ctx),
  ]);

  return (
    <>
      <PageHeader
        title={t('Stock')}
        description={t('What is on the shelves of each warehouse. Free stock is kept by itself for the jobs that wait for it.')}
        actions={
          <Modal trigger={t('Add a warehouse')} title={t('Add a warehouse')} variant="primary" size="md" description={t('A place where goods are kept.')}>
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
        }
      />
      {warehouses.length === 0 ? (
        <Card>
          <EmptyState title={t('No warehouse is on the list yet')}>{t('Add the places where goods are kept. Then count what is on their shelves: the first count is the opening stock.')}</EmptyState>
        </Card>
      ) : (
        <div className="space-y-4">
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {warehouses.map((w) => (
              <Warehouse key={w.id} warehouse={w} />
            ))}
          </ul>
          {onTheWay.length > 0 && (
            <Card>
              <CardHeader title={t('Brought over, on the way')} />
              <TransferList rows={onTheWay} />
            </Card>
          )}
          <Card>
            <ModelFilters path={PATH} values={values} onlyLabel={t('Only what is in stock')} kinds={stock.kinds} brands={stock.brands} />
            {stock.items.length === 0 ? (
              <EmptyState title={t('No model matches your search')}>{t('Try fewer letters, or only the number of the model.')}</EmptyState>
            ) : (
              <Models warehouses={warehouses} items={stock.items} />
            )}
            <div className="border-t border-slate-100">
              <Pagination page={stock.page} pageCount={stock.pageCount} total={stock.total} hrefFor={(p) => withParams(PATH, { q: values.q, kind: values.kind, brand: values.brand, only: values.only ? '1' : undefined, page: p > 1 ? String(p) : undefined })} />
            </div>
          </Card>
        </div>
      )}
    </>
  );
}

/** A warehouse with how much is in it. */
function Warehouse({ warehouse: w }: { warehouse: StockOverview['warehouses'][number] }) {
  const figures: [string, number][] = [
    [t('On the shelf'), w.onShelf],
    [t('Held for jobs'), w.held],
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

/** Every model with what is free of it in each warehouse, and below that what is held. */
function Models({ warehouses, items }: { warehouses: StockOverview['warehouses']; items: StockOverview['stock']['items'] }) {
  const each = Math.min(13, 44 / warehouses.length);
  const groupOf = (i: StockOverview['stock']['items'][number]) => (i.at.length > 0 ? t('In stock') : i.inUse ? t('Models we use, none in stock') : t('All other approved models'));
  return (
    <Table
      head={[t('Model|equipment'), t('Size|equipment'), ...warehouses.map((w) => <span key={w.id} className="block truncate text-right" title={w.name}>{w.name}</span>), <span key="all" className="block text-right">{t('Free in all')}</span>]}
      widths={[`${76 - each * warehouses.length}%`, '13%', ...warehouses.map(() => `${each}%`), '11%']}
      minWidth={`${30 + warehouses.length * 6}rem`}
    >
      {items.map((i, n) => {
        const group = groupOf(i);
        return (
          <Fragment key={i.equipmentId}>
            {(n === 0 || groupOf(items[n - 1]!) !== group) && <GroupRow columns={warehouses.length + 3}>{group}</GroupRow>}
            <tr className={i.isActive ? '' : 'opacity-60'}>
              <Td className="py-2.5!">
                <span className="font-medium break-words text-slate-900">{i.equipment}</span>
                <span className="block text-xs break-words text-slate-500">{modelFacts(i, i.equipment)}</span>
              </Td>
              <Td className="py-2.5! text-slate-600">{sizeWords(i) ?? <span className="text-slate-300">—</span>}</Td>
              {warehouses.map((w) => {
                const at = i.at.find((a) => a.warehouseId === w.id);
                return (
                  <Td key={w.id} className="py-2.5! text-right tabular-nums">
                    <span className={cx(!at || at.free === 0 ? 'text-slate-300' : at.free < 0 ? 'font-medium text-red-700' : 'font-medium text-slate-900')}>{at?.free ?? 0}</span>
                    {!!at?.held && <span className="block text-xs text-slate-500">{t('{n} held', { n: at.held })}</span>}
                  </Td>
                );
              })}
              <Td className={cx('py-2.5! text-right tabular-nums', i.free < 0 ? 'font-semibold text-red-700' : i.free === 0 ? 'text-slate-300' : 'font-semibold text-slate-900')}>{i.free}</Td>
            </tr>
          </Fragment>
        );
      })}
    </Table>
  );
}
