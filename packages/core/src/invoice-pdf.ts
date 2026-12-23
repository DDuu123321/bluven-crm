// The file of an invoice: one A4 page, more when the description is long. In English, like
// everything that goes to a customer.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { BRAND_MARK_PNG } from './brand-mark';
import { INVOICE_PAYMENT_LABEL, formatAbn, formatBsb, formatCents, formatDateOnly, invoiceBalance, invoiceSums, unprintable, type CompanyDetails, type InvoicePayment } from './domain';

export interface InvoiceContent {
  number: string;
  orderNo: string;
  issuedOn: Date;
  seller: CompanyDetails;
  billToName: string;
  billToAddress: string;
  description: string;
  payableCents: number;
  rebateCents: number;
  payments: readonly InvoicePayment[];
  /** When the invoice was made. The file carries this moment, so that writing it again without a change gives the same file. */
  madeAt: Date;
}

const PAGE = { width: 595.28, height: 841.89 };
const LEFT = 50;
const RIGHT = PAGE.width - 50;
const BOTTOM = 70;
const AMOUNT_WIDTH = 110;
const INK = rgb(0.07, 0.09, 0.13);
const SOFT = rgb(0.38, 0.42, 0.48);
const LINE = rgb(0.86, 0.88, 0.91);

/** Breaks a text into lines that fit a width. A word that is wider than that by itself is cut. */
export function wrapText(text: string, width: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (measure(longer) <= width) {
        line = longer;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      while (measure(line) > width && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut)) > width) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    lines.push(line);
  }
  return lines;
}

/** The standard fonts know Latin letters only. What is typed for an invoice is checked before; the company's details and the rest cannot stop one. */
const printable = (text: string): string => {
  const strange = new Set(unprintable(text));
  return strange.size === 0 ? text : [...text].map((c) => (strange.has(c) ? '?' : c)).join('');
};

export async function writeInvoicePdf(invoice: InvoiceContent): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Tax invoice ${invoice.number}`);
  doc.setAuthor(invoice.seller.legalName);
  doc.setProducer('Bluven CRM');
  doc.setCreator('Bluven CRM');
  doc.setCreationDate(invoice.madeAt);
  doc.setModificationDate(invoice.madeAt);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mark = await doc.embedPng(BRAND_MARK_PNG);

  let page: PDFPage = doc.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - 50;
  type Style = { size?: number; font?: PDFFont; color?: typeof INK };
  const write = (text: string, x: number, { size = 10, font = regular, color = INK }: Style = {}) => page.drawText(printable(text), { x, y, size, font, color });
  const writeRight = (text: string, right: number, style: Style = {}) => write(text, right - (style.font ?? regular).widthOfTextAtSize(printable(text), style.size ?? 10), style);
  const measure = (font: PDFFont, size: number) => (s: string) => font.widthOfTextAtSize(printable(s), size);
  const rule = (thickness = 0.75) => page.drawLine({ start: { x: LEFT, y }, end: { x: RIGHT, y }, thickness, color: LINE });
  /** Moves down, onto a new page where the rest would run off this one. */
  const down = (by: number) => {
    y -= by;
    if (y >= BOTTOM) return;
    page = doc.addPage([PAGE.width, PAGE.height]);
    y = PAGE.height - 60;
  };

  // Who sells, and what this is.
  const { seller } = invoice;
  page.drawImage(mark, { x: LEFT, y: y - 22, width: 34, height: 34 });
  writeRight('Tax invoice', RIGHT, { size: 22, font: bold });
  down(48);
  const top = y;
  write(seller.legalName, LEFT, { size: 11, font: bold });
  down(15);
  write(`ABN ${formatAbn(seller.abn)}`, LEFT);
  for (const line of [...seller.address.split('\n'), seller.phone, seller.email].map((l) => l.trim()).filter(Boolean)) {
    for (const part of wrapText(line, 250, measure(regular, 10))) {
      down(14);
      write(part, LEFT, { color: SOFT });
    }
  }
  const afterSeller = y;
  y = top;
  const facts: [string, string][] = [
    ['Invoice number', invoice.number],
    ['Date of issue', formatDateOnly(invoice.issuedOn)],
    ['Order', invoice.orderNo],
  ];
  for (const [label, value] of facts) {
    write(label, 350, { color: SOFT });
    writeRight(value, RIGHT);
    y -= 15;
  }
  y = Math.min(y, afterSeller);

  // Who buys.
  down(32);
  write('Invoice to', LEFT, { size: 9, color: SOFT });
  down(15);
  for (const line of wrapText(invoice.billToName, 400, measure(bold, 11))) {
    write(line, LEFT, { size: 11, font: bold });
    down(15);
  }
  for (const line of wrapText(invoice.billToAddress, 400, measure(regular, 10))) {
    write(line, LEFT);
    down(14);
  }

  // What for, and how much.
  const sums = invoiceSums(invoice);
  down(18);
  write('Description', LEFT, { size: 9, color: SOFT });
  writeRight('Price including GST', RIGHT, { size: 9, color: SOFT });
  down(8);
  rule();
  down(18);
  writeRight(formatCents(sums.priceCents), RIGHT);
  for (const line of wrapText(invoice.description, RIGHT - LEFT - AMOUNT_WIDTH, measure(regular, 10))) {
    write(line, LEFT);
    down(14);
  }
  /** One line of the sums, whose label may take several. */
  const row = (label: string, amount: string, style: Style = {}) => {
    const lines = wrapText(label, RIGHT - LEFT - AMOUNT_WIDTH, measure(style.font ?? regular, style.size ?? 10));
    // The amount stays with its label.
    if (y - lines.length * 14 < BOTTOM) down(BOTTOM + PAGE.height);
    writeRight(amount, RIGHT, style);
    for (const line of lines) {
      write(line, LEFT, style);
      down(14);
    }
    down(4);
  };
  if (sums.rebateCents > 0) {
    down(4);
    row(`Less: discount for the small-scale technology certificates (STCs) assigned to ${seller.legalName}`, `-${formatCents(sums.rebateCents)}`);
  }
  rule();
  down(18);
  row('Total to pay, including GST', formatCents(sums.payableCents), { size: 12, font: bold });
  row(sums.rebateCents > 0 ? 'GST included, worked out on the price before the STC discount' : 'GST included in the total', formatCents(sums.gstCents), { color: SOFT });

  const balance = invoiceBalance(sums.payableCents, invoice.payments);
  down(8);
  for (const p of invoice.payments) row(`${INVOICE_PAYMENT_LABEL[p.kind]}${p.receivedOn ? `, ${formatDateOnly(p.receivedOn)}` : ''}`, `-${formatCents(p.amountCents)}`);
  rule();
  down(18);
  row(balance === 0 ? 'Balance: paid in full' : balance > 0 ? 'Balance due' : 'Paid beyond the total', formatCents(Math.abs(balance)), { size: 12, font: bold });

  if (balance > 0 && seller.accountNumber && seller.bsb) {
    down(12);
    write('How to pay', LEFT, { size: 9, color: SOFT });
    down(15);
    for (const line of [`Bank transfer to ${seller.accountName || seller.legalName}`, `BSB ${formatBsb(seller.bsb)}, account ${seller.accountNumber}`, `Reference ${invoice.number}`]) {
      write(line, LEFT);
      down(14);
    }
  }
  if (seller.footer.trim()) {
    down(16);
    for (const line of wrapText(seller.footer.trim(), RIGHT - LEFT, measure(regular, 9))) {
      write(line, LEFT, { size: 9, color: SOFT });
      down(12);
    }
  }

  const pages = doc.getPages();
  if (pages.length > 1) pages.forEach((p, i) => p.drawText(`${invoice.number}, page ${i + 1} of ${pages.length}`, { x: LEFT, y: 40, size: 8, font: regular, color: SOFT }));
  return Buffer.from(await doc.save());
}
