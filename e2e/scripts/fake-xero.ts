// A stand-in for Xero, for the end-to-end tests: the one the tests of packages/integrations call
// directly, behind a server of its own. A few extra addresses (under /__test) let a test look into
// the company's accounts there, and play the people who work in them.
import http from 'node:http';
import { FakeXero } from '../../packages/integrations/test/fake-xero';
import { E2E, xeroEnv } from '../env';

const xero = new FakeXero();
xero.clientId = xeroEnv.XERO_CLIENT_ID;
xero.clientSecret = xeroEnv.XERO_CLIENT_SECRET;

/** What somebody does in Xero, by the name a test calls it by. */
const DEEDS: Record<string, (what: Record<string, unknown>) => void> = {
  /** The next person who is asked for access says no. */
  refuse: () => void (xero.declines = true),
  /** The CRM is removed from the list of connected apps. */
  'take-back': () => xero.takeBack(),
  /** An invoice is approved, or a payment is recorded on it. */
  change: ({ number, ...changes }) => {
    const invoice = xero.invoices.find((i) => i.InvoiceNumber === number);
    if (!invoice) throw new Error(`There is no invoice ${String(number)}.`);
    Object.assign(invoice, changes);
  },
  /** An invoice is typed by hand. */
  type: (what) => void xero.typedByHand(what as Parameters<FakeXero['typedByHand']>[0]),
};

const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  const json = (status: number, value: unknown) => void res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  const url = new URL(req.url ?? '/', E2E.xeroUrl);
  try {
    if (url.pathname === '/health') return json(200, { ok: true });
    if (url.pathname === '/__test/invoices') return json(200, xero.invoices.map((i) => ({ ...i, contactName: xero.contacts.find((c) => c.ContactID === i.Contact.ContactID)?.Name ?? '' })));
    if (url.pathname.startsWith('/__test/')) {
      DEEDS[url.pathname.slice('/__test/'.length)]!(body.length > 0 ? (JSON.parse(body.toString()) as Record<string, unknown>) : {});
      return json(200, { ok: true });
    }
    const answer = await xero.handle(new Request(url, { method: req.method, headers: req.headers as Record<string, string>, ...(body.length > 0 ? { body } : {}) }));
    res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
  } catch (e) {
    console.error(e);
    json(500, { error: String(e) });
  }
});
server.listen(E2E.xeroPort, '127.0.0.1', () => console.log(`Stand-in for Xero on ${E2E.xeroUrl}`));
