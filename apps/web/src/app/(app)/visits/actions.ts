'use server';

// What operations and after-sales do about going to a customer, and about the two pages that are
// opened without signing in. Used from the job, the request and the schedule.
import {
  arrangeVisit,
  cancelVisit,
  changeVisit,
  endCustomerPage,
  endVisitSheet,
  finishVisit,
  formatDateOnly,
  keepVisitDay,
  makeCustomerPage,
  makeVisitSheet,
  notFinishedAfterAll,
  reopenVisit,
  setFileShown,
  setVisitAgreed,
  setVisitTask,
} from '@bluven/core';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { dateOnly, str } from '@/lib/form';

/** A visit besides the installation: to come back for something, or after the sale for a request. */
export async function arrangeVisitAction(orderId: string, requestId: string | null, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData) || (requestId !== null && !validArgs(requestId))) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const day = dateOnly(formData, 'day');
    await arrangeVisit(ctx, { orderId, requestId, day, installerId: str(formData, 'installerId'), task: str(formData, 'task'), deviceId: str(formData, 'deviceId') || null });
    return { message: day ? `The visit is booked for ${formatDateOnly(day)}.` : 'The visit is noted. It still needs a day.' };
  });
}

export async function changeVisitAction(visitId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(visitId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await changeVisit(ctx, {
      visitId,
      day: dateOnly(formData, 'day'),
      installerId: str(formData, 'installerId'),
      task: str(formData, 'task'),
      deviceId: formData.has('deviceId') ? str(formData, 'deviceId') || null : undefined,
      reason: str(formData, 'moveReason'),
      note: str(formData, 'moveNote'),
    });
    return { message: 'Saved.' };
  });
}

/** The customer has agreed to the day of a visit, or has not after all. */
export async function visitAgreedAction(visitId: string, agreed: string): Promise<ActionResult> {
  if (!validArgs(visitId, agreed)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setVisitAgreed(ctx, { visitId, agreed: agreed === 'yes' });
  });
}

/** What came of a visit, and what there is to come back for. */
export async function finishVisitAction(visitId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(visitId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { nextId } = await finishVisit(ctx, { visitId, doneOn: dateOnly(formData, 'doneOn'), outcome: str(formData, 'outcome'), comeBack: str(formData, 'comeBack') });
    return { message: nextId ? 'Saved. Another visit is on the list for what is left.' : 'Saved.' };
  });
}

export async function cancelVisitAction(visitId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(visitId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await cancelVisit(ctx, { visitId, why: str(formData, 'why') });
    return { message: 'The visit is called off.' };
  });
}

/** The result of a visit, or that it was called off, was a mistake. */
export async function reopenVisitAction(visitId: string): Promise<ActionResult> {
  if (!validArgs(visitId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await reopenVisit(ctx, { visitId });
    return { message: 'The visit is open again.' };
  });
}

/** Somebody asked for another day, and it stays at this one. */
export async function keepVisitDayAction(visitId: string): Promise<ActionResult> {
  if (!validArgs(visitId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await keepVisitDay(ctx, { visitId });
    return { message: 'The day stays as it is.' };
  });
}

/** The electrician said that the work is finished, and it is not. */
export async function notFinishedAction(visitId: string): Promise<ActionResult> {
  if (!validArgs(visitId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await notFinishedAfterAll(ctx, { visitId });
    return { message: 'Noted: it is not finished yet.' };
  });
}

/** What the electrician is to know for a visit. They read it on their sheet. */
export async function visitTaskAction(visitId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(visitId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setVisitTask(ctx, { visitId, task: str(formData, 'task') });
    return { message: 'Saved. It is on the electrician’s page.' };
  });
}

// ---- the two pages without signing in

export async function makeVisitSheetAction(visitId: string): Promise<ActionResult> {
  if (!validArgs(visitId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await makeVisitSheet(ctx, { visitId });
    return { message: 'The page is ready. Copy its address and send it to the electrician.' };
  });
}

export async function endVisitSheetAction(visitId: string): Promise<ActionResult> {
  if (!validArgs(visitId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await endVisitSheet(ctx, { visitId });
    return { message: 'The electrician’s page no longer opens.' };
  });
}

export async function makeCustomerPageAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await makeCustomerPage(ctx, { orderId });
    return { message: 'The page is ready. Copy its address and send it to the customer.' };
  });
}

export async function endCustomerPageAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await endCustomerPage(ctx, { orderId });
    return { message: 'The customer’s page no longer opens.' };
  });
}

/** Shows a file on one of the two pages, or takes it off. */
export async function showFileAction(documentId: string, to: string, shown: string): Promise<ActionResult> {
  if (!validArgs(documentId, to, shown) || (to !== 'CUSTOMER' && to !== 'ELECTRICIAN')) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setFileShown(ctx, { documentId, to, shown: shown === 'yes' });
  });
}
