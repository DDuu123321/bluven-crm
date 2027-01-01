'use server';

import {
  ConflictError,
  PROPERTY_FIELD_NAMES,
  acceptQuote,
  assignOrders,
  cancelOrder,
  changeDocumentType,
  confirmCustomerEmail,
  deleteDocument,
  deleteExpiringDocuments,
  deleteQuote,
  dismissDuplicateFlag,
  holdOrder,
  keepDocumentsAnotherYear,
  logActivity,
  markLost,
  markQuoteNotAccepted,
  markQuoteNotSent,
  moveFollowUp,
  moveOrderToNewProperty,
  openJob,
  pushOrder,
  recordChangedProposalSent,
  recordFollowUp,
  restoreCancelled,
  restoreLost,
  resumeOrder,
  returnOrdersToPool,
  sayBalancePaid,
  reuseDocuments,
  setIntent,
  setLeadOrigin,
  undoFollowUp,
  unlinkPylonProject,
  unsayBalancePaid,
  updateCustomer,
  updateHandoffNotes,
  updateProperty,
  updateQuote,
  voidContract,
  withdrawDeposit,
  withdrawPush,
} from '@bluven/core';
import {
  addSenderToCustomer,
  applySummaryHint,
  archiveContractFromAttachment,
  assignEmailToOrder,
  compareBillsAgain,
  confirmAddress,
  dismissSummaryHint,
  draftReply,
  fileEmailAttachment,
  linkPylonProject,
  previewPylonProject,
  readBill,
  refreshFromPylon,
  sendOrderEmail,
  summariseOrder,
  takeBillValue,
  writeHandoffBrief,
} from '@bluven/integrations';
import { INVALID_REQUEST, runAction, validArgs, validWords } from '@/lib/action';
import { requireAssistant } from '@/lib/assistant';
import type { ActionResult } from '@/lib/action-types';
import { chosenTime, dateOnly, kilo, list, money, str } from '@/lib/form';
import { describePylonSync, withPylon } from '@/lib/pylon';

// ---- the job

/** The salesperson takes the job up and says where the customer came from. */
export async function openJobAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await openJob(ctx, { orderId, leadOriginId: str(formData, 'leadOriginId'), note: str(formData, 'leadOriginNote') });
    return { message: 'The job is open.' };
  });
}

export async function leadOriginAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setLeadOrigin(ctx, { orderId, leadOriginId: str(formData, 'leadOriginId'), note: str(formData, 'leadOriginNote') });
  });
}

/** Ready for a design, or back to finding out what the customer needs. */
export async function intentAction(orderId: string, intent: string): Promise<ActionResult> {
  if (!validArgs(orderId, intent)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setIntent(ctx, { orderId, intent });
  });
}

// ---- following the customer up

/** How it went, with one press. A customer who said yes leads on to the deposit. */
export async function followUpAction(orderId: string, result: string): Promise<ActionResult> {
  if (!validArgs(orderId, result)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await recordFollowUp(ctx, { orderId, result });
    if (result === 'AGREED') return { redirectTo: `/orders/${orderId}?tab=deal#deposit` };
  });
}

/** How it went, with what the customer said and the day to be in touch again. */
export async function followUpFormAction(orderId: string, result: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, result, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await recordFollowUp(ctx, { orderId, result, note: str(formData, 'note'), nextOn: dateOnly(formData, 'nextOn') });
  });
}

export async function moveFollowUpAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await moveFollowUp(ctx, { orderId, nextOn: dateOnly(formData, 'nextOn') });
  });
}

export async function undoFollowUpAction(orderId: string, entryId: string): Promise<ActionResult> {
  if (!validArgs(orderId, entryId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await undoFollowUp(ctx, { orderId, entryId });
  });
}

/** The changed proposal went to the customer outside the CRM, such as from Pylon, under the version they had. */
export async function changedProposalSentAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await recordChangedProposalSent(ctx, { orderId });
  });
}

// ---- timeline

export async function logActivityAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await logActivity(ctx, {
      orderId,
      type: str(formData, 'type'),
      body: str(formData, 'body'),
      occurredAt: chosenTime(formData, 'occurredAt'),
      outcome: str(formData, 'outcome'),
      direction: str(formData, 'direction'),
    });
  });
}

// ---- customer and property

export async function updateCustomerAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updateCustomer(ctx, {
      orderId,
      firstName: str(formData, 'firstName'),
      lastName: str(formData, 'lastName'),
      notes: str(formData, 'notes'),
      phones: formData.getAll('phone').map(String),
      emails: formData.getAll('email').map(String),
    });
  });
}

/** Someone working on the order says an address that came with a website enquiry is the customer's. */
export async function confirmEmailAction(orderId: string, emailId: string): Promise<ActionResult> {
  if (!validArgs(orderId, emailId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await confirmCustomerEmail(ctx, { orderId, emailId });
    return { message: 'Confirmed.' };
  });
}

function propertyFields(formData: FormData) {
  return {
    addressLine1: str(formData, 'addressLine1'),
    addressLine2: str(formData, 'addressLine2'),
    suburb: str(formData, 'suburb'),
    state: str(formData, 'state'),
    postcode: str(formData, 'postcode'),
    propertyType: str(formData, 'propertyType'),
    nmi: str(formData, 'nmi'),
    retailer: str(formData, 'retailer'),
    phase: str(formData, 'phase'),
    roofType: str(formData, 'roofType'),
    storeys: str(formData, 'storeys'),
    notes: str(formData, 'notes'),
  };
}

/**
 * What the property form showed when the page was rendered, sent back with it. A field the
 * person did not touch is then left alone, whatever happened to it in the meantime.
 */
function propertyAsShown(formData: FormData): Partial<Record<(typeof PROPERTY_FIELD_NAMES)[number], string>> | undefined {
  const shown: Partial<Record<(typeof PROPERTY_FIELD_NAMES)[number], string>> = {};
  for (const field of PROPERTY_FIELD_NAMES) {
    const value = formData.get(`shown.${field}`);
    if (typeof value === 'string') shown[field] = value;
  }
  return Object.keys(shown).length > 0 ? shown : undefined;
}

export async function updatePropertyAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updateProperty(ctx, { orderId, ...propertyFields(formData), original: propertyAsShown(formData) });
    await compareBillsAgain(ctx, orderId);
  });
}

/** The address that was read in Pylon or on the electricity bill is the one of this job. */
export async function confirmAddressAction(orderId: string, text: string): Promise<ActionResult> {
  if (!validArgs(orderId) || !validWords(text)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await confirmAddress(ctx, { orderId, text });
  });
}

export async function movePropertyAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await moveOrderToNewProperty(ctx, { orderId, ...propertyFields(formData) });
    await compareBillsAgain(ctx, orderId);
  });
}

// ---- ownership and side states

export async function assignOneAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const ownerId = str(formData, 'ownerId');
    if (ownerId === '__pool__') await returnOrdersToPool(ctx, { orderIds: [orderId], note: str(formData, 'note') });
    else {
      const { taken } = await assignOrders(ctx, { orderIds: [orderId], ownerId, fromPool: str(formData, 'fromPool') === '1' });
      if (taken > 0) throw new ConflictError('A salesperson has taken this lead in the meantime. Reload the page to see who.');
    }
  });
}

export async function markLostAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await markLost(ctx, { orderId, reasonId: str(formData, 'reasonId'), note: str(formData, 'note') });
  });
}

export async function restoreLostAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await restoreLost(ctx, { orderId });
    return { message: 'The order is open again.' };
  });
}

/** The cancellation was a mistake, or the customer goes ahead after all. For whoever could cancel it. */
export async function restoreCancelledAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { notices } = await restoreCancelled(ctx, { orderId });
    return { message: notices > 0 ? 'The order is open again. What was on its way to the customer when it was cancelled goes out in a few minutes.' : 'The order is open again.' };
  });
}

/** The push went too early, or it was the wrong order: back before operations decides on it. */
export async function withdrawPushAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await withdrawPush(ctx, { orderId });
    return { message: 'Taken back. Operations has been told.' };
  });
}

export async function holdAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await holdOrder(ctx, { orderId, until: dateOnly(formData, 'until'), note: str(formData, 'note') });
  });
}

export async function resumeAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await resumeOrder(ctx, { orderId });
  });
}

export async function cancelOrderAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await cancelOrder(ctx, { orderId, note: str(formData, 'note'), refundStatus: str(formData, 'refundStatus') });
  });
}

/** The customer told the salesperson that the balance is paid: whoever sees the account is asked to check. */
export async function sayBalancePaidAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await sayBalancePaid(ctx, { orderId, note: str(formData, 'note') });
    return { message: 'Noted. Operations and finance have been asked to check the account.' };
  });
}

/** The same from a task to ask for the balance: one click, without a note. */
export async function balancePaidTaskAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await sayBalancePaid(ctx, { orderId });
    return { message: 'Noted. Operations and finance have been asked to check the account.' };
  });
}

/** Said by mistake: the balance is open again. */
export async function unsayBalancePaidAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await unsayBalancePaid(ctx, { orderId });
    return { message: 'Taken back.' };
  });
}

export async function dismissDuplicateAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await dismissDuplicateFlag(ctx, { orderId });
  });
}

// ---- documents

export async function deleteDocumentAction(documentId: string): Promise<ActionResult> {
  if (!validArgs(documentId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await deleteDocument(ctx, { documentId });
  });
}

export async function changeDocumentTypeAction(documentId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(documentId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await changeDocumentType(ctx, { documentId, typeId: str(formData, 'typeId') });
  });
}

export async function reuseDocumentsAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { reused } = await reuseDocuments(ctx, { orderId, documentIds: list(formData, 'documentId') });
    return { message: `${reused} file${reused === 1 ? '' : 's'} added to this order.` };
  });
}

// ---- quotes, contract, deposit

export async function updateQuoteAction(quoteId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(quoteId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await updateQuote(ctx, {
      quoteId,
      title: str(formData, 'title'),
      dcWatts: kilo(formData, 'systemKw'),
      storageWh: kilo(formData, 'batteryKwh'),
      totalCents: money(formData, 'total'),
      depositCents: money(formData, 'deposit'),
      notes: str(formData, 'notes'),
    });
  });
}

export async function deleteQuoteAction(quoteId: string): Promise<ActionResult> {
  if (!validArgs(quoteId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await deleteQuote(ctx, { quoteId });
  });
}

/** Says which version the customer went ahead with. */
export async function acceptQuoteAction(quoteId: string): Promise<ActionResult> {
  if (!validArgs(quoteId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await acceptQuote(ctx, { quoteId });
  });
}

/** The customer has not accepted this version after all. */
export async function unacceptQuoteAction(quoteId: string): Promise<ActionResult> {
  if (!validArgs(quoteId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await markQuoteNotAccepted(ctx, { quoteId });
    return { message: 'No version is marked as accepted now.' };
  });
}

/** A version marked as sent by mistake has not gone to the customer. */
export async function unsendQuoteAction(quoteId: string): Promise<ActionResult> {
  if (!validArgs(quoteId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await markQuoteNotSent(ctx, { quoteId });
    return { message: 'The version is not sent after all, and can be changed again.' };
  });
}

export async function unlinkPylonAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await unlinkPylonProject(ctx, { orderId });
    return { message: 'Unlinked. The next project in Pylon with this order number as its reference will be linked.' };
  });
}

/** One form, two buttons: look at which project a pasted Pylon address leads to, or link it. */
export async function linkPylonAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const ref = str(formData, 'ref');
    if (str(formData, 'intent') !== 'link') {
      const p = await withPylon((api) => previewPylonProject(ctx, api, { orderId, ref }));
      const who = [p.customerName, p.siteAddress].filter(Boolean).join(', ') || 'a project without customer details';
      const designs = p.designs === 0 ? 'no design yet' : `${p.designs} design${p.designs === 1 ? '' : 's'}`;
      return { message: `Pylon project for ${who}: ${designs}${p.signed ? ', signed by the customer' : ''}. If this is the right one, press “Link project”.` };
    }
    const result = await withPylon((api) => linkPylonProject(ctx, api, { orderId, ref }));
    return { message: `Linked. ${describePylonSync(result)}` };
  });
}

export async function refreshPylonAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const result = await withPylon((api) => refreshFromPylon(ctx, api, { orderId }));
    return { message: describePylonSync(result) };
  });
}

export async function voidContractAction(contractId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(contractId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await voidContract(ctx, { contractId, reason: str(formData, 'reason') });
  });
}

export async function withdrawDepositAction(depositId: string): Promise<ActionResult> {
  if (!validArgs(depositId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await withdrawDeposit(ctx, { depositId });
  });
}

// ---- e-mail

export async function sendEmailAction(orderId: string, formData: FormData): Promise<ActionResult> {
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

export async function placeEmailAction(orderId: string, emailId: string): Promise<ActionResult> {
  if (!validArgs(orderId, emailId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await assignEmailToOrder(ctx, { emailId, orderId });
  });
}

export async function addSenderAction(emailId: string): Promise<ActionResult> {
  if (!validArgs(emailId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { address } = await addSenderToCustomer(ctx, { emailId });
    return { message: `${address} is now on the customer’s record.` };
  });
}

export async function fileAttachmentAction(attachmentId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(attachmentId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await fileEmailAttachment(ctx, { attachmentId, typeId: str(formData, 'typeId') });
    return { message: 'Filed.' };
  });
}

export async function archiveAttachmentAction(attachmentId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(attachmentId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await archiveContractFromAttachment(ctx, { attachmentId, quoteId: str(formData, 'quoteId') || null, signedOn: dateOnly(formData, 'signedOn') });
    return { message: 'Contract archived.' };
  });
}

// ---- document retention

export async function keepDocumentsAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { documents } = await keepDocumentsAnotherYear(ctx, { orderId });
    return { message: `${documents} document${documents === 1 ? '' : 's'} kept for another year.` };
  });
}

export async function deleteExpiringAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { deleted } = await deleteExpiringDocuments(ctx, { orderId });
    return { message: `${deleted} document${deleted === 1 ? '' : 's'} deleted.` };
  });
}

// ---- the assistant

export async function summariseAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await summariseOrder(ctx, { orderId }, requireAssistant());
  });
}

/** A suggested property detail: one form, two buttons, take it over or set it aside. */
export async function summaryHintAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const hint = { orderId, field: str(formData, 'field'), value: str(formData, 'value') };
    if (str(formData, 'intent') === 'dismiss') await dismissSummaryHint(ctx, hint);
    else await applySummaryHint(ctx, hint);
  });
}

/** Hands a draft back to the form it was asked from. Nothing is stored and nothing is sent. */
export async function draftReplyAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(
    async (ctx) => {
      const draft = await draftReply(ctx, { orderId, replyToEmailId: str(formData, 'replyTo') || null, instruction: str(formData, 'instruction') }, requireAssistant());
      return { data: { subject: draft.subject, body: draft.body } };
    },
    { refresh: false },
  );
}

export async function readBillAction(documentId: string): Promise<ActionResult> {
  if (!validArgs(documentId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const reading = await readBill(ctx, { documentId, again: true }, requireAssistant());
    return { message: reading?.isBill ? 'Read.' : 'This does not look like an electricity bill.' };
  });
}

export async function billValueAction(readingId: string, field: string): Promise<ActionResult> {
  if (!validArgs(readingId, field)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await takeBillValue(ctx, { readingId, field: field === 'retailer' ? 'retailer' : 'nmi' });
  });
}

export async function writeBriefAction(orderId: string): Promise<ActionResult> {
  if (!validArgs(orderId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await writeHandoffBrief(ctx, { orderId }, requireAssistant());
  });
}

// ---- handoff

/** One form, two buttons: save what operations should know (the notes, whether there is a rebate), or push the order with it. */
export async function handoffAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const notes = str(formData, 'notes');
    // Whether the job comes with a rebate travels with the notes. Left open, it stays as it was.
    const rebate = str(formData, 'hasRebate');
    const hasRebate = rebate === 'yes' ? true : rebate === 'no' ? false : undefined;
    if (str(formData, 'intent') === 'save') {
      await updateHandoffNotes(ctx, { orderId, notes, hasRebate });
      return { message: 'Saved.' };
    }
    await pushOrder(ctx, { orderId, notes, hasRebate });
    return { message: 'Sent to operations.' };
  });
}
