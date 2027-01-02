'use client';

// What can be done with one entry of the catalogue. It is written for the browser, as the page shows
// fifty of them at a time: each row sends what it says of the entry, and its windows are made there
// when somebody opens them.
import { useTransition } from 'react';
import { Star } from 'lucide-react';
import { EQUIPMENT_CATEGORIES, EQUIPMENT_CATEGORY_LABEL, EQUIPMENT_FILE_KINDS, EQUIPMENT_FILE_LABEL, type EquipmentCategory, type EquipmentFileKind } from '@bluven/core/domain';
import { t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton, sayOnPage } from '@/components/client';
import { Checkbox, Input, Label, Select, cx } from '@/components/ui';
import { Uploader } from '@/components/uploader';
import { removeEquipmentFileAction } from '../../../installed/actions';
import { setEquipmentInUseAction, updateEquipmentAction } from '../../actions';
import { PriceAndWeight, WarrantyYears } from '../../catalogue';
import { EntrySizes } from '../../entry-sizes';

export interface Entry {
  id: string;
  category: EquipmentCategory;
  name: string;
  brand: string;
  model: string;
  isActive: boolean;
  priceCents: number | null;
  weightGrams: number | null;
  watts: number | null;
  usableWh: number | null;
  nominalWh: number | null;
  warrantyYears: number | null;
  outputWarrantyYears: number | null;
}

/** Counts a model among those the company works with, which every list and every choice shows first. */
export function UseStar({ id, name, inUse, used }: { id: string; name: string; /** The star is set. */ inUse: boolean; /** A job, an order, a shelf or a house has it, so it is one of them with or without the star. */ used: boolean }) {
  const [pending, start] = useTransition();
  const on = inUse || used;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={t('One of the models we use: {name}', { name })}
      title={used ? t('One of the models we use: a job, an order, a shelf or a customer has it.') : on ? t('One of the models we use. Press to take the star away.') : t('Press to count it among the models we use. They come first everywhere.')}
      disabled={pending || (used && inUse)}
      onClick={() =>
        start(async () => {
          const result = await setEquipmentInUseAction(id, inUse ? 'no' : 'yes').catch(() => null);
          if (!result?.ok) sayOnPage(result?.error ?? t('This did not work. Check your connection and try again.'), true);
        })
      }
      className={cx('rounded-md p-1 transition-colors disabled:cursor-default', !used && 'hover:bg-slate-100', pending && 'opacity-50')}
    >
      <Star aria-hidden className={cx('size-4', on ? 'fill-amber-400 text-amber-400' : 'text-slate-300')} strokeWidth={1.75} />
    </button>
  );
}

/** Everything that is kept of an entry. */
export function EditEntry({ entry: e }: { entry: Entry }) {
  const id = `equipment-${e.id}`;
  return (
    <Modal trigger={t('Edit')} title={t('Edit equipment')} size="sm" lazy>
      <ActionForm action={updateEquipmentAction.bind(null, e.id)} keepValues className="space-y-4">
        <div>
          <Label htmlFor={`${id}-category`}>{t('Kind')}</Label>
          <Select id={`${id}-category`} name="category" defaultValue={e.category}>
            {EQUIPMENT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(EQUIPMENT_CATEGORY_LABEL[c])}
              </option>
            ))}
          </Select>
          <FieldError name="category" />
        </div>
        <div>
          <Label htmlFor={`${id}-name`}>{t('Make and model')}</Label>
          <Input id={`${id}-name`} name="name" defaultValue={e.name} required maxLength={120} />
          <p className="mt-1 text-xs text-slate-500">{t('As the lists, the orders and the customer’s page say it.')}</p>
          <FieldError name="name" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor={`${id}-brand`} optional>
              {t('Maker')}
            </Label>
            <Input id={`${id}-brand`} name="brand" defaultValue={e.brand} maxLength={120} />
            <FieldError name="brand" />
          </div>
          <div>
            <Label htmlFor={`${id}-model`} optional>
              {t('Model number')}
            </Label>
            <Input id={`${id}-model`} name="model" defaultValue={e.model} maxLength={120} />
            <p className="mt-1 text-xs text-slate-500">{t('By this number a quote, a design and the official list are matched to it.')}</p>
            <FieldError name="model" />
          </div>
        </div>
        <EntrySizes id={id} category={e.category} name={e.name} watts={e.watts} usableWh={e.usableWh} nominalWh={e.nominalWh} />
        <PriceAndWeight id={id} priceCents={e.priceCents} weightGrams={e.weightGrams} />
        <WarrantyYears id={id} product={e.warrantyYears} output={e.outputWarrantyYears} />
        <Checkbox name="isActive" defaultChecked={e.isActive} label={t('Can be chosen for a job or a purchase order. Untick to take it out of the choices; jobs and orders that have it keep it.')} />
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Save')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

/** What the maker hands out with it. Every customer who has one gets it with the papers of their system. */
export function Papers({ id, name, files, quiet }: { id: string; name: string; files: { id: string; kind: EquipmentFileKind; fileName: string }[]; /** A model nobody here works with: the way in is there, and light. */ quiet: boolean }) {
  return (
    <Modal
      trigger={files.length === 0 ? t('Add|papers') : files.length === 1 ? t('1 file') : t('{n} files', { n: files.length })}
      title={t('Papers for {name}', { name })}
      description={t('Kept here once, they are with every customer who has one of these: on the customer’s own page, and for the electrician on the day.')}
      variant="link"
      size="sm"
      triggerClassName={quiet && files.length === 0 ? 'text-sm text-slate-400 hover:text-brand-700 hover:underline' : undefined}
      lazy
    >
      <div className="space-y-5">
        {EQUIPMENT_FILE_KINDS.map((kind) => (
          <section key={kind}>
            <h3 className="text-[13px] font-semibold text-slate-900">{t(EQUIPMENT_FILE_LABEL[kind])}</h3>
            <ul className="mt-1.5 space-y-1">
              {files
                .filter((f) => f.kind === kind)
                .map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-3 text-sm">
                    <a href={`/api/equipment/files/${f.id}`} target="_blank" rel="noreferrer" className="min-w-0 truncate text-brand-700 hover:underline">
                      {f.fileName}
                    </a>
                    <ActionButton action={removeEquipmentFileAction.bind(null, f.id)} size="sm" variant="ghost" confirm={t('Take “{name}” off? Customers no longer find it with their papers.', { name: f.fileName })}>
                      {t('Take it off')}
                    </ActionButton>
                  </li>
                ))}
            </ul>
            <div className="mt-2">
              <Uploader endpoint={`/api/equipment/${id}/files?kind=${kind}`} compact label={t('Add a file')} />
            </div>
          </section>
        ))}
      </div>
    </Modal>
  );
}
