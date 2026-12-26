// The link for somebody who forgot their password, on its way out: from whose mailbox it goes,
// what the e-mail says, and what is written down when it cannot be sent.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { passwordLinkOwner, requestPasswordReset, resetConfigCache, type PasswordLink } from '@bluven/core';
import { makeUser, resetDb, testDb, type TestUser } from '../../core/test/helpers';
import { MailApiError, internalAddresses, passwordLinkMailbox, placeMessage, sendPasswordLink, type MailApi, type OutgoingMail } from '../src';

const db = testDb();
let ada: TestUser;
let sam: TestUser;
const connectedAt = new Date('2026-12-01T00:00:00Z');

/** Just enough of a mail service to send with. */
class Outbox {
  sent: (OutgoingMail & { account: string })[] = [];
  fail: Error | null = null;
  api = (account: { providerAccountId: string }): MailApi =>
    ({
      send: async (_accountId: string, mail: OutgoingMail) => {
        if (this.fail) throw this.fail;
        this.sent.push({ ...mail, account: account.providerAccountId });
        return { messageId: `sent${this.sent.length}`, messageIdHeader: `link-${this.sent.length}@mail.example` };
      },
    }) as unknown as MailApi;
}
let outbox: Outbox;

const mailbox = (user: TestUser, address: string, more: { supportAddress?: string; needsReconnect?: boolean; connectedAt?: Date } = {}) =>
  db.emailAccount.create({ data: { id: `mbx_${user.id}`, userId: user.id, address, addresses: [address], displayName: '', providerAccountId: `acc_${address}`, refreshTokenEnc: 'x', syncFrom: connectedAt, connectedAt, ...more } });
const linkFor = async (user: TestUser): Promise<PasswordLink> => (await requestPasswordReset(db, { email: user.email }))!;
const send = (link: PasswordLink, language: 'en' | 'zh' = 'en') => sendPasswordLink(db, link, { language, ip: '203.0.113.9', userAgent: 'vitest' }, { apiFor: outbox.api });
const notes = async (user: TestUser) => (await db.auditLog.findMany({ where: { entityId: user.id, action: { startsWith: 'auth.password_link' } }, orderBy: { at: 'asc' } })).map((e) => [e.action, e.summary]);

beforeAll(() => {
  process.env.ZOHO_CLIENT_ID = '1000.CLIENT';
  process.env.ZOHO_CLIENT_SECRET = 'client-secret-for-tests';
  process.env.APP_URL = 'https://crm.bluven.example';
  resetConfigCache();
});

beforeEach(async () => {
  await resetDb();
  ada = await makeUser(['ADMIN'], 'Ada Admin');
  sam = await makeUser(['SALES'], 'Sam Sales');
  outbox = new Outbox();
});

describe('the link for a forgotten password', () => {
  it('goes out from the mailbox of an administrator, and from nobody else’s', async () => {
    expect(await passwordLinkMailbox(db)).toBeNull();
    // Whoever reads the sent folder could use the link: a salesperson's mailbox would hand them every account.
    await mailbox(sam, 'sam@bluven.example');
    const olly = await makeUser(['OPS', 'MANAGER'], 'Olly Ops');
    await mailbox(olly, 'olly@bluven.example');
    expect(await passwordLinkMailbox(db)).toBeNull();

    // No mailbox: nothing is sent, it is written down, and the link that never left is no link.
    const lost = await linkFor(sam);
    expect(await send(lost)).toBe(false);
    expect(outbox.sent).toEqual([]);
    expect(await notes(sam)).toEqual([['auth.password_link_failed', `The link to choose a new password could not be sent to ${sam.email}: No administrator has a mailbox connected to send it from.`]]);
    expect(await passwordLinkOwner(db, lost.token)).toBeNull();

    // An administrator's, but the one after-sales shares, one that has to be connected again, one of somebody who left: none of them.
    const shared = await makeUser(['ADMIN', 'SUPPORT'], 'Sue Support');
    await mailbox(shared, 'support@bluven.example', { supportAddress: 'support@bluven.example' });
    const broken = await makeUser(['ADMIN'], 'Bo Broken');
    await mailbox(broken, 'bo@bluven.example', { needsReconnect: true });
    const left = await makeUser(['ADMIN'], 'Lee Left');
    await mailbox(left, 'lee@bluven.example');
    await db.user.update({ where: { id: left.id }, data: { isActive: false } });
    expect(await passwordLinkMailbox(db)).toBeNull();

    // An administrator's own. Mail for after-sales that is delivered into it under another address does not make it a shared one.
    const second = await makeUser(['ADMIN', 'MANAGER'], 'Mia Manager');
    await mailbox(second, 'mia@bluven.example', { supportAddress: 'help@bluven.example', connectedAt: new Date('2026-12-03T00:00:00Z') });
    expect(await passwordLinkMailbox(db)).toMatchObject({ address: 'mia@bluven.example' });
    // With several, the one that was connected first.
    await mailbox(ada, 'ada@bluven.example', { connectedAt: new Date('2026-12-02T00:00:00Z') });
    expect(await passwordLinkMailbox(db)).toMatchObject({ address: 'ada@bluven.example' });
  });

  it('is an e-mail to the address of the account, in the language of its owner, with a link that works', async () => {
    await mailbox(ada, 'ada@bluven.example');
    const link = await linkFor(sam);
    expect(await send(link)).toBe(true);
    expect(outbox.sent).toHaveLength(1);
    const mail = outbox.sent[0]!;
    expect(mail).toMatchObject({ account: 'acc_ada@bluven.example', from: 'ada@bluven.example', to: [sam.email], cc: [], subject: 'Choose a new password for Bluven CRM', attachments: [] });
    expect(mail.html).toContain('Hello Sam Sales,');
    expect(mail.html).toContain('It works once, for the next 60 minutes.');
    expect(mail.html).toContain('If you did not ask for it, you need not do anything.');
    // What the person clicks is the page of the CRM, and what is in it is their link.
    const href = /<a href="(https:\/\/crm\.bluven\.example\/login\/reset\?token=([A-Za-z0-9_-]{43}))">\1<\/a>/.exec(mail.html);
    expect(href?.[2]).toBe(link.token);
    expect(await passwordLinkOwner(db, href![2]!)).toEqual({ email: sam.email, name: 'Sam Sales' });
    expect(await notes(sam)).toEqual([['auth.password_link', `A link to choose a new password was sent to ${sam.email}, from ada@bluven.example`]]);

    // Somebody who has not chosen a language gets the one they asked in; somebody who has, their own.
    await send(await linkFor(sam), 'zh');
    expect(outbox.sent[1]).toMatchObject({ subject: '为 Bluven CRM 设一个新密码', html: expect.stringContaining('Sam Sales，你好：') });
    expect(outbox.sent[1]!.html).toContain('链接只能用一次，60 分钟内有效。');
    await db.user.update({ where: { id: sam.id }, data: { language: 'zh' } });
    await send(await linkFor(sam), 'en');
    expect(outbox.sent[2]!.subject).toBe('为 Bluven CRM 设一个新密码');

    // A name is text, whatever is in it.
    const odd = await makeUser(['SALES'], '<b>Bo</b> & Co');
    await send(await linkFor(odd));
    expect(outbox.sent[3]!.html).toContain('Hello &lt;b&gt;Bo&lt;/b&gt; &amp; Co,');
    expect(outbox.sent[3]!.html).not.toContain('<b>');
  });

  it('is written down as not sent when the mail service will not take it', async () => {
    await mailbox(ada, 'ada@bluven.example');
    // Trouble that passes: nothing about the mailbox changes.
    outbox.fail = new MailApiError('The mail service could not be reached.', 503, true);
    const first = await linkFor(sam);
    expect(await send(first)).toBe(false);
    expect(await passwordLinkOwner(db, first.token)).toBeNull();
    expect(await passwordLinkMailbox(db)).not.toBeNull();

    // Something unforeseen: the reason is for the server's log, not for the audit log.
    outbox.fail = new Error('socket hang up at 10.0.0.7');
    expect(await send(await linkFor(sam))).toBe(false);

    // Zoho no longer accepts the permission: the mailbox is marked, and its owner is asked to connect again as for any other mail.
    outbox.fail = new MailApiError('Zoho no longer accepts the permission for this mailbox.', 401, false, true);
    expect(await send(await linkFor(sam))).toBe(false);
    expect(await db.emailAccount.findUniqueOrThrow({ where: { userId: ada.id } })).toMatchObject({ needsReconnect: true, lastError: 'Zoho no longer accepts the permission for this mailbox.' });
    expect(await passwordLinkMailbox(db)).toBeNull();

    expect(await notes(sam)).toEqual([
      ['auth.password_link_failed', `The link to choose a new password could not be sent to ${sam.email}: The mail service could not be reached.`],
      ['auth.password_link_failed', `The link to choose a new password could not be sent to ${sam.email}: Something went wrong while sending. The server’s log says what.`],
      ['auth.password_link_failed', `The link to choose a new password could not be sent to ${sam.email}: Zoho no longer accepts the permission for this mailbox.`],
    ]);
    // Three that never left do not use up the three an hour.
    outbox.fail = null;
    await db.emailAccount.update({ where: { userId: ada.id }, data: { needsReconnect: false } });
    expect(await send(await linkFor(sam))).toBe(true);
  });

  it('is not filed with a customer when the mail is read, even when the address is on a customer’s record too', async () => {
    await mailbox(ada, 'ada@bluven.example');
    await mailbox(sam, sam.email);
    const internal = await internalAddresses(db);
    // Somebody tried the CRM out with their own address as the customer's.
    const facts = { byAddress: new Map([[sam.email, [{ customerId: 'cus_test', unconfirmed: false }]]]), threads: new Map() };
    const item = { messageId: '1', folderId: 'f', threadId: null, subject: 'Choose a new password for Bluven CRM', from: { address: 'ada@bluven.example', name: 'Ada Admin' }, to: [{ address: sam.email, name: '' }], cc: [], time: new Date(), hasAttachment: false, summary: '' };
    // The copy in the sender's sent folder, and the message in the mailbox of the person it is for.
    expect(placeMessage(item, { id: 'f', name: 'Sent', kind: 'sent' }, new Set(['ada@bluven.example']), internal, facts)).toBeNull();
    expect(placeMessage(item, { id: 'f', name: 'Inbox', kind: 'inbox' }, new Set([sam.email]), internal, facts)).toBeNull();
  });
});
