'use server';

import {
  acceptHandoff,
  addInstallerToJob,
  addJobLine,
  addOpsNote,
  addPurchaseLine,
  applyQuoteDifference,
  askForBalance,
  bookInstallation,
  cancelTransfer,
  confirmFinalPayment,
  correctDeposit,
  correctFinalPayment,
  confirmInstallDate,
  createEquipment,
  createInstaller,
  changeJobLine,
  createPurchaseOrder,
  createSupplier,
  createWarehouse,
  deletePurchaseOrder,
  formatDateOnly,
  letStockBeKept,
  linkJobLine,
  linkJobLineToNew,
  markDelivered,
  markJobDone,
  markJobNotDone,
  markListChecked,
  markListNotChecked,
  markNotDelivered,
  markPurchaseArrived,
  markPurchasePaid,
  markTransferArrived,
  passGoods,
  recordHeldGoodsOut,
  rebateShiftWords,
  recordStockCount,
  removeJobLine,
  removePurchaseLine,
  reopenFinalPayment,
  reportBalanceNotArrived,
  retryNotice,
  returnHandoff,
  sendScheduleNotice,
  setHasRebate,
  setJobEquipment,
  setRebateApplied,
  setRebatePeriodOk,
  setRebateReceived,
  setTransferDay,
  setEquipmentInUse,
  startTransfer,
  undoAcceptance,
  undoReturn,
  takeBackGoodsOut,
  takeJobLineFromStock,
  takePriceIntoCatalogue,
  takeBalanceBack,
  undoPurchaseArrival,
  undoTransferArrival,
  systemCtx,
  updateEquipment,
  updateInstaller,
  updateOpsJob,
  updatePurchaseLine,
  updatePurchaseOrder,
  updateSupplier,
  updateWarehouse,
  can,
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '@bluven/core';
import { ListsNotReadError, readApprovedLists, readQuoteNow, readUnreadProjects, sendOrderEmail, takeInDesignEquipment, takeInPricedComponents } from '@bluven/integrations';
import { refresh } from 'next/cache';
import { INVALID_REQUEST, runAction, validArgs, validWords } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { requireAssistant } from '@/lib/assistant';
import { bool, dateOnly, int, kilo, list, money, requiredDate, str } from '@/lib/form';
import { listsTakenWords } from '@/lib/lists';
import { withPylon } from '@/lib/pylon';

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

/** The refusal, or the return to sales, was a mistake: the submission stands as it did. */
export async function undoReturnAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await undoReturn(ctx, { orderId });
    return { message: 'Taken back. The order is with operations again.' };
  });
}

/** The acceptance was a mistake: the order waits for a decision again. */
export async function undoAcceptanceAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { welcome } = await undoAcceptance(ctx, { orderId });
    return {
      message:
        welcome === 'SENT'
          ? 'The acceptance is taken back. The customer has already received the welcome e-mail: let them know.'
          : welcome === 'HELD_BACK'
            ? 'The acceptance is taken back. The welcome e-mail had not gone out, and does not go.'
            : 'The acceptance is taken back.',
    };
  });
}

// ---- arranging the job

export async function updateOpsJobAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    // Each window sends its own fields: what a form does not have stays as it is on record.
    const text = (name: string) => (formData.has(name) ? str(formData, name) : undefined);
    const day = (name: string) => (formData.has(name) ? dateOnly(formData, name) : undefined);
    await updateOpsJob(ctx, {
      orderId,
      caStatus: text('caStatus'),
      caReference: text('caReference'),
      caParty: text('caParty'),
      caApprovedOn: day('caApprovedOn'),
      stcPlatform: text('stcPlatform'),
      stcReference: text('stcReference'),
      installerId: text('installerId'),
      installDate: day('installDate'),
      moved: { reason: str(formData, 'moveReason'), note: str(formData, 'moveNote') },
      deliveryMode: text('deliveryMode'),
      deliveryEta: day('deliveryEta'),
      commissionedOn: day('commissionedOn'),
    });
    return { message: 'Saved.' };
  });
}

/** Books an installation from the schedule: the day and the electrician, and nothing else of the job. */
export async function bookInstallationAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const installDate = dateOnly(formData, 'installDate');
    const { over, shift } = await bookInstallation(ctx, { orderId, installDate, installerId: str(formData, 'installerId'), moved: { reason: str(formData, 'moveReason'), note: str(formData, 'moveNote') } });
    // Said, not refused: a business with several installers on site can do more on a day than one of
    // them can sign for, and a day in a later rebate period can still be the right one.
    const said = [
      `Booked for ${formatDateOnly(installDate)}.`,
      over ? `${over.installer} now has ${over.installs} installations on that day: one installer can claim certificates for two a day.` : '',
      shift && !shift.accepted ? rebateShiftWords(shift) : '',
    ];
    return { message: said.filter(Boolean).join(' ') };
  });
}

/** The day of the installation brings in a smaller rebate than the price counts on, and the job goes ahead on it all the same. */
export async function setRebatePeriodOkAction(orderId: string, ok: string): Promise<ActionResult> {
  if (!validArgs(orderId, ok)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setRebatePeriodOk(ctx, { orderId, ok: ok === 'yes' });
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
      bodyHtml: str(formData, 'bodyHtml') || null,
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

/** The installation is done. What the customer is asked to pay comes from the form: empty asks without an amount, 0 says nothing is left. */
export async function markJobDoneAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await markJobDone(ctx, { orderId, balanceCents: money(formData, 'balance'), commissionedOn: dateOnly(formData, 'commissionedOn') });
    return { message: 'The installation is marked as done.' };
  });
}

/** The job is not done after all: it is being arranged again. */
export async function markJobNotDoneAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { thankYou, countAgain } = await markJobNotDone(ctx, { orderId });
    const said =
      thankYou === 'SENT'
        ? 'The job is open again. The customer has already received the thank-you e-mail that asks for the balance: let them know.'
        : thankYou === 'HELD_BACK'
          ? 'The job is open again. The thank-you e-mail had not gone out, and does not go.'
          : 'The job is open again.';
    return { message: countAgain ? [said, 'A warehouse was counted while its goods were booked as used: the timeline says what to count again.'].join(' ') : said };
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

/** The balance goes to the salesperson to collect before its day, or they are asked again. */
export async function askForBalanceAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await askForBalance(ctx, { orderId, note: str(formData, 'note') });
    return { message: 'The salesperson has been asked.' };
  });
}

/** A balance handed to the salesperson before its day, by mistake: the customer's days run on. */
export async function takeBalanceBackAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await takeBalanceBack(ctx, { orderId });
    return { message: 'Taken back.' };
  });
}

/** The payment the salesperson spoke of is not in the account: back to them. */
export async function balanceNotArrivedAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await reportBalanceNotArrived(ctx, { orderId, note: str(formData, 'note') });
    return { message: 'The salesperson has been asked.' };
  });
}

/** The balance is in the account: the job is closed. Operations and finance can both say so. */
export async function finalPaymentAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await confirmFinalPayment(ctx, { orderId, amountCents: money(formData, 'amount'), receivedOn: requiredDate(formData, 'receivedOn'), note: str(formData, 'note') });
    return { message: 'Final payment confirmed. The job is closed.' };
  });
}

/** A wrong amount, day or note on a final payment that was confirmed. The job stays closed. */
export async function correctFinalPaymentAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await correctFinalPayment(ctx, { orderId, amountCents: money(formData, 'amount'), receivedOn: requiredDate(formData, 'receivedOn'), note: str(formData, 'note') });
    return { message: 'The payment is corrected.' };
  });
}

/** A wrong amount, day or bank reference on a deposit that was confirmed. Operations and finance can both put it right. */
export async function correctDepositAction(depositId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(depositId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await correctDeposit(ctx, { depositId, amountCents: money(formData, 'amount'), receivedOn: requiredDate(formData, 'receivedOn'), bankReference: str(formData, 'bankReference'), note: str(formData, 'note') });
    return { message: 'The deposit is corrected.' };
  });
}

/** A final payment confirmed by mistake: the job is open again. */
export async function reopenFinalPaymentAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await reopenFinalPayment(ctx, { orderId, reason: str(formData, 'reason') });
    return { message: 'The payment is taken back. The job is open again.' };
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

// ---- what the customer bought: the job's list

/** Puts goods from the catalogue on the job's list. */
export async function setJobEquipmentAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setJobEquipment(ctx, { orderId, equipmentId: str(formData, 'equipmentId'), quantity: int(formData, 'quantity') ?? 0 });
  });
}

/** Puts work, a fee, or goods that are not in the catalogue yet on the job's list. */
export async function addJobLineAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await addJobLine(ctx, { orderId, kind: str(formData, 'kind'), text: str(formData, 'text'), quantity: int(formData, 'quantity') ?? 0 });
  });
}

/** Changes a line: how many, how many of them come another way, what it says, and for a line not in the catalogue what kind it is. */
export async function changeJobLineAction(orderId: string, lineId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, lineId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const kind = formData.has('kind') ? str(formData, 'kind') : undefined;
    // Work and fees come from nowhere: a line that becomes one leaves what was said about its supply behind.
    const goods = kind === undefined || kind === 'GOODS';
    await changeJobLine(ctx, {
      orderId,
      lineId,
      quantity: int(formData, 'quantity') ?? 0,
      ...(formData.has('text') ? { text: str(formData, 'text') } : {}),
      ...(kind !== undefined ? { kind } : {}),
      ...(formData.has('otherSupply') ? { otherSupply: goods ? (int(formData, 'otherSupply') ?? 0) : 0 } : {}),
    });
  });
}

/** What the name of a field for a place begins with, in the window that says where a line's units come from. The place follows, as `sourceKey` has it. */
const FROM_PLACE = 'from-';

/**
 * Says where the units of a line come from: the CRM keeps them by itself, or a person says how many
 * from which shelf, and how many of what is on its way.
 */
export async function setLineSourcesAction(orderId: string, lineId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, lineId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    if (!bool(formData, 'stockByHand')) return letStockBeKept(ctx, { orderId, lineId });
    const places = [...new Set(formData.keys())].filter((name) => name.startsWith(FROM_PLACE));
    await changeJobLine(ctx, { orderId, lineId, stockByHand: true, kept: places.map((name) => ({ source: name.slice(FROM_PLACE.length), quantity: int(formData, name) ?? 0 })) });
  });
}

/** Units that are free, on a shelf or on their way, are taken for a line a person decides on: one click, for as many as are missing. `source`: the place, as `sourceKey` has it. */
export async function takeFromStockAction(orderId: string, lineId: string, source: string, count: string): Promise<ActionResult> {
  if (!validArgs(orderId, lineId, count) || !validWords(source) || !/^[0-9]{1,4}$/.test(count)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await takeJobLineFromStock(ctx, { orderId, lineId, source, count: Number(count) });
  });
}

/** Units one job has go to another. */
export async function passGoodsAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await passGoods(ctx, { equipmentId: str(formData, 'equipmentId'), from: str(formData, 'from'), source: str(formData, 'source'), to: str(formData, 'to'), count: int(formData, 'count') ?? 0 });
    return { message: 'Passed on. Both jobs say so on their timelines.' };
  });
}

/** Matches a goods line to its entry in the catalogue, or to none. */
export async function linkJobLineAction(orderId: string, lineId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, lineId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const equipmentId = str(formData, 'equipmentId');
    if (!equipmentId) throw new ValidationError('Please correct the highlighted fields.', { equipmentId: 'Choose the entry in the catalogue.' });
    await linkJobLine(ctx, { orderId, lineId, equipmentId });
  });
}

/** An entry of the catalogue as its form gives it. A size is typed in W or kWh; one whose field the form does not show is empty. */
const entryFields = (formData: FormData) => ({
  category: str(formData, 'category'),
  name: str(formData, 'name'),
  ...(formData.has('brand') ? { brand: str(formData, 'brand') } : {}),
  ...(formData.has('model') ? { model: str(formData, 'model') } : {}),
  priceCents: money(formData, 'price'),
  weightGrams: kilo(formData, 'weight'),
  watts: str(formData, 'category') === 'INVERTER' ? kilo(formData, 'power') : int(formData, 'watts'),
  usableWh: kilo(formData, 'usable'),
  nominalWh: kilo(formData, 'nominal'),
  warrantyYears: int(formData, 'warrantyYears'),
  outputWarrantyYears: int(formData, 'outputWarrantyYears'),
});

/** Adds what the line is to the catalogue and matches the line to it. */
export async function linkJobLineToNewAction(orderId: string, lineId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, lineId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await linkJobLineToNew(ctx, { orderId, lineId, ...entryFields(formData) });
  });
}

export async function unlinkJobLineAction(orderId: string, lineId: string): Promise<ActionResult> {
  if (!validArgs(orderId, lineId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await linkJobLine(ctx, { orderId, lineId, equipmentId: null });
  });
}

export async function removeJobLineAction(orderId: string, lineId: string): Promise<ActionResult> {
  if (!validArgs(orderId, lineId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await removeJobLine(ctx, { orderId, lineId });
  });
}

/** Operations has been through the list and set it against the quote. */
export async function markListCheckedAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await markListChecked(ctx, { orderId });
  });
}

/** The list was marked as checked by mistake. */
export async function markListNotCheckedAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await markListNotChecked(ctx, { orderId });
    return { message: 'The list is to be checked again.' };
  });
}

/**
 * Has the assistant read the accepted quote again, in place of what it read before. On a job being
 * arranged, the reading is set against the list straight away.
 */
export async function readQuoteAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const reading = await readQuoteNow(ctx, requireAssistant(), orderId);
    // Files left out, such as pages past the most that are read for one quote: the assistant's notes name them.
    const unread = reading.filesNotRead;
    const left = unread === 0 ? '' : ` ${unread} file${unread === 1 ? '' : 's'} could not be read: the assistant’s notes name ${unread === 1 ? 'it' : 'them'}.`;
    if (reading.status === 'NOT_A_QUOTE') return { message: `The file on record as the quote does not look like one.${left}` };
    if (reading.status !== 'READ') return { message: 'The quote could not be read.' };
    const n = reading.items.length;
    return { message: `${n === 0 ? 'Read, but nothing on it could be listed.' : `Read: ${n} item${n === 1 ? '' : 's'}.`}${left}` };
  });
}

/** Takes one difference between the quote and the list over onto the list. */
export async function applyQuoteDifferenceAction(orderId: string, key: string): Promise<ActionResult> {
  // A difference's key is no id: it has a colon in it, and the quote's words for a thing to add. It
  // is only compared with the keys worked out for the order, so any string of a sane length will do.
  if (!validArgs(orderId) || !validWords(key)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await applyQuoteDifference(ctx, { orderId, key });
  });
}

/** Everything the job needs is with the customer. What was held for it at our warehouses leaves them. */
export async function markDeliveredAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const pickedUp = bool(formData, 'pickedUp');
    await markDelivered(ctx, { orderId, deliveredOn: requiredDate(formData, 'deliveredOn'), pickedUp });
    return { message: pickedUp ? 'The electrician has the goods.' : 'The equipment is with the customer.' };
  });
}

/** The equipment was said to be with the customer by mistake. */
export async function markNotDeliveredAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { countAgain } = await markNotDelivered(ctx, { orderId });
    return { message: countAgain ? 'Not delivered yet. The goods are back at the warehouse, held for the job. Count them there again: the warehouse was counted since they were said to have left.' : 'Not delivered yet. The goods are back at the warehouse, held for the job.' };
  });
}

// ---- goods brought over from one warehouse to another

/** Goods leave one warehouse for another, or for the customer. For a job when its id comes with the form. */
export async function startTransferAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await startTransfer(ctx, {
      equipmentId: str(formData, 'equipmentId'),
      fromWarehouseId: str(formData, 'from'),
      to: str(formData, 'to'),
      quantity: int(formData, 'quantity') ?? 0,
      orderId: str(formData, 'orderId') || null,
      expectedOn: dateOnly(formData, 'expectedOn'),
      note: str(formData, 'note'),
    });
    return { message: 'On their way.' };
  });
}

export async function markTransferArrivedAction(transferId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(transferId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await markTransferArrived(ctx, { transferId, arrivedOn: requiredDate(formData, 'arrivedOn') });
  });
}

export async function undoTransferArrivalAction(transferId: string): Promise<ActionResult> {
  if (!validArgs(transferId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await undoTransferArrival(ctx, { transferId });
  });
}

export async function setTransferDayAction(transferId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(transferId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setTransferDay(ctx, { transferId, expectedOn: dateOnly(formData, 'expectedOn') });
  });
}

/** The goods were not sent after all: they are on the shelf they came from again. */
export async function cancelTransferAction(transferId: string): Promise<ActionResult> {
  if (!validArgs(transferId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await cancelTransfer(ctx, { transferId });
  });
}

// ---- goods held for a job that leave a warehouse, part of them or by accident

/** Goods held for the job at a warehouse went to the customer's, or were found damaged or lost. */
export async function heldGoodsOutAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await recordHeldGoodsOut(ctx, {
      orderId,
      equipmentId: str(formData, 'equipmentId'),
      warehouseId: str(formData, 'warehouseId'),
      quantity: int(formData, 'quantity') ?? 0,
      reason: str(formData, 'reason'),
      note: str(formData, 'note'),
    });
  });
}

/** Goods said to have left a warehouse for the job, to the customer or as a loss, are on the shelf after all. */
export async function takeBackGoodsOutAction(orderId: string, movementId: string): Promise<ActionResult> {
  if (!validArgs(orderId, movementId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { warehouse, countAgain } = await takeBackGoodsOut(ctx, { orderId, movementId });
    const held = `They are held for the job at ${warehouse} again.`;
    return { message: countAgain ? [held, 'Count them there again: the warehouse was counted since they were said to have left.'].join(' ') : held };
  });
}

// ---- warehouses and the stock on their shelves

export async function createWarehouseAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const warehouse = await createWarehouse(ctx, { name: str(formData, 'name'), states: list(formData, 'states'), address: str(formData, 'address') });
    return { message: `${warehouse.name} is on the list.` };
  });
}

export async function updateWarehouseAction(warehouseId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(warehouseId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updateWarehouse(ctx, { warehouseId, name: str(formData, 'name'), states: list(formData, 'states'), address: str(formData, 'address'), isActive: bool(formData, 'isActive') });
  });
}

/** What was counted on a warehouse's shelves: a field "count-<equipment>" for each item counted. Items left empty were not counted. */
export async function recordStockCountAction(warehouseId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(warehouseId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const counts: { equipmentId: string; counted: number }[] = [];
    for (const key of new Set(formData.keys())) {
      if (!key.startsWith('count-')) continue;
      const counted = int(formData, key);
      if (counted !== null) counts.push({ equipmentId: key.slice('count-'.length), counted });
    }
    const result = await recordStockCount(ctx, { warehouseId, counts, note: str(formData, 'note'), takeBackKept: bool(formData, 'takeBackKept') });
    const items = `${result.counted} item${result.counted === 1 ? '' : 's'} counted`;
    const said = result.changed === 0 ? `${items}, all as on record.` : `${items}. ${result.changed} differed from the record, which now reads as counted.`;
    // Stock the CRM had kept for jobs that is not on the shelf: the jobs have been told, and the person who counted is too.
    return { message: result.givenBack > 0 ? `${said} Kept for jobs but not on the shelf: ${result.givenBack}. Those jobs are told, and what they miss is to order again.` : said };
  });
}

// ---- the lists for ordering: suppliers and the catalogue of equipment

export async function createSupplierAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const supplier = await createSupplier(ctx, { name: str(formData, 'name'), termsDays: int(formData, 'termsDays') ?? -1, contact: str(formData, 'contact') });
    return { message: `${supplier.name} is on the list.` };
  });
}

export async function updateSupplierAction(supplierId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(supplierId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updateSupplier(ctx, { supplierId, name: str(formData, 'name'), termsDays: int(formData, 'termsDays') ?? -1, contact: str(formData, 'contact'), isActive: bool(formData, 'isActive') });
  });
}

export async function createEquipmentAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const equipment = await createEquipment(ctx, entryFields(formData));
    return { message: `${equipment.name} is in the catalogue.` };
  });
}

/**
 * Takes into the catalogue now what the designs in Pylon list, and what the company has priced there.
 * The background process does the first every minute and the second once a day.
 */
export async function takeInEquipmentAction(): Promise<ActionResult> {
  return runAction(async (ctx) => {
    if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations can change the catalogue.');
    const { designs, priced } = await withPylon(async (api) => {
      if (api) await readUnreadProjects(systemCtx(ctx.db, 'Pylon'), api, 10);
      return { designs: await takeInDesignEquipment(ctx, api, 100), priced: api ? await takeInPricedComponents(ctx, api) : null };
    });
    const n = designs.added.length + (priced?.added ?? 0);
    const n2 = designs.recognised.length + (priced?.recognised ?? 0);
    const said: string[] = [];
    if (n > 0 && n2 > 0) said.push(`From Pylon: ${n} added, ${n2} recognised as entries you have.`);
    else if (n > 0) said.push(`From Pylon: ${n} added.`);
    else if (n2 > 0) said.push(`From Pylon: ${n2} recognised as entries you have.`);
    else said.push('Everything in the designs is in the catalogue already.');
    if (priced?.prices) said.push(`Purchase prices filled in: ${priced.prices}.`);
    if (priced?.error) said.push(`The price list in Pylon could not be read: ${priced.error}`);
    return { message: said.join(' ') };
  });
}

/** Reads the official lists of approved products now. The background process does it every day. */
export async function readListsAction(): Promise<ActionResult> {
  return runAction(async (ctx) => {
    if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations can change the catalogue.');
    try {
      return { message: listsTakenWords(await readApprovedLists(ctx)) };
    } catch (e) {
      if (!(e instanceof ListsNotReadError)) throw e;
      throw new ValidationError(`The official lists could not be read just now: ${e.message}. Try again later, or save the files and take them in by hand.`);
    }
  });
}

/** Counts a model among those the company works with, or no longer. */
export async function setEquipmentInUseAction(equipmentId: string, inUse: 'yes' | 'no'): Promise<ActionResult> {
  if (!validArgs(equipmentId) || (inUse !== 'yes' && inUse !== 'no')) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setEquipmentInUse(ctx, { equipmentId, inUse: inUse === 'yes' });
  });
}

export async function updateEquipmentAction(equipmentId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(equipmentId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updateEquipment(ctx, { equipmentId, ...entryFields(formData), isActive: bool(formData, 'isActive') });
  });
}

// ---- purchase orders

const purchaseOrderFields = (formData: FormData) => ({
  supplierId: str(formData, 'supplierId'),
  poNumber: str(formData, 'poNumber'),
  quoteNumber: str(formData, 'quoteNumber'),
  orderedOn: dateOnly(formData, 'orderedOn'),
  payBy: dateOnly(formData, 'payBy'),
  expectedOn: dateOnly(formData, 'expectedOn'),
  shipTo: str(formData, 'shipTo'),
  note: str(formData, 'note'),
});

/** Enters an order placed with a supplier, for the lines of jobs that were ticked. */
export async function createPurchaseOrderAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const needIds = list(formData, 'needIds');
    // How many each ticked line had to order when the page was drawn: the order was placed for those.
    const expected = Object.fromEntries(needIds.flatMap((id) => (/^[0-9]{1,5}$/.test(str(formData, `missing-${id}`)) ? [[id, Number(str(formData, `missing-${id}`))]] : [])));
    const prices = Object.fromEntries(needIds.map((id) => [id, money(formData, `price-${id}`)]));
    try {
      const created = await createPurchaseOrder(ctx, { ...purchaseOrderFields(formData), needIds, expected, prices });
      return { redirectTo: `/ops/purchasing/${created.id}` };
    } catch (e) {
      // What is to order changed under the page. It is drawn again, so that the lines beside the ticks, and their numbers, are today's.
      if (e instanceof ConflictError) refresh();
      throw e;
    }
  });
}

export async function updatePurchaseOrderAction(purchaseOrderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(purchaseOrderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updatePurchaseOrder(ctx, { ...purchaseOrderFields(formData), purchaseOrderId, freightCents: money(formData, 'freight') });
  });
}

export async function addPurchaseLineAction(purchaseOrderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(purchaseOrderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await addPurchaseLine(ctx, { purchaseOrderId, equipmentId: str(formData, 'equipmentId'), quantity: int(formData, 'quantity') ?? 0, orderId: str(formData, 'orderId') || null, unitPriceCents: money(formData, 'price') });
  });
}

/** How many a line of a purchase order is for, corrected while they have not arrived, and what one costs. */
export async function updatePurchaseLineAction(lineId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(lineId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updatePurchaseLine(ctx, { lineId, quantity: int(formData, 'quantity') ?? 0, unitPriceCents: money(formData, 'price'), othersToo: bool(formData, 'othersToo') });
    return { message: 'The line is changed.' };
  });
}

/** What a purchase order says one costs becomes the price in the catalogue. */
export async function takePriceIntoCatalogueAction(lineId: string): Promise<ActionResult> {
  if (!validArgs(lineId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await takePriceIntoCatalogue(ctx, { lineId });
    return { message: 'The catalogue has this price now.' };
  });
}

export async function removePurchaseLineAction(lineId: string): Promise<ActionResult> {
  if (!validArgs(lineId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await removePurchaseLine(ctx, { lineId });
  });
}

/**
 * Goods of a purchase order have arrived: the lines that were ticked, each group where it came in.
 * A field "place-<group>" for each job on the order, and "place-stock" for the lines for stock:
 * "SITE" or a warehouse.
 */
export async function markPurchaseArrivedAction(purchaseOrderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(purchaseOrderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const places: Record<string, string> = {};
    for (const key of new Set(formData.keys())) if (key.startsWith('place-')) places[key.slice('place-'.length)] = str(formData, key);
    await markPurchaseArrived(ctx, { purchaseOrderId, lineIds: list(formData, 'lineIds'), arrivedOn: dateOnly(formData, 'arrivedOn'), freightCents: money(formData, 'freight'), places });
    return { message: 'Marked as arrived.' };
  });
}

export async function undoPurchaseArrivalAction(lineId: string): Promise<ActionResult> {
  if (!validArgs(lineId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await undoPurchaseArrival(ctx, { lineId });
  });
}

/** The supplier has been paid. */
export async function markPurchasePaidAction(purchaseOrderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(purchaseOrderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const paidOn = dateOnly(formData, 'paidOn');
    if (!paidOn) throw new ValidationError('Please correct the highlighted fields.', { paidOn: 'Enter the day the payment went out.' });
    await markPurchasePaid(ctx, { purchaseOrderId, paidOn });
  });
}

export async function markPurchaseUnpaidAction(purchaseOrderId: string): Promise<ActionResult> {
  if (!validArgs(purchaseOrderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await markPurchasePaid(ctx, { purchaseOrderId, paidOn: null });
  });
}

export async function deletePurchaseOrderAction(purchaseOrderId: string): Promise<ActionResult> {
  if (!validArgs(purchaseOrderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await deletePurchaseOrder(ctx, { purchaseOrderId });
    return { redirectTo: '/ops/purchasing' };
  });
}
