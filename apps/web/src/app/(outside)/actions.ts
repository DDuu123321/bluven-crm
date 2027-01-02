'use server';

// What the customer and the electrician can say on their pages. Nobody is signed in here: the
// address of the page is what says who is speaking, and the services check that it is in use and
// that the visit or the change belongs to it.
import {
  customerAnswersChange,
  customerAsks,
  customerAsksForDay,
  customerDaySuits,
  electricianAsksForDay,
  electricianComes,
  electricianFinished,
  electricianHasGoods,
  electricianNotFinished,
} from '@bluven/core';
import { INVALID_REQUEST, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { bool, dateOnly, str } from '@/lib/form';
import { fromPage } from '@/lib/outside';

// ---------------------------------------------------------------------------
// The customer
// ---------------------------------------------------------------------------

export async function daySuitsAction(token: string, visitId: string): Promise<ActionResult> {
  if (!validArgs(token, visitId)) return INVALID_REQUEST;
  return fromPage('CUSTOMER', token, async (ctx) => {
    await customerDaySuits(ctx, { token, visitId });
    return 'Thank you. We have noted that the day suits you.';
  });
}

export async function otherDayAction(token: string, visitId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(token, visitId, formData)) return INVALID_REQUEST;
  return fromPage('CUSTOMER', token, async (ctx) => {
    await customerAsksForDay(ctx, { token, visitId, day: dateOnly(formData, 'day'), note: str(formData, 'note') });
    return 'Thank you. We will get back to you about the day.';
  });
}

export async function agreeToChangeAction(token: string, variationId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(token, variationId, formData)) return INVALID_REQUEST;
  return fromPage('CUSTOMER', token, async (ctx) => {
    await customerAnswersChange(ctx, { token, variationId, agreed: true, name: str(formData, 'name') });
    return 'Thank you. You have agreed to the change.';
  });
}

export async function declineChangeAction(token: string, variationId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(token, variationId, formData)) return INVALID_REQUEST;
  return fromPage('CUSTOMER', token, async (ctx) => {
    await customerAnswersChange(ctx, { token, variationId, agreed: false, name: '', note: str(formData, 'note') });
    return 'We have noted that you do not want this change.';
  });
}

export async function askAction(token: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(token, formData)) return INVALID_REQUEST;
  return fromPage('CUSTOMER', token, async (ctx) => {
    const { requestNo } = await customerAsks(ctx, { token, text: str(formData, 'text'), phone: str(formData, 'phone'), deviceId: str(formData, 'deviceId') || null });
    return `Thank you. We have it under the number ${requestNo} and will get back to you.`;
  });
}

// ---------------------------------------------------------------------------
// The electrician
// ---------------------------------------------------------------------------

export async function comesAction(token: string): Promise<ActionResult> {
  if (!validArgs(token)) return INVALID_REQUEST;
  return fromPage('ELECTRICIAN', token, async (ctx) => {
    await electricianComes(ctx, { token });
    return 'Thank you. We know that you will be there.';
  });
}

export async function anotherDayAction(token: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(token, formData)) return INVALID_REQUEST;
  return fromPage('ELECTRICIAN', token, async (ctx) => {
    await electricianAsksForDay(ctx, { token, day: dateOnly(formData, 'day'), note: str(formData, 'note') });
    return 'Thank you. We will get back to you about the day.';
  });
}

export async function finishedAction(token: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(token, formData)) return INVALID_REQUEST;
  return fromPage('ELECTRICIAN', token, async (ctx) => {
    await electricianFinished(ctx, { token, on: dateOnly(formData, 'on'), comeBack: bool(formData, 'comeBack'), note: str(formData, 'note') });
    return 'Thank you. We have it and will look at it.';
  });
}

export async function notFinishedAction(token: string): Promise<ActionResult> {
  if (!validArgs(token)) return INVALID_REQUEST;
  return fromPage('ELECTRICIAN', token, async (ctx) => {
    await electricianNotFinished(ctx, { token });
    return 'Taken back. Tell us again once it is finished.';
  });
}

export async function hasGoodsAction(token: string, has: string): Promise<ActionResult> {
  if (!validArgs(token) || (has !== 'yes' && has !== 'no')) return INVALID_REQUEST;
  return fromPage('ELECTRICIAN', token, async (ctx) => {
    await electricianHasGoods(ctx, { token, has: has === 'yes' });
    return has === 'yes' ? 'Thank you. We have noted that you have the goods.' : 'Taken back. We have noted that you do not have the goods.';
  });
}
