import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can, listStock } from '@bluven/core';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, CardHeader, EmptyState, Input, Label, LinkButton, PageHeader, Table, Td } from '@/components/ui';
import { requireSession } from '@/lib/session';
import { createWarehouseAction } from '../../actions';

export const metadata: Metadata = { title: 'Stock' };

export default async function StockPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const stock = await listStock(ctx);

  return (
    <>
      <PageHeader
        back={{ href: '/ops/purchasing', label: 'Purchasing' }}
        title="Stock"
        description="What is on the shelves of each warehouse, worked out from the counts, the goods that came in and the goods that went out for jobs. Part of it is held for jobs: what they take from stock there, and what came in for them. The rest is free to take."
        actions={
          <Modal trigger="Add a warehouse" title="Add a warehouse" variant="primary" size="md" description="A place where goods are kept. Once it is on the list, it is chosen when goods come in and when a job takes from stock.">
            <ActionForm action={createWarehouseAction} className="space-y-4">
              <div>
                <Label htmlFor="new-warehouse-name">Name</Label>
                <Input id="new-warehouse-name" name="name" required maxLength={80} placeholder="For example: Main warehouse" />
                <FieldError name="name" />
              </div>
              <FormMessage />
              <div className="flex justify-end gap-2">
                <CancelButton />
                <SubmitButton>Add</SubmitButton>
              </div>
            </ActionForm>
          </Modal>
        }
      />
      {stock.length === 0 ? (
        <Card>
          <EmptyState title="No warehouse is on the list yet">Add the places where goods are kept. Then count what is on their shelves: the first count is the opening stock.</EmptyState>
        </Card>
      ) : (
        <div className="space-y-4">
          {stock.map(({ warehouse, items }) => (
            <Card key={warehouse.id}>
              <CardHeader
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <Link href={`/ops/purchasing/stock/${warehouse.id}`} className="hover:underline">
                      {warehouse.name}
                    </Link>
                    {!warehouse.isActive && <Badge>Switched off</Badge>}
                  </span>
                }
                actions={
                  <LinkButton href={`/ops/purchasing/stock/${warehouse.id}`} size="sm">
                    {warehouse.isActive ? 'Open and count' : 'Open'}
                  </LinkButton>
                }
              />
              {items.length === 0 ? (
                <p className="px-4 py-3 text-sm text-slate-500">Nothing is on record here. Count what is on the shelves to start.</p>
              ) : (
                <Table head={['Goods', 'On the shelf', 'Held for jobs', 'Free']}>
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
