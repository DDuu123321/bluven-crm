'use server';

import { addCustomerContact, allowSender, closeRequest, createRequest, dismissSender, logOnRequest, matchRequest, passRequest, setRequestOrder, setRequestState } from '@bluven/core';
import { sendRequestEmail } from '@bluven/integrations';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { bool, chosenTime, list, str } from '@/lib/form';

/** Takes down that a customer got in touch, and opens the request. */
export async function createRequestAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { id } = await createRequest(ctx, {
      customerId: str(formData, 'customerId') || null,
      orderId: str(formData, 'orderId') || null,
      channel: str(formData, 'channel'),
      subject: str(formData, 'subject'),
      body: str(formData, 'body'),
      contactName: str(formData, 'contactName'),
      contactPhone: str(formData, 'contactPhone'),
      contactEmail: str(formData, 'contactEmail'),
    });
    return { redirectTo: `/support/${id}` };
  });
}

export async function logOnRequestAction(requestId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(requestId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await logOnRequest(ctx, {
      requestId,
      type: str(formData, 'type'),
      body: str(formData, 'body'),
      occurredAt: chosenTime(formData, 'occurredAt'),
      outcome: str(formData, 'outcome'),
      direction: str(formData, 'direction'),
    });
  });
}

/** Hands the request to operations, to a salesperson or back to after-sales. "SALES:<id>" names the salesperson. */
export async function passRequestAction(requestId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(requestId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const [line = '', assigneeId] = str(formData, 'to').split(':');
    await passRequest(ctx, { requestId, line, assigneeId: assigneeId || null, note: str(formData, 'note') });
    return { message: 'Passed on.' };
  });
}

/** Whose move it is. "OPEN" also opens a closed request again. */
export async function setRequestStateAction(requestId: string, state: string): Promise<ActionResult> {
  if (!validArgs(requestId, state) || (state !== 'OPEN' && state !== 'WAITING')) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setRequestState(ctx, { requestId, state });
  });
}

export async function closeRequestAction(requestId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(requestId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await closeRequest(ctx, { requestId, resolution: str(formData, 'resolution') });
  });
}

/** Says which customer a request is from: the one whose button was pressed. */
export async function matchRequestAction(requestId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(requestId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { addressProblem } = await matchRequest(ctx, { requestId, customerId: str(formData, 'customerId'), keepAddress: bool(formData, 'keepAddress') });
    // Without the search the customer was found by.
    return { redirectTo: `/support/${requestId}${addressProblem ? '?notice=address' : ''}` };
  });
}

/** Says which of the customer's orders a request is about. "none": no order in particular. */
export async function setRequestOrderAction(requestId: string, orderId: string): Promise<ActionResult> {
  if (!validArgs(requestId, orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setRequestOrder(ctx, { requestId, orderId: orderId === 'none' ? null : orderId });
  });
}

/** Whoever wrote is no customer: the request goes, and their mail is left out from now on. */
export async function dismissSenderAction(requestId: string): Promise<ActionResult> {
  if (!validArgs(requestId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await dismissSender(ctx, { requestId });
    return { redirectTo: '/support' };
  });
}

export async function allowSenderAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await allowSender(ctx, { address: str(formData, 'address') });
  });
}

/** Writes to whoever the request is from, from the after-sales mailbox. */
export async function sendRequestEmailAction(requestId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(requestId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const sent = await sendRequestEmail(ctx, {
      requestId,
      to: [str(formData, 'to')],
      cc: [str(formData, 'cc')],
      subject: str(formData, 'subject'),
      body: str(formData, 'body'),
      bodyHtml: str(formData, 'bodyHtml') || null,
      documentIds: list(formData, 'documentIds'),
      replyToEmailId: str(formData, 'replyTo') || null,
    });
    return { message: sent.id ? 'Sent.' : 'Sent. It will appear here within a few minutes.' };
  });
}

/** Adds a telephone number or an e-mail address the customer gave. */
export async function addCustomerContactAction(customerId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(customerId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await addCustomerContact(ctx, { customerId, phone: str(formData, 'phone'), email: str(formData, 'email') });
    return { message: 'Added.' };
  });
}
