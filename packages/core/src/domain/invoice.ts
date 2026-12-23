// The invoice for an order: its sums, what has to be known before one can be made, and what may
// stand on it. Pure functions, safe for browser code.
//
// GST. Where the customer assigns the right to the certificates (STCs) to us and pays less for it,
// the Australian Taxation Office has the GST worked out on the price before that discount: the
// installed system costs 7,700, the customer pays 6,700, the GST is 700. So the invoice shows the
// price, takes the discount off it, and names the GST in the price.

/** The company as it stands on an invoice. An administrator fills it in. */
export interface CompanyDetails {
  legalName: string;
  /** Eleven digits. */
  abn: string;
  /** As it is to be printed, a line each. */
  address: string;
  email: string;
  phone: string;
  /** Where to pay what is still open. Printed only when something is. Left empty: no bank details. */
  accountName: string;
  bsb: string;
  accountNumber: string;
  /** Printed at the foot of every invoice. */
  footer: string;
}

export const NO_COMPANY_DETAILS: CompanyDetails = { legalName: '', abn: '', address: '', email: '', phone: '', accountName: '', bsb: '', accountNumber: '', footer: '' };

/** The name and the ABN are what a tax invoice has to carry. Without them none is made. */
export function companyDetailsComplete(company: CompanyDetails): boolean {
  return company.legalName.trim() !== '' && isAbn(company.abn);
}

const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];

/** Whether a number is an Australian Business Number: eleven digits whose check digits are right. */
export function isAbn(value: string): boolean {
  const digits = value.replace(/\s+/g, '');
  if (!/^[1-9]\d{10}$/.test(digits)) return false;
  const sum = [...digits].reduce((total, d, i) => total + (Number(d) - (i === 0 ? 1 : 0)) * ABN_WEIGHTS[i]!, 0);
  return sum % 89 === 0;
}

/** "51 824 753 556". */
export function formatAbn(value: string): string {
  const digits = value.replace(/\s+/g, '');
  return digits.length === 11 ? `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}` : value;
}

/** "062-000". */
export function formatBsb(value: string): string {
  const digits = value.replace(/\D+/g, '');
  return digits.length === 6 ? `${digits.slice(0, 3)}-${digits.slice(3)}` : value;
}

export interface InvoiceSums {
  /** The price before the STC discount, including GST. */
  priceCents: number;
  rebateCents: number;
  /** What the customer pays. */
  payableCents: number;
  /** The GST in the price: one eleventh of it. */
  gstCents: number;
}

export function invoiceSums(input: { payableCents: number; rebateCents: number }): InvoiceSums {
  const priceCents = input.payableCents + input.rebateCents;
  return { priceCents, rebateCents: input.rebateCents, payableCents: input.payableCents, gstCents: Math.round(priceCents / 11) };
}

/** Money that has come in for an order. */
export interface InvoicePayment {
  kind: 'DEPOSIT' | 'FINAL';
  amountCents: number;
  /** Null: the day is not on record. */
  receivedOn: Date | null;
}
export const INVOICE_PAYMENT_LABEL: Record<InvoicePayment['kind'], string> = { DEPOSIT: 'Deposit received', FINAL: 'Final payment received' };

/** What is still to pay. Below nothing: more has come in than the invoice is for. */
export function invoiceBalance(payableCents: number, payments: readonly InvoicePayment[]): number {
  return payableCents - payments.reduce((sum, p) => sum + p.amountCents, 0);
}

/**
 * The payments of an order as an invoice lists them: the deposit once operations has confirmed it,
 * and the final payment. A final payment whose amount was not noted closed the job, so it was what
 * was still open.
 */
export function invoicePayments(input: { payableCents: number; deposit: { amountCents: number; receivedOn: Date | null } | null; final: { amountCents: number | null; receivedOn: Date | null } | null }): InvoicePayment[] {
  const deposit = input.deposit && input.deposit.amountCents > 0 ? input.deposit : null;
  const out: InvoicePayment[] = deposit ? [{ kind: 'DEPOSIT', ...deposit }] : [];
  if (input.final) {
    const amountCents = input.final.amountCents ?? input.payableCents - (deposit?.amountCents ?? 0);
    if (amountCents > 0) out.push({ kind: 'FINAL', amountCents, receivedOn: input.final.receivedOn });
  }
  return out;
}

/** What is known of an order when it comes to making its invoice without anybody filling it in. */
export interface InvoiceFacts {
  company: CompanyDetails;
  /** The price of the proposal the customer accepted. Null: not on record. */
  payableCents: number | null;
  /** False: the job comes without a rebate. Otherwise only operations knows the discount that was given for it. */
  rebateApplies: boolean;
  billToName: string;
  billToAddress: string;
  description: string;
}

/**
 * Why the CRM cannot make an invoice by itself, or null when it can. The price it goes by is the
 * one the customer accepted. A job with a rebate needs operations: what was taken off the price
 * for the certificates is on the proposal, and nothing in the CRM says how much it was.
 */
export function whyNoInvoice(facts: InvoiceFacts): string | null {
  if (!companyDetailsComplete(facts.company)) return 'The company’s details for invoices are not filled in yet. An administrator does that under Administration, “Company details”.';
  if (facts.payableCents === null || facts.payableCents <= 0) return 'The price the customer accepted is not on record. Make the invoice by hand.';
  if (facts.rebateApplies) return 'The job comes with a rebate, and the STC discount taken off the price is not on record. Make the invoice by hand.';
  const strange = unprintable(`${facts.billToName}${facts.billToAddress}${facts.description}`);
  if (strange.length > 0) return `These characters cannot be printed on an invoice: ${strange.slice(0, 5).join(' ')}. Make the invoice by hand, in Latin letters.`;
  return null;
}

/** Beyond Latin-1: the punctuation and letters the standard fonts of a PDF have as well. */
const ALSO_PRINTABLE = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

/** The characters in a text that the fonts of the invoice do not have, each once. */
export function unprintable(text: string): string[] {
  const found = new Set<string>();
  for (const c of text) {
    const code = c.codePointAt(0)!;
    if (c === '\n' || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || ALSO_PRINTABLE.includes(c)) continue;
    found.add(c);
  }
  return [...found];
}
