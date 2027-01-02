// The company's invoices in Xero: what one looks like there, which accounts and tax rates it can be
// booked with, and how far one has got. Pure functions, safe for browser code.
//
// The CRM makes an invoice and sends it to the customer. The same invoice is then made in the
// company's accounts in Xero, with the same number, day and sums, so that nobody types it again.
import { formatCents } from './format';
import { invoiceSums } from './invoice';

/** How an invoice arrives in Xero. A draft is in no report until somebody approves it there. */
export const XERO_ARRIVALS = ['DRAFT', 'AUTHORISED'] as const;
export type XeroArrival = (typeof XERO_ARRIVALS)[number];

/** An account that invoices can be booked to: active, with a code, and neither a bank account nor one Xero keeps for itself. */
export interface XeroAccount {
  code: string;
  name: string;
  /** "REVENUE", "EXPENSE", "ASSET", "LIABILITY" or "EQUITY". */
  class: string;
  /** The tax rate Xero uses for the account when nobody says otherwise. */
  taxType: string;
}

export interface XeroTaxRate {
  taxType: string;
  name: string;
  /** In percent. */
  rate: number;
  /** The classes of accounts it can be used with. */
  classes: string[];
}

export interface XeroLists {
  accounts: XeroAccount[];
  taxRates: XeroTaxRate[];
}

/** What an administrator chooses for the organisation that is connected. */
export interface XeroChoices {
  /** Where the price of a system is booked, and its tax rate. */
  saleAccount: string;
  saleTaxType: string;
  /** The same for the discount the customer gets for the certificates. */
  rebateAccount: string;
  rebateTaxType: string;
  arriveAs: XeroArrival;
}

/**
 * The GST each of the two lines carries. It follows from how the CRM works an invoice out (see
 * invoice.ts): the GST is a tenth on top of the price before the discount for the certificates, and
 * the discount itself carries none. With other rates the sums in Xero would not be those on the
 * invoice the customer has.
 */
export const XERO_LINE_GST = { sale: 10, rebate: 0 } as const;
export type XeroLineKind = keyof typeof XERO_LINE_GST;

/** The accounts that can be chosen for a line: income for the price, any for the discount. */
export function accountsFor(kind: XeroLineKind, lists: Pick<XeroLists, 'accounts'>): XeroAccount[] {
  return kind === 'sale' ? lists.accounts.filter((a) => a.class === 'REVENUE') : lists.accounts;
}

/** The tax rates that can be chosen for a line, once its account is. */
export function ratesFor(kind: XeroLineKind, accountCode: string, lists: XeroLists): XeroTaxRate[] {
  const account = lists.accounts.find((a) => a.code === accountCode);
  return account ? lists.taxRates.filter((r) => r.rate === XERO_LINE_GST[kind] && r.classes.includes(account.class)) : [];
}

/** The tax rate to start from when an account is chosen: its own where that fits, otherwise the only one that does. */
export function rateToStartWith(kind: XeroLineKind, accountCode: string, lists: XeroLists): string {
  const fitting = ratesFor(kind, accountCode, lists);
  const own = lists.accounts.find((a) => a.code === accountCode)?.taxType;
  return (fitting.find((r) => r.taxType === own) ?? (fitting.length === 1 ? fitting[0] : undefined))?.taxType ?? '';
}

/** What is missing or no longer right about the choices, by field. Empty: an invoice can be booked with them. */
export function choiceProblems(choices: XeroChoices, lists: XeroLists): Partial<Record<keyof XeroChoices, string>> {
  const out: Partial<Record<keyof XeroChoices, string>> = {};
  const check = (kind: XeroLineKind, account: 'saleAccount' | 'rebateAccount', rate: 'saleTaxType' | 'rebateTaxType') => {
    if (!choices[account]) out[account] = 'Choose an account.';
    else if (!accountsFor(kind, lists).some((a) => a.code === choices[account])) out[account] = 'This account cannot be used any more. Choose another.';
    else if (!choices[rate]) out[rate] = 'Choose a tax rate.';
    else if (!ratesFor(kind, choices[account], lists).some((r) => r.taxType === choices[rate])) out[rate] = 'This tax rate cannot be used with the account. Choose another.';
  };
  check('sale', 'saleAccount', 'saleTaxType');
  check('rebate', 'rebateAccount', 'rebateTaxType');
  if (!XERO_ARRIVALS.includes(choices.arriveAs)) out.arriveAs = 'Choose one of the two.';
  return out;
}

export const choicesMade = (choices: XeroChoices, lists: XeroLists): boolean => Object.keys(choiceProblems(choices, lists)).length === 0;

/** A line of an invoice in Xero. Amounts include the GST. */
export interface XeroLine {
  description: string;
  amountCents: number;
  accountCode: string;
  taxType: string;
}

/** The price, and under it the discount for the certificates where there is one: the same two lines the customer's invoice has. */
export function xeroLines(invoice: { description: string; payableCents: number; rebateCents: number }, sellerName: string, choices: XeroChoices): XeroLine[] {
  const sums = invoiceSums(invoice);
  const lines: XeroLine[] = [{ description: invoice.description, amountCents: sums.priceCents, accountCode: choices.saleAccount, taxType: choices.saleTaxType }];
  if (sums.rebateCents > 0) {
    lines.push({ description: `Less: discount for the small-scale technology certificates (STCs) assigned to ${sellerName}`, amountCents: -sums.rebateCents, accountCode: choices.rebateAccount, taxType: choices.rebateTaxType });
  }
  return lines;
}

/** Why the sums in Xero are not those of the invoice. Null: they are. */
export function sumsDiffer(invoice: { payableCents: number; gstCents: number }, there: { totalCents: number; taxCents: number }): string | null {
  if (there.totalCents === invoice.payableCents && there.taxCents === invoice.gstCents) return null;
  return `In Xero it comes to ${formatCents(there.totalCents)} with ${formatCents(there.taxCents)} GST, here to ${formatCents(invoice.payableCents)} with ${formatCents(invoice.gstCents)}. Correct it in Xero, then try again.`;
}

/** Xero's own statuses of an invoice, as the pages name them. */
export const XERO_STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Waiting for approval',
  AUTHORISED: 'Approved',
  PAID: 'Paid',
  VOIDED: 'Voided',
  DELETED: 'Deleted',
};

/** Whether an invoice with this status is no longer one in Xero. */
export const goneInXero = (status: string): boolean => status === 'VOIDED' || status === 'DELETED';

/** How far an invoice has got in Xero. */
export type XeroStanding =
  /** To be made there; it goes over by itself. */
  | 'WAITING'
  | 'MADE'
  /** It could not be made, and somebody has to see to it. */
  | 'STOPPED'
  /** To be taken out; that happens by itself as well. */
  | 'LEAVING'
  /** It could not be taken out, and somebody has to see to it. */
  | 'STUCK'
  | 'OUT'
  /** It was made, and somebody deleted or voided it in Xero. */
  | 'REMOVED_THERE';

export function xeroStanding(record: { want: string; state: string; xeroStatus: string }): XeroStanding {
  if (record.want === 'ABSENT') return record.state === 'DONE' ? 'OUT' : record.state === 'STOPPED' ? 'STUCK' : 'LEAVING';
  if (record.state === 'STOPPED') return 'STOPPED';
  if (record.state !== 'DONE') return 'WAITING';
  return goneInXero(record.xeroStatus) ? 'REMOVED_THERE' : 'MADE';
}

/** The page of an invoice in Xero, in the right organisation. */
export function xeroInvoiceLink(shortCode: string, xeroInvoiceId: string): string {
  const page = `/AccountsReceivable/View.aspx?InvoiceID=${encodeURIComponent(xeroInvoiceId)}`;
  return shortCode ? `https://go.xero.com/organisationlogin/default.aspx?shortcode=${encodeURIComponent(shortCode)}&redirecturl=${page}` : `https://go.xero.com${page}`;
}
