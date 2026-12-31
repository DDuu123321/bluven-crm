'use server';

import { ValidationError, addJobCost, makeInvoice, removeJobCost, sendInvoice, setRefundStatus, updateJobCost, voidInvoice } from '@bluven/core';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { dateOnly, money, str } from '@/lib/form';

// Finance decides nothing about deposits: operations confirms one when it accepts the order,
// and finance is told. Saying that a final payment has arrived is shared with operations and
// lives with the operations actions.

export async function markRefundedAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setRefundStatus(ctx, { orderId, refundStatus: 'REFUNDED' });
    return { message: 'Marked as refunded. It is listed below, where it can be set back.' };
  });
}

/** The refund was marked as paid by mistake: it is to be paid again. */
export async function markNotRefundedAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setRefundStatus(ctx, { orderId, refundStatus: 'PENDING' });
    return { message: 'Set back: the refund is to be paid.' };
  });
}

// ---- the invoice

/** Makes the invoice of an order, in place of the one it has when a reason is given. */
export async function makeInvoiceAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { number } = await makeInvoice(ctx, {
      orderId,
      issuedOn: dateOnly(formData, 'issuedOn'),
      billToName: str(formData, 'billToName'),
      billToAddress: str(formData, 'billToAddress'),
      description: str(formData, 'description'),
      payableCents: money(formData, 'payable'),
      rebateCents: money(formData, 'rebate'),
      replaceReason: str(formData, 'reason'),
    });
    return { message: `Invoice ${number} is made.` };
  });
}

export async function voidInvoiceAction(invoiceId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(invoiceId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await voidInvoice(ctx, { invoiceId, reason: str(formData, 'reason') });
    return { message: 'Voided.' };
  });
}

export async function sendInvoiceAction(invoiceId: string): Promise<ActionResult> {
  if (!validArgs(invoiceId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const outcome = await sendInvoice(ctx, { invoiceId });
    if (outcome !== 'queued') throw new ValidationError('It could not be sent. The reason is on the invoice.');
    return { message: 'On its way.' };
  });
}

// ---- what a job costs

const costFields = (formData: FormData) => ({ kind: str(formData, 'kind'), amountCents: money(formData, 'amount'), note: str(formData, 'note') });

export async function addJobCostAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await addJobCost(ctx, { orderId, ...costFields(formData) });
  });
}

export async function updateJobCostAction(costId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(costId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updateJobCost(ctx, { costId, ...costFields(formData) });
  });
}

export async function removeJobCostAction(costId: string): Promise<ActionResult> {
  if (!validArgs(costId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await removeJobCost(ctx, { costId });
  });
}
