'use client';

import { useState } from 'react';
import { t } from '#i18n';
import { passGoodsAction } from '@/app/(app)/ops/actions';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from './client';
import { Input, Label, type ButtonSize, type ButtonVariant } from './ui';

/** A job that can have units: what is said of it, how many at most, and how many of them it misses. */
export interface PassTo {
  orderId: string;
  orderNo: string;
  title: string;
  detail: string;
  most: number;
  missing: number;
}

/** Units that a job has at one place, and the jobs that can have them. */
export interface PassFrom {
  orderId: string;
  orderNo: string;
  /** The place, as `sourceKey` has it. */
  source: string;
  title: string;
  detail: string;
  to: PassTo[];
}

interface Passing {
  /** What the fields are called by: one page has several of these windows. */
  id: string;
  equipmentId: string;
  /** What can be passed on, and to whom. At least one, each with at least one job. */
  from: PassFrom[];
}

/**
 * Passes units that one job has to another: which ones, to which job, how many. Either end can be
 * settled by where the window is opened from, and is then only said.
 */
export function PassGoods({
  trigger,
  title,
  description,
  variant,
  size,
  triggerClassName,
  ...passing
}: Passing & { trigger: string; title: string; description?: string; variant?: ButtonVariant; size?: ButtonSize; triggerClassName?: string }) {
  return (
    <Modal trigger={trigger} title={title} description={description} variant={variant} size={size} triggerClassName={triggerClassName}>
      {/* Keyed by what there is: once something was passed on, the window starts from the new numbers. */}
      <PassForm key={passing.from.map((f) => `${f.orderId}${f.source}${f.detail}${f.to.map((x) => `${x.orderId}${x.most}${x.missing}`).join()}`).join('|')} {...passing} />
    </Modal>
  );
}

const keyOf = (f: PassFrom): string => `${f.orderId}|${f.source}`;

function PassForm({ id, equipmentId, from }: Passing) {
  const [fromKey, setFromKey] = useState(keyOf(from[0]!));
  const [toId, setToId] = useState('');
  /** Null: as many as the other job misses, or as it can have. */
  const [typed, setTyped] = useState<string | null>(null);
  const chosen = from.find((f) => keyOf(f) === fromKey) ?? from[0]!;
  const target = chosen.to.find((x) => x.orderId === toId) ?? chosen.to[0]!;
  const count = typed ?? String(target.missing > 0 ? Math.min(target.missing, target.most) : target.most);
  const exchanged = /^\d+$/.test(count) ? Math.min(Number(count), target.most) - target.missing : 0;
  return (
    <ActionForm action={passGoodsAction} className="space-y-4">
      <input type="hidden" name="equipmentId" value={equipmentId} />
      <input type="hidden" name="from" value={chosen.orderId} />
      <Choices
        label={t('Which ones')}
        name={`${id}-source`}
        options={from.map((f) => ({ value: keyOf(f), title: f.title, detail: f.detail }))}
        value={keyOf(chosen)}
        onChange={(value) => {
          setFromKey(value);
          setTyped(null);
        }}
      />
      <input type="hidden" name="source" value={chosen.source} />
      <FieldError name="source" />
      <Choices
        label={t('The job they go to')}
        name={`${id}-target`}
        options={chosen.to.map((x) => ({ value: x.orderId, title: x.title, detail: x.detail }))}
        value={target.orderId}
        onChange={(value) => {
          setToId(value);
          setTyped(null);
        }}
      />
      <input type="hidden" name="to" value={target.orderId} />
      <FieldError name="to" />
      <div>
        <Label htmlFor={`${id}-count`}>{t('How many')}</Label>
        <Input id={`${id}-count`} name="count" value={count} onChange={(event) => setTyped(event.target.value)} required inputMode="numeric" className="max-w-32" />
        <p className="mt-1 text-xs text-slate-500">{target.missing > 0 ? t('{job} misses {missing}, and can have {most} at most.', { job: target.orderNo, missing: target.missing, most: target.most }) : t('{job} can have {most} at most.', { job: target.orderNo, most: target.most })}</p>
        <FieldError name="count" />
      </div>
      {exchanged > 0 && (
        <p className="rounded-lg bg-blue-50 px-3.5 py-2.5 text-sm text-blue-800 ring-1 ring-blue-600/20 ring-inset">
          {t('{n} of them are an exchange: {to} waits for its own, and {from} gets those instead once they come.', { n: exchanged, to: target.orderNo, from: chosen.orderNo })}
        </p>
      )}
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel={t('Saving…')}>{t('Pass them on')}</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** A few things to choose one of, each with a second line. Where there is only one, it is said and not asked. */
function Choices({ label, name, options, value, onChange }: { label: string; name: string; options: { value: string; title: string; detail: string }[]; value: string; onChange: (value: string) => void }) {
  const words = (o: { title: string; detail: string }) => (
    <span className="min-w-0">
      <span className="block text-sm font-medium break-words text-slate-900">{o.title}</span>
      {o.detail && <span className="block text-xs text-slate-500">{o.detail}</span>}
    </span>
  );
  if (options.length === 1)
    return (
      <div>
        <p className="mb-1.5 text-xs font-medium text-slate-600">{label}</p>
        {words(options[0]!)}
      </div>
    );
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium text-slate-600">{label}</legend>
      <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
        {options.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5 hover:bg-slate-50 has-checked:bg-brand-50/60">
            <input type="radio" name={name} value={o.value} checked={o.value === value} onChange={() => onChange(o.value)} className="mt-0.5 size-4 shrink-0 accent-brand-600" />
            {words(o)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
