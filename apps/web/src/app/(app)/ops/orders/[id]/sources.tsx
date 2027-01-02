// The window that says where the units of a line of a job come from: kept by the CRM itself, or as
// a person says, so many from this shelf and so many of what is on its way.
import { orderedForJob, sourceKey, type JobLine, type NamedSource } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { placeWords, type UnitsPlace } from '@/components/stock-places';
import { Input } from '@/components/ui';
import { setLineSourcesAction } from '../../actions';

/** A place the line can take units from, and how many of it are the line's now. */
interface Choice extends UnitsPlace {
  key: string;
  free: number;
  mine: number;
}

/**
 * Every place with something in it for the line, the shelves first: what is free there, and what
 * the line has of it. Also places that are not offered any more, such as a warehouse that was
 * switched off: what the line has there is still its own.
 */
function choicesOf(line: JobLine, sources: readonly NamedSource[]): Choice[] {
  const mine = new Map(line.kept.map((k) => [sourceKey(k), k]));
  const offered = sources.filter((s) => s.equipmentId === line.equipmentId).map((s) => ({ ...s, key: sourceKey(s), mine: mine.get(sourceKey(s))?.quantity ?? 0 }));
  const others = line.kept.filter((k) => !offered.some((c) => c.key === sourceKey(k))).map((k) => ({ ...k, key: sourceKey(k), free: 0, mine: k.quantity }));
  const all = [...offered, ...others].filter((c) => c.free > 0 || c.mine > 0);
  return [...all.filter((c) => c.kind === 'SHELF'), ...all.filter((c) => c.kind !== 'SHELF')];
}

/** How many of a place the line can have. */
const room = (c: Choice): string => (c.mine > 0 ? t('{n} free, besides the {mine} this job has', { n: c.free, mine: c.mine }) : t('{n} free', { n: c.free }));

/**
 * Where the units of a line come from. What is free is kept for the job by the CRM itself, so
 * nothing is to be filled in for it. A person who wants it otherwise takes the second choice and
 * says how many from each place; the CRM leaves the line alone from then on.
 */
export function ChangeSources({ orderId, line, sources }: { orderId: string; line: JobLine; sources: readonly NamedSource[] }) {
  const id = `from-${line.id}`;
  const choices = choicesOf(line, sources);
  const own = orderedForJob(line);
  return (
    <Modal
      trigger={t('Change source')}
      title={t('{equipment}: where they come from', { equipment: line.name })}
      size="sm"
      triggerClassName="text-xs font-medium text-brand-700 underline-offset-2 hover:underline"
      description={own > 0 ? t('{n} were ordered for this job itself and stay with it. This is about the others.', { n: own }) : undefined}
    >
      {/* Keyed by what there is: once it has changed, by this form or by itself, the window starts from the new numbers. */}
      <ActionForm key={`${line.stockByHand}|${line.quantity}|${choices.map((c) => `${c.key}:${c.free}:${c.mine}`).join()}`} action={setLineSourcesAction.bind(null, orderId, line.id)} keepValues className="space-y-4">
        {/* The choices, their labels and the places are siblings: the places show while the second choice is taken. */}
        <fieldset>
          <legend className="sr-only">{t('Where they come from')}</legend>
          <input type="radio" id={`${id}-by-itself`} name="stockByHand" value="" defaultChecked={!line.stockByHand} className="mr-2 size-4 align-middle accent-brand-600" />
          <label htmlFor={`${id}-by-itself`} className="align-middle text-sm text-slate-800">
            {t('What is free is kept for this job by itself')}
          </label>
          <p className="mt-0.5 mb-3 pl-6 text-xs text-slate-500">{t('What is on a shelf first, then what is on its way. Only what neither has is to be ordered.')}</p>
          <input type="radio" id={`${id}-by-hand`} name="stockByHand" value="on" defaultChecked={line.stockByHand} className="peer mr-2 size-4 align-middle accent-brand-600" />
          <label htmlFor={`${id}-by-hand`} className="align-middle text-sm text-slate-800">
            {t('I say how many, and from where')}
          </label>
          <div className="mt-3 hidden pl-6 peer-checked:block">
            {choices.length === 0 ? (
              <p className="text-sm text-slate-600">{t('None are free just now, neither on a shelf nor on their way. With this choice nothing is kept for the job later on either.')}</p>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {choices.map((c) => (
                  <li key={c.key} className="px-3 py-2.5">
                    <div className="flex items-center justify-between gap-4">
                      <label htmlFor={`${id}-${c.key}`} className="min-w-0">
                        <span className="block text-sm break-words text-slate-900">{placeWords(c)}</span>
                        <span className="block text-xs text-slate-500">{room(c)}</span>
                      </label>
                      <Input id={`${id}-${c.key}`} name={`from-${c.key}`} defaultValue={c.mine} required inputMode="numeric" className="w-20 shrink-0 text-right tabular-nums" />
                    </div>
                    <FieldError name={`from-${c.key}`} />
                  </li>
                ))}
              </ul>
            )}
            {line.lost > 0 && <p className="mt-2 text-xs text-slate-500">{t('{lost} written off: that many more can come from stock, to replace them.', { lost: line.lost })}</p>}
            <FieldError name="fromStock" />
            <FieldError name="stockWarehouseId" />
          </div>
        </fieldset>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton pendingLabel={t('Saving…')}>{t('Save')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

/** Whether it can be said where a line's units come from: only goods in the catalogue are kept in stock. */
export const canChangeSources = (line: JobLine): boolean => line.kind === 'GOODS' && !!line.equipmentId;
