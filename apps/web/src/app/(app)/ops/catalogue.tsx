import { EQUIPMENT_CATEGORIES, EQUIPMENT_CATEGORY_LABEL, likelyCategory, unitsToKiloInput, type EquipmentCategory } from '@bluven/core/domain';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { ModelPicker } from '@/components/model-picker';
import { Input, Label, Select, type ButtonVariant } from '@/components/ui';
import { linkJobLineAction, linkJobLineToNewAction } from './actions';
import { EntrySizes } from './entry-sizes';

/** What one costs us and what one weighs. Either may be left empty until it is known. */
export function PriceAndWeight({ id, priceCents, weightGrams }: { id: string; priceCents: number | null; weightGrams: number | null }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <Label htmlFor={`${id}-price`} optional>
          {t('Price of one, without GST ($)')}
        </Label>
        <Input id={`${id}-price`} name="price" inputMode="decimal" defaultValue={priceCents === null ? '' : (priceCents / 100).toFixed(2)} />
        <p className="mt-1 text-xs text-slate-500">{t('What the supplier charges us. A job’s price is fixed when its final payment comes in.')}</p>
        <FieldError name="price" />
      </div>
      <div>
        <Label htmlFor={`${id}-weight`} optional>
          {t('Weight of one (kg)')}
        </Label>
        <Input id={`${id}-weight`} name="weight" inputMode="decimal" defaultValue={unitsToKiloInput(weightGrams)} />
        <p className="mt-1 text-xs text-slate-500">{t('As on the data sheet. The freight of an order is shared out by weight.')}</p>
        <FieldError name="weight" />
      </div>
    </div>
  );
}

/** How long the maker stands for one. What is installed takes it from here, counted from the day it was switched on. */
export function WarrantyYears({ id, product, output }: { id: string; product: number | null; output: number | null }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <Label htmlFor={`${id}-warranty`} optional>
          {t('Maker’s warranty (years)')}
        </Label>
        <Input id={`${id}-warranty`} name="warrantyYears" inputMode="numeric" defaultValue={product ?? ''} />
        <p className="mt-1 text-xs text-slate-500">{t('On the product itself. After-sales reads from it whether a fault is covered.')}</p>
        <FieldError name="warrantyYears" />
      </div>
      <div>
        <Label htmlFor={`${id}-output-warranty`} optional>
          {t('Output warranty (years)')}
        </Label>
        <Input id={`${id}-output-warranty`} name="outputWarrantyYears" inputMode="numeric" defaultValue={output ?? ''} />
        <p className="mt-1 text-xs text-slate-500">{t('What a panel still has to produce, or a battery still has to hold.')}</p>
        <FieldError name="outputWarrantyYears" />
      </div>
    </div>
  );
}

/** The fields of a new entry in the catalogue. */
export function NewEntryFields({ id, category = 'PANEL', name = '' }: { id: string; category?: EquipmentCategory; name?: string }) {
  return (
    <>
      <div>
        <Label htmlFor={`${id}-category`}>{t('Kind')}</Label>
        <Select id={`${id}-category`} name="category" defaultValue={category}>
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
        <Input id={`${id}-name`} name="name" required maxLength={120} defaultValue={name} placeholder={t('As it is written on the supplier’s quote')} />
        <p className="mt-1 text-xs text-slate-500">{t('One entry for each model: two sizes of the same battery are two entries.')}</p>
        <FieldError name="name" />
      </div>
      <EntrySizes id={id} category={category} name={name} watts={null} usableWh={null} nominalWh={null} />
      <PriceAndWeight id={id} priceCents={null} weightGrams={null} />
      <WarrantyYears id={id} product={null} output={null} />
    </>
  );
}

function Buttons({ label }: { label: string }) {
  return (
    <>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton>{label}</SubmitButton>
      </div>
    </>
  );
}

/** What to look for first when a wording is to be matched: the longest run in it that reads like a model number. */
const numberIn = (text: string): string =>
  text
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+]+$/gu, ''))
    .filter((word) => word.length >= 4 && /\p{L}/u.test(word) && /\p{N}/u.test(word) && !/^[\d.,]+\s?k?wh?p?$/i.test(word))
    .sort((a, b) => b.length - a.length)[0] ?? '';

/**
 * Says which entry of the catalogue a job's goods are: one that is there, or a new one that is
 * added on the spot. `taken` are those the job's list has already.
 */
export function MatchLine({ orderId, lineId, text, taken, variant = 'link' }: { orderId: string; lineId: string; text: string; taken: readonly string[]; variant?: ButtonVariant }) {
  return (
    <Modal trigger={t('Match')} title={t('Match “{text}” to the catalogue', { text })} size="sm" variant={variant} description={t('Goods in the catalogue can be ordered and taken from stock, and have a price and a weight.')}>
      <div className="space-y-5">
        <ActionForm action={linkJobLineAction.bind(null, orderId, lineId)} className="space-y-4">
          <div>
            <Label htmlFor={`line-link-${lineId}`}>{t('Catalogue entry')}</Label>
            <ModelPicker id={`line-link-${lineId}`} name="equipmentId" start={numberIn(text)} except={taken} free />
            <FieldError name="equipmentId" />
          </div>
          <Buttons label={t('Match')} />
        </ActionForm>
        <details className="border-t border-slate-100 pt-4">
          <summary className="cursor-pointer text-sm font-medium text-brand-700">{t('Not in the catalogue yet? Add it here')}</summary>
          <div className="mt-4">
            <ActionForm action={linkJobLineToNewAction.bind(null, orderId, lineId)} keepValues className="space-y-4">
              <NewEntryFields id={`line-new-${lineId}`} category={likelyCategory(text)} name={text.slice(0, 120)} />
              <Buttons label={t('Add and match')} />
            </ActionForm>
          </div>
        </details>
      </div>
    </Modal>
  );
}
