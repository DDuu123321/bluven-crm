// New enquiries that the website's chat hands to sales by e-mail and that are on no other list: the
// visitor left an e-mail address and no phone number. The sample messages were written by the
// website's own code (docs/bluven-lead-forwarding-spec.md, part C).
import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ingestLeads, resetConfigCache, systemCtx, type Ctx } from '@bluven/core';
import { as, makeUser, resetDb, source, startOver, testDb, type TestUser } from '../../core/test/helpers';
import { makeWorld, type World } from '../../core/test/setup-order';
import { FakeMail, SAM_MAIL, numbering, who, type FakeMessage } from './fake-mail';
import { connectMailbox, getOwnMailbox, isChatEnquiry, lastChatEnquiryAt, readChatEnquiry, syncMailbox, websiteItemToLead } from '../src';

interface Sample {
  subject: string;
  replyTo?: string;
  html: string;
}
const samples = JSON.parse(readFileSync(new URL('./fixtures/website-mails.json', import.meta.url), 'utf8')) as Record<'chat' | 'enquiry' | 'enquiryCorrected' | 'enquiryQuoted' | 'enquiryUrgent', Sample>;
const { enquiry, enquiryCorrected, enquiryQuoted, enquiryUrgent } = samples;
const SUPPORT = 'support@bluven.example';

describe('reading an enquiry', () => {
  const read = (sample: Sample) => readChatEnquiry(sample.subject, sample.html);
  /** The same message with the visitor living somewhere else. */
  const at = (where: string, address: string) => read({ subject: enquiryCorrected.subject.replace('Rockingham WA 6168', where), html: enquiryCorrected.html.replace('18 Bay Rd, Rockingham WA 6168', address) }).lead;

  it('says who wrote, where they live and what they want', () => {
    expect(read(enquiry)).toEqual({
      conversation: '12',
      quoted: false,
      lead: {
        firstName: 'Nora',
        lastName: 'Jane Nash',
        phone: '',
        email: 'nora@home.example',
        address: '',
        suburb: 'Rockingham',
        state: 'WA',
        postcode: '6168',
        notes: [
          'Lead captured by Sunny (AI chat).',
          'Request: add a battery to existing solar',
          '',
          'Wants a battery added to a 6.6 kW system from 2021 & backup for the fridge.',
          'Prefers to be written to.',
          '',
          'Keywords: battery · existing solar · blackout',
          '',
          'Details collected',
          'existing solar: 6.6 kW, 2021',
          'phases: single phase',
          'Still missing: phone number, electricity bill',
        ].join('\n'),
      },
    });
  });

  it('tells the street from the place, and the parts of the place', () => {
    expect(at('Rockingham WA 6168', '18 Bay Rd, Rockingham WA 6168')).toMatchObject({ address: '18 Bay Rd', suburb: 'Rockingham', state: 'WA', postcode: '6168' });
    expect(at('Surfers Paradise QLD 4217', 'Unit 5, 9 Hill St, Surfers Paradise QLD 4217')).toMatchObject({ address: 'Unit 5, 9 Hill St', suburb: 'Surfers Paradise', state: 'QLD', postcode: '4217' });
    expect(at('Ryde', '9 Hill St, Ryde')).toMatchObject({ address: '9 Hill St', suburb: 'Ryde', state: '', postcode: '' });
    expect(at('2112', '2112')).toMatchObject({ address: '', suburb: '', state: '', postcode: '2112' });
    // The visitor gave it in one piece: nothing says where the street ends.
    expect(read(enquiryUrgent).lead).toMatchObject({ firstName: 'Website', lastName: 'visitor', address: 'Unit 5, 9 Hill St, Ryde', suburb: '', state: '', postcode: '' });
  });

  it('keeps a number that cannot be rung as something they said', () => {
    expect(read(enquiryUrgent).lead).toMatchObject({ phone: '', notes: expect.stringContaining('Phone as they wrote it: 570 156') });
    expect(read({ ...enquiryUrgent, html: enquiryUrgent.html.replace('>570 156<', '>0491 570 156<') }).lead).toMatchObject({ phone: '0491 570 156', notes: expect.not.stringContaining('Phone as') });
  });

  it('takes an address whole or not at all', () => {
    const from = (address: string) => read({ ...enquiry, html: enquiry.html.replace('>nora@home.example<', `>${address}<`) }).lead;
    expect(from('Nora&amp;Jo@Home.example')).toMatchObject({ email: 'nora&jo@home.example' });
    expect(from('nora@home')).toBeNull();
    expect(from('nora or jo@home.example')).toBeNull();
  });

  it('knows when the website made a quote request of it, and is not fooled by what is typed in the chat', () => {
    expect(read(enquiryQuoted)).toMatchObject({ conversation: '12', quoted: true });
    // The visitor of the first sample has written the website's closing words and the link of another conversation.
    expect(enquiry.html).toContain('A quote record (#1) was created.');
    expect(enquiry.html).toContain('/chat-conversations/999');
    expect(read(enquiry)).toMatchObject({ conversation: '12', quoted: false });
  });

  it('is about new enquiries only, and tells a reply to one from the message itself', () => {
    expect([enquiry, enquiryCorrected, enquiryQuoted, enquiryUrgent].map((s) => isChatEnquiry(s.subject))).toEqual([true, true, true, true]);
    expect([samples.chat.subject, enquiry.subject.replace('New enquiry', 'General enquiry'), enquiry.subject.replace('New enquiry', 'Existing order'), `Re: ${enquiry.subject}`, 'New enquiry', '🏡 New Quote Request'].some(isChatEnquiry)).toBe(false);
  });
});

describe('an enquiry in a connected mailbox', () => {
  const db = testDb();
  const WEBSITE = who('website@bluven.example', 'Bluven Energy');
  let w: World;
  let ctx: Ctx;
  let mail: FakeMail;

  function box(address: string, accountId: string): FakeMail {
    const fake = new FakeMail(() => w.clock.current);
    fake.account = { accountId, primaryAddress: address, addresses: [address], displayName: '' };
    return fake;
  }
  async function connect(user: TestUser, fake: FakeMail) {
    const fetchImpl = (async () => Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, token_type: 'Bearer' })) as unknown as typeof fetch;
    await connectMailbox(as(user, w.clock), { code: 'code-1' }, { fetchImpl, apiWithToken: () => fake });
  }
  const run = async (fake = mail) => syncMailbox(ctx, (await db.emailAccount.findFirstOrThrow({ where: { address: fake.account.primaryAddress } })).id, fake, { maxCalls: 200 });
  /** The website's message arrives, a minute after whatever came before it. */
  const arrives = (sample: Sample, over: Partial<FakeMessage> = {}, fake = mail) => {
    w.clock.advanceMinutes(1);
    return fake.add({ from: WEBSITE, to: [who(fake.account.primaryAddress)], subject: sample.subject, html: sample.html, time: w.clock.current, headers: { 'reply-to': [sample.replyTo!] }, ...over });
  };
  const orders = () =>
    db.order.findMany({
      orderBy: { orderNo: 'asc' },
      select: { id: true, ownerId: true, stage: true, leadCreatedAt: true, property: true, customer: { select: { id: true, firstName: true, lastName: true, phones: { select: { raw: true } }, emails: { orderBy: { createdAt: 'asc' }, select: { email: true, unconfirmed: true } } } } },
    });
  const timeline = async (orderId: string) => (await db.activity.findMany({ where: { orderId, type: 'LEAD' }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] })).map((a) => a.summary);

  beforeAll(() => {
    process.env.ZOHO_CLIENT_ID = '1000.CLIENT';
    process.env.ZOHO_CLIENT_SECRET = 'client-secret-for-tests';
    process.env.APP_URL = 'https://crm.bluven.example';
    process.env.MAIL_FROM = 'Bluven CRM <notices@mailer.example>';
    resetConfigCache();
  });
  beforeEach(async () => {
    await resetDb();
    w = await makeWorld();
    ctx = systemCtx(db, 'Mail', w.clock.now);
    numbering.last = 0;
    mail = box(SAM_MAIL, 'acc_sam');
    await connect(w.sam, mail);
    await db.notification.deleteMany();
  });

  it('becomes a lead nobody has yet, whoever the mailbox belongs to', async () => {
    const message = arrives(enquiry);
    expect(await lastChatEnquiryAt(db)).toBeNull();
    expect(await run()).toMatchObject({ leads: 1, stored: 0 });
    const [order, ...others] = await orders();
    expect(others).toEqual([]);
    expect(order).toMatchObject({ ownerId: null, stage: 'NEW', leadCreatedAt: message.time, property: { suburb: 'Rockingham', state: 'WA', postcode: '6168' }, customer: { firstName: 'Nora', lastName: 'Jane Nash', phones: [], emails: [{ email: 'nora@home.example', unconfirmed: false }] } });
    expect(await timeline(order!.id)).toEqual(['Lead received via Bluven website']);
    const receipt = await db.leadReceipt.findFirstOrThrow({ include: { source: true } });
    expect(receipt).toMatchObject({ externalId: expect.stringMatching(/^chat:12:[0-9a-f]{16}$/), source: { key: 'bluven-website' }, payload: { sourceDetail: 'website/ai-chat', notes: expect.stringContaining('Wants a battery') } });
    expect(await lastChatEnquiryAt(db)).toEqual(receipt.receivedAt);
    // The managers are told, as of any lead. The message itself stays in the mailbox.
    expect(await db.notification.findMany({ select: { userId: true, type: true } })).toEqual([{ userId: w.manager.id, type: 'pool.new_leads' }]);
    expect(await db.emailMessage.count()).toBe(0);
    // It is looked at once.
    w.clock.advanceMinutes(1);
    expect(await run()).toMatchObject({ leads: 0 });
    expect(mail.made('content:')).toEqual([`content:${message.id}`]);
  });

  it('is left alone when the website made a quote request of it, which comes with the other leads', async () => {
    arrives(enquiryQuoted);
    expect(await run()).toMatchObject({ leads: 0, stored: 0 });
    expect(await run()).toMatchObject({ leads: 0 });
    expect(await orders()).toEqual([]);
    expect(mail.made('content:')).toHaveLength(1);
  });

  it('joins the lead it has made when the visitor adds something, also from a corrected address', async () => {
    arrives(enquiry);
    await run();
    const [first] = await orders();
    arrives(enquiryCorrected);
    expect(await run()).toMatchObject({ leads: 1 });
    // Then they leave a number: the website makes a quote request, and that is how it gets here.
    arrives(enquiryQuoted);
    expect(await run()).toMatchObject({ leads: 0 });
    const quote = websiteItemToLead({ kind: 'quote', externalId: 'quote:31', createdAt: w.clock.current.toISOString(), firstName: 'Nora', lastName: 'Jane Nash', email: 'nora.nash@home.example', phone: '0491 570 156', address: '18 Bay Rd', suburb: 'Rockingham', state: 'WA', postcode: '6168', source: 'AI_CHAT', title: 'Battery' });
    const pulled = await ingestLeads(ctx, [quote], { sourceId: (await source('bluven-website')).id, requireExternalId: true });
    expect(pulled.results[0]).toMatchObject({ status: 'duplicate', id: first!.id });

    const [order, ...others] = await orders();
    expect(others).toEqual([]);
    expect(order!.customer).toMatchObject({
      phones: [{ raw: '0491 570 156' }],
      emails: [
        { email: 'nora@home.example', unconfirmed: false },
        { email: 'nora.nash@home.example', unconfirmed: true },
      ],
    });
    expect(order!.property).toMatchObject({ addressLine1: '18 Bay Rd', suburb: 'Rockingham' });
    expect(await timeline(order!.id)).toEqual(['Lead received via Bluven website', 'Repeat enquiry received via Bluven website', 'Repeat enquiry received via Bluven website']);
  });

  it('counts the last message of a conversation when several are found at once', async () => {
    arrives(enquiry);
    arrives(enquiryCorrected);
    expect(await run()).toMatchObject({ leads: 1 });
    const [order, ...others] = await orders();
    expect(others).toEqual([]);
    expect(order!.customer.emails).toEqual([{ email: 'nora.nash@home.example', unconfirmed: false }]);
    expect(await timeline(order!.id)).toEqual(['Lead received via Bluven website']);
  });

  it('is one lead however many mailboxes it reaches, and opens a request in the one of after-sales', async () => {
    const support = box(SUPPORT, 'acc_support');
    await connect(await makeUser(['SUPPORT'], 'Sue Support'), support);
    arrives(enquiryUrgent, {}, support);
    // The other copies are sent one after the other. One is also among the sent messages of the mailbox it was sent from.
    arrives(enquiryUrgent);
    arrives(enquiryUrgent, { folderId: 'f_sent' });
    expect(await run(support)).toMatchObject({ leads: 1, stored: 1 });
    expect(await run()).toMatchObject({ leads: 0, stored: 0 });
    const [order, ...others] = await orders();
    expect(others).toEqual([]);
    // After-sales gets it because it is urgent, and finds the customer the lead has just made.
    expect(await db.serviceRequest.findMany({ select: { customerId: true, contactEmail: true } })).toEqual([{ customerId: order!.customer.id, contactEmail: 'nora@home.example' }]);
  });

  it('comes in only from the time the mailbox was connected on', async () => {
    const before = arrives(enquiry, { time: new Date(w.clock.current.getTime() - 3 * 60_000) });
    expect(await run()).toMatchObject({ leads: 0 });
    expect(mail.made(`content:${before.id}`)).toEqual([]);
    expect((await getOwnMailbox(as(w.sam)))!.address).toBe(SAM_MAIL);
  });

  it('stays gone once the data was cleared, and comes in from then on', async () => {
    arrives(enquiry);
    expect(await run()).toMatchObject({ leads: 1 });
    // This one is in the mailbox, but the CRM has not looked at it yet.
    const missed = arrives(enquiryUrgent);
    w.clock.advanceMinutes(1);
    await startOver(w.clock);
    w.clock.advanceMinutes(6);
    expect(await run()).toMatchObject({ leads: 0 });
    expect(mail.made(`content:${missed.id}`)).toEqual([]);
    expect(await orders()).toEqual([]);
    arrives(enquiryCorrected);
    expect(await run()).toMatchObject({ leads: 1 });
    expect(await orders()).toHaveLength(1);
  });

  it('waits while leads from the website are switched off', async () => {
    const { id } = await source('bluven-website');
    await db.leadSource.update({ where: { id }, data: { isActive: false } });
    arrives(enquiry);
    expect(await run()).toMatchObject({ leads: 0 });
    expect(mail.made('content:')).toEqual([]);
    await db.leadSource.update({ where: { id }, data: { isActive: true } });
    expect(await run()).toMatchObject({ leads: 1 });
  });

  it('is believed only when an address of the company sends it', async () => {
    arrives(enquiry, { from: who('somebody@elsewhere.example', 'Bluven Energy') });
    expect(await run()).toMatchObject({ leads: 0 });
    expect(await orders()).toEqual([]);
  });

  it('stays in the mailbox when nobody could be reached by it', async () => {
    arrives({ ...enquiry, html: enquiry.html.replace('>nora@home.example<', '>nora at home<') });
    expect(await run()).toMatchObject({ leads: 0 });
    expect(await orders()).toEqual([]);
    expect(await db.emailAccount.findFirstOrThrow()).toMatchObject({ problemMessages: {} });
  });

  it('is asked for again when the mailbox does not hand it out at first', async () => {
    const message = arrives(enquiry);
    mail.broken[message.id] = 'flaky';
    expect(await run()).toMatchObject({ leads: 0 });
    delete mail.broken[message.id];
    w.clock.advanceMinutes(1);
    expect(await run()).toMatchObject({ leads: 1 });
  });
});
