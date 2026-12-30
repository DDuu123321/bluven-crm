import { beforeEach, describe, expect, it } from 'vitest';
import { NOTIFICATION_KINDS, ORDER_NEWS_TYPES, REQUEST_NEWS_TYPES, announcedAtStart, confirmFinalPayment, isCustomerNews, jobNewsCounts, markNotificationsRead, notificationKind, notifyUsers, orderNews, parseDateOnly, requestHref, requestNews, systemCtx, toAnnounce, unreadNews } from '../src';
import { as, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;

/** Tells somebody something, a minute after whatever was told before. */
async function tell(userId: string, type: string, title: string, about: { orderId?: string; href?: string; body?: string } = {}): Promise<string> {
  w.clock.advanceMinutes(1);
  await notifyUsers(db, systemCtx(db, 'System', w.clock.now), [userId], { type, title, ...about });
  return (await db.notification.findFirstOrThrow({ where: { userId, title }, orderBy: { createdAt: 'desc' } })).id;
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('what a browser tab announces', () => {
  const ids = (items: { id: string }[]) => items.map((item) => item.id);

  it('is what arrives, not an older notification that only comes into the list of the newest', () => {
    // The tab is opened at two o’clock with more unread than the list holds: it lists the two newest.
    const seen = announcedAtStart('2026-12-26T02:00:00.000Z', ['n3', 'n2']);
    // One of them is read. The list now reaches one that was written days ago.
    expect(ids(toAnnounce([{ id: 'n2', at: '2026-12-26T01:10:00.000Z' }, { id: 'n1', at: '2026-12-20T05:00:00.000Z' }], seen))).toEqual([]);
    // Something arrives.
    const later = [
      { id: 'n4', at: '2026-12-26T02:03:00.000Z' },
      { id: 'n2', at: '2026-12-26T01:10:00.000Z' },
    ];
    expect(ids(toAnnounce(later, seen))).toEqual(['n4']);
    // Once announced, it is not announced again, in this tab or after the page is loaded anew.
    expect(ids(toAnnounce(later, { ...seen, ids: new Set([...seen.ids, 'n4']) }))).toEqual([]);
  });

  it('includes what was written just before the tab was opened and could only be read afterwards', () => {
    const seen = announcedAtStart('2026-12-26T02:00:00.000Z', []);
    // Written twenty seconds before, in a piece of work that was saved a moment after the tab had looked.
    expect(ids(toAnnounce([{ id: 'n5', at: '2026-12-26T01:59:40.000Z' }], seen))).toEqual(['n5']);
    expect(ids(toAnnounce([{ id: 'n0', at: '2026-12-26T01:58:00.000Z' }], seen))).toEqual([]);
  });
});

describe('what counts as news from a customer', () => {
  it('is what a customer did, not what a colleague or the CRM did', () => {
    for (const type of [...ORDER_NEWS_TYPES, ...REQUEST_NEWS_TYPES]) expect([type, isCustomerNews(type)]).toEqual([type, true]);
    for (const type of ['order.assigned', 'handoff.returned', 'support.note', 'support.passed', 'mail.reconnect', 'task.due', 'pool.new_leads', 'deposit.received', 'something.new']) expect([type, isCustomerNews(type)]).toEqual([type, false]);
    // Every one of them is a type the application files under a kind of its own, not under “other”.
    expect(NOTIFICATION_KINDS).toContain('other');
    for (const type of [...ORDER_NEWS_TYPES, ...REQUEST_NEWS_TYPES]) expect([type, notificationKind(type) === 'other']).toEqual([type, false]);
  });
});

describe('what is unread', () => {
  it('is the person’s own, the newest first, with the number of all of it', async () => {
    const first = await tell(w.sam.id, 'order.assigned', 'An order for you', { href: '/orders/x' });
    const second = await tell(w.sam.id, 'mail.received', 'BLU-1: email from Jane Smith', { body: 'A question\nDoes it work in a blackout?', href: '/orders/x?tab=email' });
    const third = await tell(w.sam.id, 'task.due', 'Call back');
    await tell(w.alex.id, 'task.due', 'Somebody else’s');

    const all = await unreadNews(as(w.sam));
    expect(all.unread).toBe(3);
    expect(all.items.map((n) => n.id)).toEqual([third, second, first]);
    expect(all.items[1]).toMatchObject({ type: 'mail.received', title: 'BLU-1: email from Jane Smith', body: 'A question\nDoes it work in a blackout?', href: '/orders/x?tab=email', orderId: null });

    // Only as many as asked for are handed over; the number still counts them all.
    const two = await unreadNews(as(w.sam), 2);
    expect(two).toMatchObject({ unread: 3 });
    expect(two.items.map((n) => n.id)).toEqual([third, second]);

    // What has been read is gone from it. Nobody reads somebody else's.
    await markNotificationsRead(as(w.sam), [second]);
    await markNotificationsRead(as(w.alex), [third]);
    expect((await unreadNews(as(w.sam))).items.map((n) => n.id)).toEqual([third, first]);
    await markNotificationsRead(as(w.sam), 'all');
    expect(await unreadNews(as(w.sam))).toEqual({ unread: 0, items: [] });
    expect((await unreadNews(as(w.alex))).unread).toBe(1);
  });

  it('is asked for by a person, not by the CRM itself', async () => {
    await expect(unreadNews(systemCtx(db))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(orderNews(systemCtx(db), ['x'])).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('the mark on an order whose customer was heard from', () => {
  it('is there for whoever was told and has not looked, and says what came last', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const other = await orderAt(w, 'OPENED', { externalId: 'other', firstName: 'Omar', lastName: 'Other', email: 'omar@example.com', phone: '0400 999 888', address: '1 Else St' });
    expect(await orderNews(as(w.sam), [orderId, other.orderId])).toEqual(new Map());
    expect(await orderNews(as(w.sam), [])).toEqual(new Map());

    const mail = await tell(w.sam.id, 'mail.received', 'BLU-1: email from Jane Smith', { orderId, body: 'A question' });
    // What a colleague did on the order is not news from the customer, and neither is what was said to somebody else.
    await tell(w.sam.id, 'handoff.returned', 'Operations returned BLU-1', { orderId });
    await tell(w.alex.id, 'mail.received', 'BLU-1: email from Jane Smith', { orderId });
    const signed = await tell(w.sam.id, 'pylon.signed', 'BLU-1: Jane Smith signed the proposal', { orderId, body: 'In Pylon' });

    const news = await orderNews(as(w.sam), [orderId, other.orderId]);
    expect([...news.keys()]).toEqual([orderId]);
    expect(news.get(orderId)).toEqual({ ids: [signed, mail], title: 'BLU-1: Jane Smith signed the proposal', body: 'In Pylon', at: w.clock.current, mail: 1 });
    // An order that was not asked about is not answered for.
    expect(await orderNews(as(w.sam), [other.orderId])).toEqual(new Map());
    expect([...(await orderNews(as(w.alex), [orderId])).keys()]).toEqual([orderId]);
    expect(await orderNews(as(w.manager), [orderId])).toEqual(new Map());

    // Looking at the newest leaves the older one, and looking at both takes the mark away.
    await markNotificationsRead(as(w.sam), [signed]);
    expect((await orderNews(as(w.sam), [orderId])).get(orderId)).toMatchObject({ ids: [mail], title: 'BLU-1: email from Jane Smith', mail: 1 });
    await markNotificationsRead(as(w.sam), [mail]);
    expect(await orderNews(as(w.sam), [orderId])).toEqual(new Map());
    // What colleagues did is still unread: it was never the customer's, and looking at the order does not read it.
    expect((await unreadNews(as(w.sam))).items.map((n) => n.type)).toEqual(['handoff.returned', 'order.assigned', 'order.assigned']);
  });

  it('tells a request from the order it is about', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const onRequest = await tell(w.ops.id, 'support.message', 'SR-1: Jane Smith wrote again', { orderId, href: requestHref('req_one') });
    await tell(w.ops.id, 'support.note', 'SR-1: a note from Morgan', { orderId, href: requestHref('req_one') });
    await tell(w.ops.id, 'support.new', 'SR-2: a new request', { href: requestHref('req_two') });

    const news = await requestNews(as(w.ops), ['req_one', 'req_three']);
    expect([...news.keys()]).toEqual(['req_one']);
    expect(news.get('req_one')).toMatchObject({ ids: [onRequest], title: 'SR-1: Jane Smith wrote again', mail: 0 });
    expect(await requestNews(as(w.ops), [])).toEqual(new Map());
    expect(await requestNews(as(w.sam), ['req_one'])).toEqual(new Map());
    // The order itself was not written to.
    expect(await orderNews(as(w.ops), [orderId])).toEqual(new Map());
  });

  it('is counted for each list of jobs operations keeps', async () => {
    const arranged = await orderAt(w, 'ACCEPTED');
    const second = await orderAt(w, 'ACCEPTED', { externalId: 'second', firstName: 'Omar', lastName: 'Other', email: 'omar@example.com', phone: '0400 999 888', address: '1 Else St' });
    const installed = await orderAt(w, 'INSTALLED', { externalId: 'third', firstName: 'Ines', lastName: 'Installed', email: 'ines@example.com', phone: '0400 777 666', address: '2 Done St' });
    const closed = await orderAt(w, 'INSTALLED', { externalId: 'fourth', firstName: 'Carl', lastName: 'Closed', email: 'carl@example.com', phone: '0400 555 444', address: '3 Paid St' });
    await confirmFinalPayment(as(w.ops, w.clock), { orderId: closed.orderId, receivedOn: parseDateOnly('2026-11-10')!, amountCents: 810_000, note: '' });
    const notPushed = await orderAt(w, 'OPENED', { externalId: 'fifth', firstName: 'Nora', lastName: 'New', email: 'nora@example.com', phone: '0400 333 222', address: '4 Early St' });
    expect(await jobNewsCounts(as(w.ops))).toEqual({ inProgress: 0, installed: 0, closed: 0 });

    // Two messages on one job are one job that was heard from.
    await tell(w.ops.id, 'mail.received', 'One', { orderId: arranged.orderId });
    const again = await tell(w.ops.id, 'mail.received', 'Two', { orderId: arranged.orderId });
    await tell(w.ops.id, 'mail.received', 'Three', { orderId: second.orderId });
    await tell(w.ops.id, 'mail.received', 'Four', { orderId: closed.orderId });
    // Not a job of operations', and not news from a customer.
    await tell(w.ops.id, 'mail.received', 'Five', { orderId: notPushed.orderId });
    await tell(w.ops.id, 'handoff.pushed', 'Six', { orderId: installed.orderId });
    expect(await jobNewsCounts(as(w.ops))).toEqual({ inProgress: 2, installed: 0, closed: 1 });
    expect(await jobNewsCounts(as(w.manager))).toEqual({ inProgress: 0, installed: 0, closed: 0 });

    await tell(w.ops.id, 'mail.received', 'Seven', { orderId: installed.orderId });
    await markNotificationsRead(as(w.ops), [again]);
    expect(await jobNewsCounts(as(w.ops))).toEqual({ inProgress: 2, installed: 1, closed: 1 });
    await markNotificationsRead(as(w.ops), 'all');
    expect(await jobNewsCounts(as(w.ops))).toEqual({ inProgress: 0, installed: 0, closed: 0 });
  });
});
