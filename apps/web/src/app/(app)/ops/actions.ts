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
  keepStockForWaitingJobs,
  linkJobLine,
  linkJobLineToNew,
  markJobDone,
  markJobNotDone,
  markListChecked,
  markListNotChecked,
  markPurchaseArrived,
  markPurchasePaid,
  recordHeldGoodsOut,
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
  setRebateReceived,
  undoAcceptance,
  undoReturn,
  takeBackGoodsOut,
  takeBalanceBack,
  takeJobLineFromStock,
  undoPurchaseArrival,
  updateEquipment,
  updateInstaller,
  updateOpsJob,
  updatePurchaseLine,
  updatePurchaseOrder,
  updateSupplier,
  updateWarehouse,
  ConflictError,
  ValidationError,
} from '@bluven/core';
import { readQuoteNow, sendOrderEmail } from '@bluven/integrations';
import { refresh } from 'next/cache';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { requireAssistant } from '@/lib/assistant';
import { bool, dateOnly, int, kilo, list, money, requiredDate, str } from '@/lib/form';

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
      stcPlatform: text('stcPlatform'),
      stcReference: text('stcReference'),
      installerId: text('installerId'),
      installDate: day('installDate'),
      deliveryMode: text('deliveryMode'),
      deliveryEta: day('deliveryEta'),
    });
    return { message: 'Saved.' };
  });
}

/** Books an installation from the schedule: the day and the electrician, and nothing else of the job. */
export async function bookInstallationAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const installDate = dateOnly(formData, 'installDate');
    const { over } = await bookInstallation(ctx, { orderId, installDate, installerId: str(formData, 'installerId') });
    const day = formatDateOnly(installDate);
    // Said, not refused: a business with several installers on site can do more on a day than one of them can sign for.
    return { message: over ? `Booked for ${day}. ${over.installer} now has ${over.installs} installations on that day: one installer can claim certificates for two a day.` : `Booked for ${day}.` };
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
    await markJobDone(ctx, { orderId, balanceCents: money(formData, 'balance') });
    return { message: 'The job is marked as done.' };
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

/**
 * Where the units of a goods line come from, as the form gives it. Work and fees come from
 * nowhere. What comes from stock is the CRM's to keep, unless the box that a person decides it is
 * ticked: then the two fields under it say how many and where.
 */
const lineSupply = (formData: FormData) => {
  const stockByHand = bool(formData, 'stockByHand');
  const fromStock = int(formData, 'fromStock') ?? 0;
  return { stockByHand, fromStock, stockWarehouseId: fromStock > 0 ? str(formData, 'stockWarehouseId') || null : null, otherSupply: int(formData, 'otherSupply') ?? 0 };
};

/** Puts goods from the catalogue on the job's list. */
export async function setJobEquipmentAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setJobEquipment(ctx, { orderId, equipmentId: str(formData, 'equipmentId'), quantity: int(formData, 'quantity') ?? 0, ...lineSupply(formData) });
  });
}

/** Puts work, a fee, or goods that are not in the catalogue yet on the job's list. */
export async function addJobLineAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await addJobLine(ctx, { orderId, kind: str(formData, 'kind'), text: str(formData, 'text'), quantity: int(formData, 'quantity') ?? 0 });
  });
}

/** Changes a line: how many, where goods come from, what it says, and for a line not in the catalogue what kind it is. */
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
      ...(formData.has('fromStock') ? lineSupply(formData) : {}),
      ...(formData.has('otherSupply') ? { otherSupply: goods ? (int(formData, 'otherSupply') ?? 0) : 0 } : {}),
    });
  });
}

/** Takes so many of a line from stock at a warehouse: the button on the line itself. */
export async function takeFromStockAction(orderId: string, lineId: string, warehouseId: string, count: string): Promise<ActionResult> {
  if (!validArgs(orderId, lineId, warehouseId, count) || !/^[0-9]{1,4}$/.test(count)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await takeJobLineFromStock(ctx, { orderId, lineId, warehouseId, count: Number(count) });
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
  priceCents: money(formData, 'price'),
  weightGrams: kilo(formData, 'weight'),
  watts: int(formData, 'watts'),
  usableWh: kilo(formData, 'usable'),
  nominalWh: kilo(formData, 'nominal'),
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
  if (!validArgs(orderId) || typeof key !== 'string' || key.length === 0 || key.length > 1000) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await applyQuoteDifference(ctx, { orderId, key });
  });
}

/** Goods held for the job at a warehouse went to the site, or were found damaged or lost. */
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

/** Goods said to have left a warehouse for the job, to the site or as a loss, are on the shelf after all. */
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
    const warehouse = await createWarehouse(ctx, { name: str(formData, 'name'), state: str(formData, 'state') });
    return { message: `${warehouse.name} is on the list.` };
  });
}

export async function updateWarehouseAction(warehouseId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(warehouseId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updateWarehouse(ctx, { warehouseId, name: str(formData, 'name'), state: str(formData, 'state'), isActive: bool(formData, 'isActive') });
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
  note: str(formData, 'note'),
});

/** Enters an order placed with a supplier, for the lines of jobs that were ticked. */
export async function createPurchaseOrderAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const needIds = list(formData, 'needIds');
    // How many each ticked line had to order when the page was drawn: the order was placed for those.
    const expected = Object.fromEntries(needIds.flatMap((id) => (/^[0-9]{1,5}$/.test(str(formData, `missing-${id}`)) ? [[id, Number(str(formData, `missing-${id}`))]] : [])));
    try {
      const created = await createPurchaseOrder(ctx, { ...purchaseOrderFields(formData), needIds, expected });
      return { redirectTo: `/ops/purchasing/${created.id}` };
    } catch (e) {
      // What is to order changed under the page. It is drawn again, so that the lines beside the ticks, and their numbers, are today's.
      if (e instanceof ConflictError) refresh();
      throw e;
    }
  });
}

/** Keeps what is free in stock for every job that waits for it. */
export async function keepFreeStockAction(): Promise<ActionResult> {
  return runAction(async (ctx) => {
    const kept = await keepStockForWaitingJobs(ctx);
    if (kept.units === 0) return { message: 'Nothing free in stock is waited for by a job.' };
    return { message: `Kept ${kept.units} from stock for ${kept.jobs} job${kept.jobs === 1 ? '' : 's'}.` };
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
    await addPurchaseLine(ctx, { purchaseOrderId, equipmentId: str(formData, 'equipmentId'), quantity: int(formData, 'quantity') ?? 0, orderId: str(formData, 'orderId') || null });
  });
}

/** How many a line of a purchase order is for, corrected while they have not arrived. */
export async function updatePurchaseLineAction(lineId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(lineId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updatePurchaseLine(ctx, { lineId, quantity: int(formData, 'quantity') ?? 0 });
    return { message: 'The line is changed.' };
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
