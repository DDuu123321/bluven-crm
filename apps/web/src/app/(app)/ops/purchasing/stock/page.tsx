import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can, listStock, listTransfers } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, CardHeader, EmptyState, Input, Label, LinkButton, PageHeader, Table, Td } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { createWarehouseAction } from '../../actions';
import { TransferList } from './on-the-way';
import { ServesField, servesWords } from './serves';

export const generateMetadata = pageTitle('Stock');

/** One warehouse is under the other, so their columns stand under each other too. */
const STOCK_COLUMNS = ['55%', '15%', '15%', '15%'];

export default async function StockPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const [stock, onTheWay] = await Promise.all([listStock(ctx), listTransfers(ctx)]);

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
      {stock.length === 0 ? (
        <Card>
          <EmptyState title={t('No warehouse is on the list yet')}>{t('Add the places where goods are kept. Then count what is on their shelves: the first count is the opening stock.')}</EmptyState>
        </Card>
      ) : (
        <div className="space-y-4">
          {onTheWay.length > 0 && (
            <Card>
              <CardHeader title={t('Brought over, on the way')} />
              <TransferList rows={onTheWay} />
            </Card>
          )}
          {stock.map(({ warehouse, items }) => (
            <Card key={warehouse.id}>
              <CardHeader
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <Link href={`/ops/purchasing/stock/${warehouse.id}`} className="hover:underline">
                      {warehouse.name}
                    </Link>
                    {warehouse.states.length > 0 && <Badge tone="blue">{servesWords(warehouse.states)}</Badge>}
                    {!warehouse.isActive && <Badge>{t('Switched off')}</Badge>}
                  </span>
                }
                actions={
                  <LinkButton href={`/ops/purchasing/stock/${warehouse.id}`} size="sm">
                    {warehouse.isActive ? t('Open and count') : t('Open')}
                  </LinkButton>
                }
              />
              {items.length === 0 ? (
                <p className="px-5 py-3 text-sm text-slate-500">{t('Nothing is on record here. Count what is on the shelves to start.')}</p>
              ) : (
                <Table head={[t('Goods'), t('On the shelf'), t('Held for jobs'), t('Free')]} widths={STOCK_COLUMNS} minWidth="28rem">
                  {items.map((i) => (
                    <tr key={i.equipmentId}>
                      <Td className={i.isActive ? 'text-slate-900' : 'text-slate-500'}>{i.equipment}</Td>
                      <Td className="tabular-nums text-slate-700">{i.onShelf}</Td>
                      <Td className="tabular-nums text-slate-700">{i.held}</Td>
                      <Td className={i.free < 0 ? 'tabular-nums font-medium text-red-700' : 'tabular-nums font-medium text-slate-900'}>{i.free}</Td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
