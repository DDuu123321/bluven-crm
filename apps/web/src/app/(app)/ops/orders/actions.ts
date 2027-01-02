'use server';

// What a job has besides its lines: what is settled with somebody outside, and the changes to what was sold.
import { addFormality, agreeVariation, changeVariation, createVariation, declineVariation, markVariationSeen, removeFormality, reopenVariation, updateFormality, withdrawVariation, type VariationInput } from '@bluven/core';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { dateOnly, int, money, str } from '@/lib/form';

// ---- what is settled with somebody outside

/** All the fields of the form: the service takes what is left out as it was. */
const formalityFields = (formData: FormData) => ({
  kind: str(formData, 'kind'),
  title: str(formData, 'title'),
  party: str(formData, 'party'),
  reference: str(formData, 'reference'),
  state: str(formData, 'state'),
  appliedOn: dateOnly(formData, 'appliedOn'),
  doneOn: dateOnly(formData, 'doneOn'),
  waitDays: int(formData, 'waitDays'),
  note: str(formData, 'note'),
});

export async function addFormalityAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await addFormality(ctx, { orderId, ...formalityFields(formData) });
    return { message: 'Added.' };
  });
}

export async function updateFormalityAction(formalityId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(formalityId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updateFormality(ctx, { formalityId, ...formalityFields(formData) });
    return { message: 'Saved.' };
  });
}

export async function removeFormalityAction(formalityId: string): Promise<ActionResult> {
  if (!validArgs(formalityId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await removeFormality(ctx, { formalityId });
  });
}

// ---- changes to what was sold

/**
 * A change as its form sends it: a field "line-<line>" with the new quantity of each line of the
 * list, and up to a few rows "added-<n>-…" for what is new on it. What a field says that is no
 * number is refused by the service, on its field.
 */
function variationFields(formData: FormData): VariationInput {
  const lines: VariationInput['lines'] = [];
  for (const key of new Set(formData.keys())) if (key.startsWith('line-')) lines.push({ lineId: key.slice('line-'.length), quantity: int(formData, key) });
  for (let i = 0; formData.has(`added-${i}-what`); i++) {
    // An empty row goes along, so that what is wrong with another one is said at the right row.
    const quantity = int(formData, `added-${i}-quantity`);
    const what = str(formData, `added-${i}-what`);
    lines.push(what ? { equipmentId: what, quantity } : { kind: str(formData, `added-${i}-kind`), text: str(formData, `added-${i}-text`), quantity: quantity ?? 1 });
  }
  const price = money(formData, 'price');
  return { askedBy: str(formData, 'askedBy'), description: str(formData, 'description'), lines, priceCents: price === null ? null : str(formData, 'sign') === 'less' ? -price : price };
}

const toSeeWords = (toSee: number): string[] => (toSee === 0 ? [] : [`The list could not follow in ${toSee === 1 ? 'one line' : `${toSee} lines`}: see the change.`]);

/** Writes a change down: to be put to the customer, or with the answer they have given already. */
export async function createVariationAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const how = str(formData, 'how');
    const { number, toSee } = await createVariation(ctx, { orderId, ...variationFields(formData), agreed: how === 'WRITING' || how === 'SPOKEN' ? { how, note: str(formData, 'note'), documentId: str(formData, 'documentId') || null } : null });
    return { message: how ? [`Change ${number} is on record, and the list and the price follow it.`, ...toSeeWords(toSee)].join(' ') : `Change ${number} is on record. It waits for the customer.` };
  });
}

export async function changeVariationAction(variationId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(variationId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await changeVariation(ctx, { variationId, ...variationFields(formData) });
    return { message: 'Saved.' };
  });
}

export async function agreeVariationAction(variationId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(variationId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { toSee } = await agreeVariation(ctx, { variationId, how: str(formData, 'how'), note: str(formData, 'note'), documentId: str(formData, 'documentId') || null });
    return { message: ['The customer’s agreement is on record, and the list and the price follow the change.', ...toSeeWords(toSee)].join(' ') };
  });
}

export async function declineVariationAction(variationId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(variationId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await declineVariation(ctx, { variationId, note: str(formData, 'note') });
    return { message: 'The change is declined. What was sold stays as it is.' };
  });
}

export async function withdrawVariationAction(variationId: string): Promise<ActionResult> {
  if (!validArgs(variationId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await withdrawVariation(ctx, { variationId });
    return { message: 'The change is withdrawn.' };
  });
}

/** The answer was a mistake: the change waits for the customer again, and the list and the price go back. */
export async function reopenVariationAction(variationId: string): Promise<ActionResult> {
  if (!validArgs(variationId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { kept } = await reopenVariation(ctx, { variationId });
    return { message: kept > 0 ? `The change waits for the customer again. ${kept === 1 ? 'One line' : `${kept} lines`} of the list could not go back: look at the list.` : 'The change waits for the customer again. The list and the price are as they were before it.' };
  });
}

/** What the list could not follow has been seen to. */
export async function variationSeenAction(variationId: string): Promise<ActionResult> {
  if (!validArgs(variationId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await markVariationSeen(ctx, { variationId });
  });
}
