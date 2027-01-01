import type { WarehouseRow } from '@bluven/core';
import { t } from '#i18n';
import { FieldError } from '@/components/client';
import { Label, Select } from '@/components/ui';

/** Where a supplier brings the goods of a purchase order: to one of our warehouses, or straight to the customer. */
export function ShipToField({ id, warehouses, value }: { id: string; /** The warehouses to choose from. */ warehouses: Pick<WarehouseRow, 'id' | 'name'>[]; /** A warehouse, or "SITE". Empty: not said. */ value: string }) {
  return (
    <div>
      <Label htmlFor={id} optional>
        {t('The goods go to')}
      </Label>
      <Select id={id} name="shipTo" defaultValue={value}>
        <option value="">{t('Not known yet')}</option>
        {warehouses.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
        <option value="SITE">{t('Straight to the customer')}</option>
      </Select>
      <p className="mt-1 text-xs text-slate-500">{t('The jobs that wait for them say so: on the way to the warehouse, or to the customer.')}</p>
      <FieldError name="shipTo" />
    </div>
  );
}
