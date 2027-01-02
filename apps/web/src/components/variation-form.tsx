'use client';

import { useState } from 'react';
import { LINE_KIND_LABEL, VARIATION_ASKERS, VARIATION_ASKER_LABEL, type LineKind } from '@bluven/core/domain';
import { t } from '#i18n';
import type { ActionFn } from '@/lib/action-types';
import { ActionForm, CancelButton, FieldError, FormMessage, SubmitButton } from './client';
import { ModelPicker } from './model-picker';
import { Input, Label, Select, Textarea, buttonClass } from './ui';

export interface VariationFormLine {
  id: string;
  kind: LineKind;
  name: string;
  /** How many the list has now. */
  now: number;
  /** How many the change makes of it. Left out: as the list has it. */
  to?: number;
}
export interface VariationFormAdded {
  equipmentId: string | null;
  kind: LineKind;
  name: string;
  quantity: number;
}

/**
 * A change to what was sold: who wanted it, what it is, how many of each line there are to be, what
 * is new, and what it does to the price. A new one can be put to the customer, or noted with the
 * answer they gave already.
 */
export function VariationForm({
  action,
  id,
  lines,
  added = [],
  documents,
  askedBy,
  description,
  priceCents,
  fresh,
  listFixed,
}: {
  action: ActionFn;
  id: string;
  lines: VariationFormLine[];
  added?: VariationFormAdded[];
  /** The files of the order, to name the one the customer agreed in. */
  documents: { id: string; fileName: string }[];
  askedBy?: string;
  description?: string;
  priceCents?: number;
  /** A new one: how the customer agrees is asked as well. */
  fresh?: boolean;
  /** The installation is done: only the price can change. */
  listFixed?: boolean;
}) {
  const [rows, setRows] = useState<VariationFormAdded[]>(added);
  const [how, setHow] = useState('');
  return (
    <ActionForm action={action} className="space-y-4">
      <div>
        <Label htmlFor={`${id}-asked`}>{t('Who wanted it')}</Label>
        <Select id={`${id}-asked`} name="askedBy" defaultValue={askedBy ?? 'CUSTOMER'}>
          {VARIATION_ASKERS.map((a) => (
            <option key={a} value={a}>
              {t(VARIATION_ASKER_LABEL[a])}
            </option>
          ))}
        </Select>
        <FieldError name="askedBy" />
      </div>
      <div>
        <Label htmlFor={`${id}-what`}>{t('What changes')}</Label>
        <Textarea id={`${id}-what`} name="description" rows={2} required maxLength={2000} defaultValue={description ?? ''} placeholder={t('A second battery, mounted next to the first one')} />
        <p className="mt-1 text-xs text-slate-500">{t('In English: the customer reads it on their page.')}</p>
        <FieldError name="description" />
      </div>

      {!listFixed && (
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">{t('How many there are to be')}</p>
          {lines.length > 0 && (
            <ul className="divide-y divide-slate-100 rounded-md ring-1 ring-slate-200/70 ring-inset">
              {lines.map((l) => (
                <li key={l.id} className="px-3 py-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor={`${id}-${l.id}`} className="min-w-0 text-sm text-slate-800">
                      {l.name} <span className="text-xs text-slate-500">{l.to !== undefined && l.to !== l.now ? t('{n} now', { n: l.now }) : ''}</span>
                    </label>
                    <Input id={`${id}-${l.id}`} name={`line-${l.id}`} inputMode="numeric" defaultValue={l.to ?? l.now} className="w-20 text-right" />
                  </div>
                  <FieldError name={`line-${l.id}`} />
                </li>
              ))}
            </ul>
          )}
          {rows.map((r, i) => (
            <div key={i} className="mt-2 rounded-md bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70 ring-inset">
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_5rem]">
                <ModelPicker
                  id={`${id}-added-${i}`}
                  name={`added-${i}-what`}
                  label={t('What is new')}
                  chosen={r.equipmentId ? { id: r.equipmentId, name: r.name } : null}
                  placeholder={t('A model. Leave it empty for anything else')}
                  onChoose={(model) => setRows((was) => was.map((row, j) => (j === i ? { ...row, equipmentId: model?.id ?? null, name: model?.name ?? '' } : row)))}
                />
                <Input aria-label={t('Quantity')} name={`added-${i}-quantity`} inputMode="numeric" defaultValue={r.quantity} className="text-right" />
              </div>
              {!r.equipmentId && (
                <div className="mt-2 grid gap-2 sm:grid-cols-[8rem_minmax(0,1fr)]">
                  <Select aria-label={t('Kind')} name={`added-${i}-kind`} defaultValue={r.kind === 'GOODS' ? 'WORK' : r.kind}>
                    {(['WORK', 'FEE', 'GOODS'] as const).map((k) => (
                      <option key={k} value={k}>
                        {t(LINE_KIND_LABEL[k])}
                      </option>
                    ))}
                  </Select>
                  <Input aria-label={t('What is new, in words')} name={`added-${i}-text`} maxLength={200} defaultValue={r.name} placeholder={t('Trenching, 12 metres')} />
                </div>
              )}
              <FieldError name={`added-${i}`} />
            </div>
          ))}
          <button type="button" className={`${buttonClass('secondary', 'sm')} mt-2`} onClick={() => setRows((was) => [...was, { equipmentId: null, kind: 'WORK', name: '', quantity: 1 }])}>
            {rows.length > 0 ? t('Another new line') : t('Add something new')}
          </button>
          <FieldError name="lines" />
        </div>
      )}

      <div>
        <Label htmlFor={`${id}-price`}>{t('What it does to the price, GST included ($)')}</Label>
        <div className="flex gap-2">
          <Select aria-label={t('More or less')} name="sign" defaultValue={(priceCents ?? 0) < 0 ? 'less' : 'more'} className="w-32">
            <option value="more">{t('More by')}</option>
            <option value="less">{t('Less by')}</option>
          </Select>
          <Input id={`${id}-price`} name="price" inputMode="decimal" required defaultValue={priceCents === undefined ? '' : (Math.abs(priceCents) / 100).toFixed(2)} />
        </div>
        <p className="mt-1 text-xs text-slate-500">{t('Enter 0 if the price stays the same. The balance and the invoice follow once the customer has agreed.')}</p>
        <FieldError name="price" />
      </div>

      {fresh && (
        <div className="space-y-3 border-t border-slate-100 pt-4">
          <div>
            <Label htmlFor={`${id}-how`}>{t('The customer’s answer')}</Label>
            <Select id={`${id}-how`} name="how" value={how} onChange={(e) => setHow(e.target.value)}>
              <option value="">{t('Not there yet: put it to them on their page')}</option>
              <option value="WRITING">{t('They agreed in writing')}</option>
              <option value="SPOKEN">{t('They agreed by word of mouth')}</option>
            </Select>
            <FieldError name="how" />
          </div>
          {how && <AgreementFields id={id} documents={documents} />}
        </div>
      )}
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel={t('Saving…')}>{t('Save')}</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** What is noted of an agreement that came another way than on the customer's page. */
export function AgreementFields({ id, documents }: { id: string; documents: { id: string; fileName: string }[] }) {
  return (
    <>
      <div>
        <Label htmlFor={`${id}-note`} optional>
          {t('When and how they said so')}
        </Label>
        <Input id={`${id}-note`} name="note" maxLength={1000} placeholder={t('For example by phone on Tuesday, or in the e-mail of 4 March')} />
        <FieldError name="note" />
      </div>
      {documents.length > 0 && (
        <div>
          <Label htmlFor={`${id}-file`} optional>
            {t('The file it is in')}
          </Label>
          <Select id={`${id}-file`} name="documentId" defaultValue="">
            <option value="">{t('None')}</option>
            {documents.map((d) => (
              <option key={d.id} value={d.id}>
                {d.fileName}
              </option>
            ))}
          </Select>
          <FieldError name="documentId" />
        </div>
      )}
    </>
  );
}
