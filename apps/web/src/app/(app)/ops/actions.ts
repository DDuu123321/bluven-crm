'use server';

import {
  acceptHandoff,
  addInstallerToJob,
  addOpsNote,
  askForBalance,
  confirmFinalPayment,
  confirmInstallDate,
  createInstaller,
  markJobDone,
  retryNotice,
  returnHandoff,
  sendScheduleNotice,
  setHasRebate,
  setRebateApplied,
  setRebateReceived,
  updateInstaller,
  updateOpsJob,
} from '@bluven/core';
import { sendOrderEmail } from '@bluven/integrations';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { bool, dateOnly, list, money, str } from '@/lib/form';

// ---- taking an order on, or sending it back

/** Operations accepts the order and, with it, says that the deposit is in the account. */
export async function acceptHandoffAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await acceptHandoff(ctx, { orderId, depositReceived: bool(formData, 'depositReceived') });
    return { message: 'Accepted.' };
  });
}

export async function returnHandoffAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await returnHandoff(ctx, { orderId, reason: str(formData, 'reason'), missing: list(formData, 'missing') });
  });
}

// ---- arranging the job

export async function updateOpsJobAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updateOpsJob(ctx, {
      orderId,
      caStatus: str(formData, 'caStatus'),
      caReference: str(formData, 'caReference'),
      stcPlatform: str(formData, 'stcPlatform'),
      stcReference: str(formData, 'stcReference'),
      installerId: str(formData, 'installerId'),
      installDate: dateOnly(formData, 'installDate'),
      deliveryMode: str(formData, 'deliveryMode'),
      deliveryEta: dateOnly(formData, 'deliveryEta'),
      purchaseStatus: str(formData, 'purchaseStatus'),
    });
    return { message: 'Saved.' };
  });
}

/** The customer has agreed to the installation date, or it turns out they have not. */
export async function confirmInstallDateAction(orderId: string, confirmed: string): Promise<ActionResult> {
  if (!validArgs(orderId, confirmed)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await confirmInstallDate(ctx, { orderId, confirmed: confirmed === 'yes' });
  });
}

/** An electrician who is not on the list yet: added, and put on this job. */
export async function addInstallerToJobAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await addInstallerToJob(ctx, { orderId, name: str(formData, 'name'), contact: str(formData, 'contact'), licence: str(formData, 'licence') });
    return { message: 'Added, and put on this job.' };
  });
}

// ---- the list of electricians

export async function createInstallerAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await createInstaller(ctx, { name: str(formData, 'name'), contact: str(formData, 'contact'), licence: str(formData, 'licence') });
    return { message: 'Added.' };
  });
}

export async function updateInstallerAction(installerId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(installerId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updateInstaller(ctx, { installerId, name: str(formData, 'name'), contact: str(formData, 'contact'), licence: str(formData, 'licence'), isActive: bool(formData, 'isActive') });
    return { message: 'Saved.' };
  });
}

/** Operations writes to the customer from the order, from their own connected mailbox. */
export async function sendCustomerEmailAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const sent = await sendOrderEmail(ctx, {
      orderId,
      to: [str(formData, 'to')],
      cc: [str(formData, 'cc')],
      subject: str(formData, 'subject'),
      body: str(formData, 'body'),
      documentIds: list(formData, 'documentIds'),
      replyToEmailId: str(formData, 'replyTo') || null,
    });
    return { message: sent.id ? 'Sent.' : 'Sent. It will appear here within a few minutes.' };
  });
}

export async function addOpsNoteAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await addOpsNote(ctx, { orderId, body: str(formData, 'body') });
  });
}

/** Tells the customer the installation date and how the equipment arrives. */
export async function sendScheduleNoticeAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const outcome = await sendScheduleNotice(ctx, { orderId });
    return {
      message:
        outcome === 'queued'
          ? 'The e-mail is on its way to the customer.'
          : outcome === 'no_address'
            ? 'Not sent: the customer has no confirmed e-mail address. See the list of e-mails below.'
            : 'Not sent: see the list of e-mails below for what is missing.',
    };
  });
}

// ---- after the installation

export async function markJobDoneAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await markJobDone(ctx, { orderId });
  });
}

/** The rebate has been applied for, with what operations wants to note about it; or the details are corrected. */
export async function rebateAppliedAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setRebateApplied(ctx, { orderId, applied: true, amountCents: money(formData, 'amount'), method: str(formData, 'method') || null });
  });
}

export async function rebateNotAppliedAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setRebateApplied(ctx, { orderId, applied: false });
  });
}

export async function rebateReceivedAction(orderId: string, received: string): Promise<ActionResult> {
  if (!validArgs(orderId, received)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setRebateReceived(ctx, { orderId, received: received === 'yes' });
  });
}

/** Operations corrects what sales said about the rebate: the job comes with one, or without. */
export async function hasRebateAction(orderId: string, hasRebate: string): Promise<ActionResult> {
  if (!validArgs(orderId, hasRebate)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setHasRebate(ctx, { orderId, hasRebate: hasRebate === 'yes' });
  });
}

/** The certificate of compliance is on file: the salesperson is asked to collect the balance, or asked again. */
export async function askForBalanceAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await askForBalance(ctx, { orderId, note: str(formData, 'note') });
    return { message: 'The salesperson has been asked.' };
  });
}

/** The balance is in the account: the job is closed. Operations and finance can both say so. */
export async function finalPaymentAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await confirmFinalPayment(ctx, { orderId, amountCents: money(formData, 'amount'), receivedOn: dateOnly(formData, 'receivedOn'), note: str(formData, 'note') });
    return { message: 'The job is closed.' };
  });
}

// ---- the e-mails to the customer

export async function retryNoticeAction(noticeId: string): Promise<ActionResult> {
  if (!validArgs(noticeId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await retryNotice(ctx, { noticeId });
    return { message: 'On its way.' };
  });
}
