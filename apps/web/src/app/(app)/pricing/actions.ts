'use server';

import { STANDARD_NUMBERS, pricingStandardFrom, saveOrderPricing, updatePricingStandard } from '@bluven/core';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { figure, str } from '@/lib/form';

export async function updateStandardAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const choices = Object.fromEntries(['retailBasis', 'policy', 'commissionGst', 'gstMode'].map((key) => [key, str(formData, key)]));
    const numbers = Object.fromEntries(STANDARD_NUMBERS.map((key) => [key, figure(formData, key)]));
    await updatePricingStandard(ctx, pricingStandardFrom({ ...choices, ...numbers, zone: Number(str(formData, 'zone')) }));
    return { message: 'Saved.' };
  });
}

/** Keeps the calculation as it stands on the page. The figures travel as one field, the way the page has them. */
export async function saveOrderPricingAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  let figures: unknown;
  try {
    figures = JSON.parse(str(formData, 'inputs'));
  } catch {
    return INVALID_REQUEST;
  }
  return runAction(async (ctx) => {
    await saveOrderPricing(ctx, orderId, figures);
    return { message: 'Saved.' };
  });
}
