'use server';

import { refresh } from 'next/cache';
import { ORDER_NO_PREFIXES, ValidationError, addJobCost, makeInXero, makeInvoice, removeJobCost, renumberOldOrders, sendInvoice, setNextOrderNos, setOrderNo, setRefundStatus, takeOutOfXero, tryXeroAgain, updateJobCost, voidInvoice } from '@bluven/core';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { bool, dateOnly, money, str } from '@/lib/form';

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

/** A cancelled order was marked as needing no refund, and one is due after all: it joins the refunds to pay. */
export async function refundDueAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setRefundStatus(ctx, { orderId, refundStatus: 'PENDING' });
    return { message: 'It is listed under “Refunds to pay” now.' };
  });
}

/** A refund was listed as to be paid, and none is due: it leaves the list without being marked as paid. */
export async function noRefundDueAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setRefundStatus(ctx, { orderId, refundStatus: 'NOT_REQUIRED' });
    return { message: 'Taken off the list: no refund is due.' };
  });
}

// ---- the numbers of the orders

/** Gives an order another number, or one it had before again. */
export async function orderNumberAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { orderNo } = await setOrderNo(ctx, { orderId, orderNo: str(formData, 'orderNo') });
    return { message: `The order has the number ${orderNo}.` };
  });
}

/** Says with which number each state goes on. */
export async function nextOrderNumbersAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setNextOrderNos(ctx, Object.fromEntries(ORDER_NO_PREFIXES.filter((prefix) => formData.has(`next.${prefix}`)).map((prefix) => [prefix, str(formData, `next.${prefix}`)])));
    return { message: 'Saved. New orders go on with these numbers.' };
  });
}

/** Gives every order that still has a number of the old kind the next one of its state. */
export async function renumberOldOrdersAction(): Promise<ActionResult> {
  return runAction(async (ctx) => {
    const n = await renumberOldOrders(ctx);
    return { message: n === 1 ? '1 order has a new number.' : `${n} orders have a new number.` };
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
      // Left out where the form did not ask, because nothing was connected when it was opened.
      inXero: formData.has('xeroAsked') ? bool(formData, 'inXero') : undefined,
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
    if (outcome !== 'queued') {
      // The attempt is on record by now, with its reason. The page shows it, though the step did not do what was asked.
      refresh();
      throw new ValidationError(
        outcome === 'no_address'
          ? 'It could not be sent: the customer has no confirmed e-mail address on record. Add one on the order, then send it again.'
          : 'It could not be sent: the text of the invoice e-mail needs something that is not on record. The reason is on the invoice.',
      );
    }
    return { message: 'On its way.' };
  });
}

// ---- its place in Xero

export async function makeInXeroAction(invoiceId: string): Promise<ActionResult> {
  if (!validArgs(invoiceId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await makeInXero(ctx, { invoiceId });
    return { message: 'It goes to Xero within a minute or two.' };
  });
}

export async function takeOutOfXeroAction(invoiceId: string): Promise<ActionResult> {
  if (!validArgs(invoiceId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await takeOutOfXero(ctx, { invoiceId });
    return { message: 'It is taken out of Xero within a minute or two.' };
  });
}

/** Finance has put right what was in the way, or does not want to wait for the next try. */
export async function tryXeroAgainAction(invoiceId: string): Promise<ActionResult> {
  if (!validArgs(invoiceId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await tryXeroAgain(ctx, { invoiceId });
    return { message: 'Xero is asked again within a minute or two.' };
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
