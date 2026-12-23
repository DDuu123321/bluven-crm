// Operations after acceptance: the reminders that follow a finished job, the rebate, the list of
// electricians, the e-mails that go to the customer by themselves, the lists operations and
// finance work from, and who keeps the list of lead sources.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_OPERATIONS_SETTINGS,
  acceptHandoff,
  addOpsNote,
  askForBalance,
  changeDocumentType,
  confirmFinalPayment,
  confirmInstallDate,
  createInstaller,
  createLeadOrigin,
  deleteDocument,
  finalPaymentsDueCount,
  getOperationsSettings,
  getOperationsView,
  getOrderDocuments,
  getOrderTimeline,
  listFinalPayments,
  listInstallers,
  listNotices,
  listOpsJobs,
  markJobDone,
  openDocument,
  openJob,
  opsJobCounts,
  parseDateOnly,
  retryNotice,
  returnHandoff,
  runOperationsReminders,
  sendScheduleNotice,
  setHasRebate,
  setRebateApplied,
  setRebateReceived,
  systemCtx,
  updateInstaller,
  updateLeadOrigin,
  updateOperationsSettings,
  uploadDocument,
  updateOpsJob,
  type OperationsSettings,
  type OpsJobInput,
} from '../src';
import { as, docType, goodsFromStock, leadOrigin, makeUser, pdf, resetDb, stream, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
const remind = () => runOperationsReminders(systemCtx(db, 'System', w.clock.now));
const count = (userId: string, type: string) => db.notification.count({ where: { userId, type } });
const at = (iso: string) => {
  w.clock.current = new Date(iso);
};
const second = { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' };
/** An electrician on the list, for the jobs that have one. */
let joe: string;
const booked = (orderId: string): OpsJobInput => ({ orderId, caStatus: 'APPROVED', caReference: '', stcPlatform: 'formbay', stcReference: '', installerId: joe, installDate: parseDateOnly('2026-12-12'), deliveryMode: 'PICKUP', deliveryEta: null });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  joe = (await createInstaller(as(w.ops, w.clock), { name: 'Joe Volt' })).id;
});

describe('after a job is done', () => {
  it('reminds operations about the rebate after two working days, that the balance has not been asked for after five, and that it has not come in five after it was asked for', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    // Thursday 19 November 2026, 10 am in Sydney.
    at('2026-11-18T23:00:00Z');
    await markJobDone(as(w.ops, w.clock), { orderId });
    // The thank-you does not ask for money. The managers are told; what operations has done is not the salesperson's to follow.
    expect((await listNotices(db, orderId))[0]).toMatchObject({ kind: 'JOB_DONE', kindLabel: 'Thank you', body: expect.stringContaining('As soon as the certificate of compliance is ready, Sam Sales will send it to you') });
    expect((await listNotices(db, orderId))[0]!.body).not.toContain('working days');
    expect(await count(w.manager.id, 'ops.job_done')).toBe(1);
    expect(await count(w.sam.id, 'ops.job_done')).toBe(0);

    // Friday is one working day, and the weekend adds none.
    at('2026-11-21T23:00:00Z'); // Sunday
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 0 });
    // Monday is the second.
    at('2026-11-22T23:00:00Z');
    expect(await remind()).toEqual({ rebateReminders: 1, balanceReminders: 0 });
    expect(await count(w.ops.id, 'ops.rebate_due')).toBe(1);
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 0 });

    // Nothing has been asked for, so nothing is due. Without the certificate nothing can be asked for either.
    const view = (await getOperationsView(as(w.ops, w.clock), orderId))!;
    expect(view.balance).toMatchObject({ certificateOnFile: false, askedAt: null, dueOn: null, overdue: false });
    expect(view.rebate).toMatchObject({ dueOn: parseDateOnly('2026-11-23'), overdue: true });
    // The same stands on the list of things to do, what is late first.
    expect(view.todo.map((i) => `${i.state} ${i.key}`)).toEqual(expect.arrayContaining(['URGENT rebate', 'NOW certificate', 'NOW cost']));
    expect(view.todo.find((i) => i.key === 'rebate')).toMatchObject({ title: 'Apply for the rebate', detail: 'By 23 Nov 2026' });
    await expect(askForBalance(as(w.ops, w.clock), { orderId })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('File the certificate of compliance first') });
    at('2026-11-24T23:00:00Z'); // Wednesday
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 0 });
    at('2026-11-25T23:00:00Z'); // Thursday: five working days after the job was done
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 1 });
    const notAsked = await db.notification.findFirstOrThrow({ where: { userId: w.ops.id, type: 'ops.balance_due' } });
    expect(notAsked).toMatchObject({ title: 'BLV-2026-00001: the balance has not been asked for', body: expect.stringContaining('File the certificate of compliance, then ask for the balance.'), href: `/ops/orders/${orderId}#after` });
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 0 });

    // Friday 27 November: the certificate is filed, and operations asks for the balance. It is the salesperson who asks the customer.
    at('2026-11-26T23:00:00Z');
    await uploadDocument(as(w.ops, w.clock), { orderId, typeId: (await docType('compliance_certificate')).id, fileName: 'certificate.pdf', body: stream(pdf('certificate')) });
    await expect(askForBalance(as(w.sam, w.clock), { orderId })).rejects.toMatchObject({ code: 'forbidden' });
    await askForBalance(as(w.ops, w.clock), { orderId });
    expect(await db.task.findFirstOrThrow({ where: { orderId, kind: 'BALANCE' } })).toMatchObject({ assigneeId: w.sam.id, status: 'OPEN', title: 'Ask the customer for the balance' });
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.sam.id, type: 'ops.balance_chase' } })).toMatchObject({ body: expect.stringContaining('the certificate of compliance is on file. Pass it on to the customer') });
    expect(await db.activity.count({ where: { orderId, summary: 'Balance asked for: sales to collect it from the customer' } })).toBe(1);
    // The customer has five working days from that Friday: Friday 4 December.
    expect((await getOperationsView(as(w.ops, w.clock), orderId))!.balance).toMatchObject({ certificateOnFile: true, dueOn: parseDateOnly('2026-12-04'), overdue: false });
    at('2026-12-02T23:00:00Z'); // Thursday
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 0 });
    at('2026-12-03T23:00:00Z'); // Friday
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 1 });
    const late = await db.notification.findFirstOrThrow({ where: { userId: w.ops.id, type: 'ops.balance_due', title: 'BLV-2026-00001: the balance was due' } });
    expect(late.body).toContain('Sales was asked to collect it from Jane Smith on 27 Nov 2026');
    expect(late.body).toContain('ask sales again');
    expect((await getOperationsView(as(w.ops, w.clock), orderId))!.balance.overdue).toBe(true);
    // The clock tells operations, not the salesperson: they do not see the account.
    expect(await db.notification.count({ where: { userId: w.sam.id, type: 'ops.balance_due' } })).toBe(0);
    at('2026-12-20T23:00:00Z');
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 0 });

    // Still nothing: once the salesperson has done what they were asked, operations asks again, and the days start afresh.
    await expect(askForBalance(as(w.ops, w.clock), { orderId })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('already has an open task') });
    await db.task.updateMany({ where: { orderId, kind: 'BALANCE' }, data: { status: 'DONE' } });
    await askForBalance(as(w.ops, w.clock), { orderId, note: 'Nothing in the account as of this morning.' });
    expect(await db.activity.count({ where: { orderId, summary: 'Sales asked again to collect the balance' } })).toBe(1);
    expect((await getOperationsView(as(w.ops, w.clock), orderId))!.balance).toMatchObject({ dueOn: parseDateOnly('2026-12-28'), overdue: false });
    at('2026-12-27T23:00:00Z'); // Monday 28 December
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 1 });
  });

  it('says nothing about what is already done', async () => {
    const a = await orderAt(w, 'ACCEPTED');
    const b = await orderAt(w, 'ACCEPTED', second);
    at('2026-11-18T23:00:00Z');
    const ops = as(w.ops, w.clock);
    await markJobDone(ops, { orderId: a.orderId });
    await markJobDone(ops, { orderId: b.orderId });
    // The rebate of the first is applied for the same day; the balance of the second comes in the next.
    await setRebateApplied(ops, { orderId: a.orderId, applied: true });
    at('2026-11-19T23:00:00Z');
    await confirmFinalPayment(as(w.ops, w.clock), { orderId: b.orderId });
    at('2026-12-05T23:00:00Z');
    // One balance reminder (the first job: nobody has asked for it), one rebate reminder (the second, closed as it is: the rebate is still owed).
    expect(await remind()).toEqual({ rebateReminders: 1, balanceReminders: 1 });
    expect((await db.opsJob.findUniqueOrThrow({ where: { orderId: a.orderId } })).rebateRemindedAt).toBeNull();
    expect((await db.opsJob.findUniqueOrThrow({ where: { orderId: b.orderId } })).rebateRemindedAt).not.toBeNull();
    // Taking the tick back does not bring an old reminder back.
    await setRebateApplied(as(w.ops, w.clock), { orderId: b.orderId, applied: true });
    await setRebateApplied(as(w.ops, w.clock), { orderId: b.orderId, applied: false });
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 0 });
  });

  it('follows the number of days an admin sets, in the reminders and in the e-mail', async () => {
    const admin = await makeUser(['ADMIN']);
    const settings = await getOperationsSettings(db);
    expect(settings).toEqual(DEFAULT_OPERATIONS_SETTINGS);
    await expect(updateOperationsSettings(as(w.manager), settings)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(updateOperationsSettings(as(admin), { ...settings, balanceDays: 0, rebateReminderDays: 1.5 })).rejects.toMatchObject({ fieldErrors: { balanceDays: expect.any(String), rebateReminderDays: expect.any(String) } });
    const thanks = { ...settings.notices.JOB_DONE, body: 'Hi {{first_name}}, once we ask for it, the balance is due within {{balance_days}} working days.' };
    await updateOperationsSettings(as(admin), { ...settings, balanceDays: 3, rebateReminderDays: 1, notices: { ...settings.notices, JOB_DONE: thanks } });

    const { orderId } = await orderAt(w, 'ACCEPTED');
    at('2026-11-18T23:00:00Z'); // Thursday
    await markJobDone(as(w.ops, w.clock), { orderId });
    expect((await listNotices(db, orderId))[0]!.body).toContain('within 3 working days');
    at('2026-11-19T23:00:00Z'); // Friday
    expect(await remind()).toEqual({ rebateReminders: 1, balanceReminders: 0 });
    at('2026-11-23T23:00:00Z'); // Tuesday: the third working day
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 1 });
  });
});

describe('the rebate', () => {
  it('is skipped altogether on a job that comes without one', async () => {
    const { orderId } = await orderAt(w, 'READY');
    const sam = as(w.sam, w.clock);
    // Sales said "with a rebate" and corrects that before the push.
    await setHasRebate(sam, { orderId, hasRebate: false });
    const { pushOrder } = await import('../src');
    await pushOrder(sam, { orderId });
    // Pushed, the hand-over is no longer the salesperson's to change. Operations can, once it is with them.
    await expect(setHasRebate(sam, { orderId, hasRebate: true })).rejects.toMatchObject({ code: 'conflict' });
    await expect(setHasRebate(as(w.alex, w.clock), { orderId, hasRebate: true })).rejects.toMatchObject({ code: 'not_found' });
    await expect(setHasRebate(as(w.fin, w.clock), { orderId, hasRebate: true })).rejects.toMatchObject({ code: 'not_found' });
    const ops = as(w.ops, w.clock);
    await acceptHandoff(ops, { orderId, depositReceived: true });
    at('2026-11-18T23:00:00Z'); // Thursday
    await markJobDone(as(w.ops, w.clock), { orderId });

    const view = (await getOperationsView(as(w.ops, w.clock), orderId))!;
    expect(view.rebate).toMatchObject({ applies: false, appliedAt: null, dueOn: null, overdue: false });
    await expect(setRebateApplied(as(w.ops, w.clock), { orderId, applied: true })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('without a rebate') });
    // No reminder to apply for something there is nothing to apply for; the one about the balance comes as always.
    at('2026-12-20T23:00:00Z');
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 1 });
    expect(await count(w.ops.id, 'ops.rebate_due')).toBe(0);
    expect((await listOpsJobs(as(w.ops, w.clock), 'INSTALLED'))[0]).toMatchObject({ rebateApplies: false, rebateApplied: false, rebateOverdue: false });

    // It turns out there is one after all: operations says so, and the step is back.
    await setHasRebate(as(w.ops, w.clock), { orderId, hasRebate: true });
    expect(await db.activity.count({ where: { orderId, summary: 'Rebate changed: the job comes with a rebate' } })).toBe(1);
    expect((await getOperationsView(as(w.ops, w.clock), orderId))!.rebate).toMatchObject({ applies: true, overdue: true });
    expect(await remind()).toEqual({ rebateReminders: 1, balanceReminders: 0 });
    await setRebateApplied(as(w.ops, w.clock), { orderId, applied: true, amountCents: 150_000, method: 'STANDARD' });
    await setRebateReceived(as(w.ops, w.clock), { orderId, received: true });
    // Taking the application back takes the arrival with it, and keeps what was noted.
    await setRebateApplied(as(w.ops, w.clock), { orderId, applied: false });
    expect(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).toMatchObject({ rebateAppliedAt: null, rebateReceivedAt: null, rebateAmountCents: 150_000, rebateMethod: 'STANDARD' });
  });

  it('is treated as there on an order from before the question was asked', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await db.order.update({ where: { id: orderId }, data: { hasRebate: null } });
    at('2026-11-18T23:00:00Z');
    await markJobDone(as(w.ops, w.clock), { orderId });
    at('2026-11-22T23:00:00Z');
    expect((await getOperationsView(as(w.ops, w.clock), orderId))!.rebate).toMatchObject({ applies: true, overdue: true });
    expect(await remind()).toEqual({ rebateReminders: 1, balanceReminders: 0 });
    await setRebateApplied(as(w.ops, w.clock), { orderId, applied: true });
  });

  it('does not keep looking at jobs no reminder can be due for', async () => {
    const paid = await orderAt(w, 'ACCEPTED');
    at('2026-11-18T23:00:00Z');
    await markJobDone(as(w.ops, w.clock), { orderId: paid.orderId });
    await setRebateApplied(as(w.ops, w.clock), { orderId: paid.orderId, applied: true });
    // Paid the next day: the balance was never overdue, and the job is closed.
    at('2026-11-19T23:00:00Z');
    await confirmFinalPayment(as(w.ops, w.clock), { orderId: paid.orderId });
    at('2026-12-20T23:00:00Z');
    expect(await remind()).toEqual({ rebateReminders: 0, balanceReminders: 0 });
    expect(await db.opsJob.findUniqueOrThrow({ where: { orderId: paid.orderId } })).toMatchObject({ rebateRemindedAt: null, balanceRemindedAt: null });
  });
});

describe('the list of electricians', () => {
  it('is kept by operations: a name is on it once, and one who is switched off stays on the jobs that have them', async () => {
    const ops = as(w.ops, w.clock);
    await expect(createInstaller(as(w.manager, w.clock), { name: 'Someone' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(createInstaller(ops, { name: '  ' })).rejects.toMatchObject({ fieldErrors: { name: expect.any(String) } });
    await expect(createInstaller(ops, { name: 'joe  volt' })).rejects.toMatchObject({ fieldErrors: { name: 'Already on the list.' } });
    // Only the name is needed. A contact and a licence number can be kept with it.
    const sue = await createInstaller(ops, { name: ' Sue  Spark ', contact: '0400 111 222', licence: 'EC 777' });
    expect(await listInstallers(db)).toEqual([
      { id: joe, name: 'Joe Volt', contact: '', licence: '', isActive: true, jobs: 0 },
      { id: sue.id, name: 'Sue Spark', contact: '0400 111 222', licence: 'EC 777', isActive: true, jobs: 0 },
    ]);

    const { orderId } = await orderAt(w, 'ACCEPTED');
    await goodsFromStock(orderId);
    await updateOpsJob(ops, booked(orderId));
    expect((await getOperationsView(ops, orderId))!.items.find((i) => i.key === 'installer')).toMatchObject({ done: true, detail: 'Joe Volt' });
    expect((await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Operations updated the job' } })).body).toContain('Installer: Joe Volt');

    // Switched off: no longer a choice for another job, still on this one, and this one can still be saved.
    await expect(updateInstaller(as(w.sam, w.clock), { installerId: joe, name: 'Joe Volt', isActive: false })).rejects.toMatchObject({ code: 'forbidden' });
    await updateInstaller(ops, { installerId: joe, name: 'Joe Volt', contact: 'joe@example.com', isActive: false });
    expect((await listInstallers(db)).map((i) => i.name)).toEqual(['Sue Spark']);
    expect((await listInstallers(db, { all: true })).find((i) => i.id === joe)).toMatchObject({ isActive: false, jobs: 1, contact: 'joe@example.com' });
    await updateOpsJob(ops, { ...booked(orderId), caReference: 'AUS-2' });
    const other = await orderAt(w, 'ACCEPTED', second);
    await goodsFromStock(other.orderId);
    await expect(updateOpsJob(ops, booked(other.orderId))).rejects.toMatchObject({ fieldErrors: { installerId: 'Choose an electrician from the list.' } });
    await expect(createInstaller(ops, { name: 'Joe Volt' })).rejects.toMatchObject({ fieldErrors: { name: expect.stringContaining('switched off') } });
    // A change of electrician reads by name in the history.
    await updateOpsJob(ops, { ...booked(orderId), caReference: 'AUS-2', installerId: sue.id });
    expect((await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Operations updated the job' }, orderBy: { id: 'desc' } })).body).toBe('Installer: Sue Spark');
    await updateInstaller(ops, { installerId: sue.id, name: 'Sue Sparks', isActive: true });
    await expect(updateInstaller(ops, { installerId: sue.id, name: 'JOE VOLT', isActive: true })).rejects.toMatchObject({ fieldErrors: { name: expect.any(String) } });
    expect(await db.auditLog.count({ where: { action: { startsWith: 'installer.' } } })).toBe(4);
  });
});

describe('the certificate of compliance', () => {
  it('has a folder of its own, and the salesperson is told when operations files it', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    const certificate = await docType('compliance_certificate');
    const ops = as(w.ops, w.clock);
    // Other paperwork says nothing to anybody.
    await uploadDocument(ops, { orderId, typeId: (await docType('approvals')).id, fileName: 'approval.pdf', body: stream(pdf('approval')) });
    expect(await count(w.sam.id, 'ops.certificate')).toBe(0);
    await uploadDocument(ops, { orderId, typeId: certificate.id, fileName: 'certificate.pdf', body: stream(pdf('certificate')) });
    const note = await db.notification.findFirstOrThrow({ where: { userId: w.sam.id, type: 'ops.certificate' } });
    expect(note).toMatchObject({ title: 'BLV-2026-00001: the certificate of compliance is on file', href: `/orders/${orderId}?tab=documents#type-compliance_certificate`, emailStatus: 'PENDING' });
    expect(note.body).toContain('certificate.pdf');
    // Only the salesperson of the order: it is theirs to pass on.
    expect(await db.notification.count({ where: { type: 'ops.certificate' } })).toBe(1);
  });
});

describe('the e-mails to the customer', () => {
  const text = (over: Partial<OperationsSettings['notices']['WELCOME']> = {}) => ({ ...DEFAULT_OPERATIONS_SETTINGS.notices.WELCOME, ...over });

  it('are written from texts an admin keeps, with fields that are checked when the text is saved', async () => {
    const admin = await makeUser(['ADMIN']);
    const base = await getOperationsSettings(db);
    const withWelcome = (welcome: OperationsSettings['notices']['WELCOME']): OperationsSettings => ({ ...base, notices: { ...base.notices, WELCOME: welcome } });
    await expect(updateOperationsSettings(as(admin), withWelcome(text({ subject: ' ', body: '' })))).rejects.toMatchObject({ fieldErrors: { 'WELCOME.subject': expect.any(String), 'WELCOME.body': expect.any(String) } });
    // A field nobody fills in would reach the customer in its braces.
    await expect(updateOperationsSettings(as(admin), withWelcome(text({ body: 'Hi {{firstname}}' })))).rejects.toMatchObject({ fieldErrors: { 'WELCOME.body': expect.stringContaining('{{firstname}}') } });
    await expect(updateOperationsSettings(as(admin), withWelcome(text({ subject: 'Hello {{constructor}}' })))).rejects.toMatchObject({ fieldErrors: { 'WELCOME.subject': expect.any(String) } });
    await updateOperationsSettings(as(admin), withWelcome(text({ subject: 'Welcome, {{first_name}}', body: 'Hi {{full_name}},\r\n\r\nYour order {{order_no}} at {{address}} is with us. {{salesperson}} says hello.' })));

    const { orderId } = await orderAt(w, 'ACCEPTED');
    const [welcome] = await listNotices(db, orderId);
    expect(welcome).toMatchObject({ kind: 'WELCOME', status: 'PENDING', toAddress: 'jane@example.com', subject: 'Welcome, Jane' });
    expect(welcome!.body).toBe('Hi Jane Smith,\n\nYour order BLV-2026-00001 at 12 Sample St, Parramatta NSW 2150 is with us. Sam Sales says hello.');
    expect(await db.auditLog.count({ where: { action: 'settings.update', entityId: 'operations' } })).toBe(1);
  });

  it('welcome a customer with the text of their state, where an admin has written one', async () => {
    const admin = await makeUser(['ADMIN']);
    const base = await getOperationsSettings(db);
    expect(base.welcomeByState).toEqual({});
    const withStates = (welcomeByState: OperationsSettings['welcomeByState']): OperationsSettings => ({ ...base, welcomeByState });
    // Half a text is refused, and so is a field nobody fills in.
    await expect(updateOperationsSettings(as(admin), withStates({ VIC: { subject: 'Welcome', body: ' ' } }))).rejects.toMatchObject({ fieldErrors: { 'WELCOME.VIC.body': expect.any(String) } });
    await expect(updateOperationsSettings(as(admin), withStates({ VIC: { subject: '', body: 'Hi' } }))).rejects.toMatchObject({ fieldErrors: { 'WELCOME.VIC.subject': expect.any(String) } });
    await expect(updateOperationsSettings(as(admin), withStates({ VIC: { subject: 'Welcome', body: 'Hi {{nickname}}' } }))).rejects.toMatchObject({ fieldErrors: { 'WELCOME.VIC.body': expect.stringContaining('{{nickname}}') } });
    const saved = await updateOperationsSettings(as(admin), withStates({ VIC: { subject: 'Welcome to Bluven in Victoria', body: 'Hi {{first_name}},\r\n\r\nYour order {{order_no}} in Victoria is with us.' }, QLD: { subject: '', body: '' } }));
    expect(saved.welcomeByState).toEqual({ VIC: { subject: 'Welcome to Bluven in Victoria', body: 'Hi {{first_name}},\n\nYour order {{order_no}} in Victoria is with us.' } });

    // New South Wales has no text of its own: the general one goes out.
    const nsw = await orderAt(w, 'ACCEPTED');
    expect((await listNotices(db, nsw.orderId))[0]).toMatchObject({ kind: 'WELCOME', subject: 'Welcome to Bluven: your order BLV-2026-00001' });
    const vic = await orderAt(w, 'ACCEPTED', { ...second, suburb: 'Geelong', state: 'VIC', postcode: '3220' });
    const [welcome] = await listNotices(db, vic.orderId);
    expect(welcome).toMatchObject({ kind: 'WELCOME', status: 'PENDING', subject: 'Welcome to Bluven in Victoria', body: 'Hi Jane,\n\nYour order BLV-2026-00002 in Victoria is with us.' });

    // Clearing the text brings the general one back. Switching the welcome off switches it off everywhere.
    await updateOperationsSettings(as(admin), { ...saved, notices: { ...saved.notices, WELCOME: text({ enabled: false }) } });
    const third = await orderAt(w, 'ACCEPTED', { phone: '0400 555 777', email: 'third@example.com', address: '3 Other Rd', suburb: 'Geelong', state: 'VIC', postcode: '3220' });
    expect(await listNotices(db, third.orderId)).toEqual([]);
  });

  it('do not go out when they are switched off', async () => {
    const admin = await makeUser(['ADMIN']);
    const base = await getOperationsSettings(db);
    await updateOperationsSettings(as(admin), { ...base, notices: { ...base.notices, WELCOME: text({ enabled: false }), SCHEDULE: { ...base.notices.SCHEDULE, enabled: false } } });
    const { orderId } = await orderAt(w, 'ACCEPTED');
    expect(await listNotices(db, orderId)).toEqual([]);
    await goodsFromStock(orderId);
    await updateOpsJob(as(w.ops, w.clock), booked(orderId));
    await expect(sendScheduleNotice(as(w.ops, w.clock), { orderId })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('switched off') });
    // The thank-you is still on.
    await markJobDone(as(w.ops, w.clock), { orderId });
    expect((await listNotices(db, orderId)).map((n) => n.kind)).toEqual(['JOB_DONE']);
  });

  it('go once per order: a job that came back and was accepted again is not welcomed twice', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const ops = as(w.ops, w.clock);
    // Accepted, and then it turns out that only the salesperson can sort something out.
    await returnHandoff(ops, { orderId, reason: 'The customer wants to change the system and will only talk to Sam.' });
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({ stage: 'RETURNED', returnCount: 1 });
    // It came back after it had been accepted: that is not a refusal, and the submission says so.
    expect(await db.handoffPackage.findFirstOrThrow({ where: { orderId, decision: 'RETURNED' } })).toMatchObject({ acceptedAt: expect.any(Date) });
    expect(await db.task.findFirstOrThrow({ where: { orderId, kind: 'RETURNED' } })).toMatchObject({ title: 'Returned by operations: sort it out and push again' });
    // What operations had arranged is not lost while the order is with sales.
    const { pushOrder } = await import('../src');
    await pushOrder(as(w.sam, w.clock), { orderId });
    await acceptHandoff(ops, { orderId, depositReceived: true });
    expect(await db.opsJob.count({ where: { orderId } })).toBe(1);
    expect((await listNotices(db, orderId)).map((n) => n.kind)).toEqual(['WELCOME']);
    // The deposit was confirmed the first time and stays that way.
    expect(await db.auditLog.count({ where: { orderId, action: 'deposit.confirm' } })).toBe(1);
    expect(await db.notification.count({ where: { userId: w.fin.id, type: 'deposit.received' } })).toBe(1);
  });

  it('are held back, with the reason, for a customer who has no address to write to', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    await db.customerEmail.deleteMany({ where: { customerId: order.customerId } });
    await acceptHandoff(as(w.ops, w.clock), { orderId, depositReceived: true });
    const [welcome] = await listNotices(db, orderId);
    expect(welcome).toMatchObject({ status: 'SKIPPED', toAddress: '', note: expect.stringContaining('no e-mail address on record') });
    await expect(retryNotice(as(w.ops, w.clock), { noticeId: welcome!.id })).rejects.toMatchObject({ code: 'conflict' });
    // Once there is one, the same e-mail can go out after all.
    await db.customerEmail.create({ data: { id: 'cem_test', customerId: order.customerId, email: 'jane.new@example.com', isPrimary: true } });
    await db.emailAccount.create({ data: { id: 'mbx_ops', userId: w.ops.id, address: 'olly@bluven.example', addresses: ['olly@bluven.example'], displayName: '', providerAccountId: 'acc', refreshTokenEnc: 'x', syncFrom: w.clock.current } });
    await retryNotice(as(w.ops, w.clock), { noticeId: welcome!.id });
    expect((await listNotices(db, orderId))[0]).toMatchObject({ status: 'PENDING', toAddress: 'jane.new@example.com' });
    await expect(retryNotice(as(w.ops, w.clock), { noticeId: welcome!.id })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('already waiting') });
  });
});

describe('the lists operations and finance work from', () => {
  it('show each job in its stage, with what is still open and what is overdue', async () => {
    const arranging = await orderAt(w, 'ACCEPTED');
    const waiting = await orderAt(w, 'ACCEPTED', second);
    const ops = as(w.ops, w.clock);
    await goodsFromStock(waiting.orderId);
    await updateOpsJob(ops, booked(waiting.orderId));
    await confirmInstallDate(ops, { orderId: waiting.orderId, confirmed: true });
    await orderAt(w, 'PUSHED', { phone: '0400 555 777', email: 'third@example.com', address: '3 Other Rd' });

    let jobs = await listOpsJobs(ops, 'IN_PROGRESS');
    // The one with a date comes first; the one nobody has booked yet is at the end.
    expect(jobs.map((j) => j.orderId)).toEqual([waiting.orderId, arranging.orderId]);
    expect(jobs[0]).toMatchObject({ customerName: 'Jane Smith', salesperson: 'Sam Sales', itemsDone: 6, itemsTotal: 6, openItems: [], installDate: parseDateOnly('2026-12-12') });
    expect(jobs[1]).toMatchObject({ itemsDone: 0, openItems: ['Connection approval', 'Job assigned for the certificates', 'Installer', 'Installation date', 'Delivery', 'Goods'] });
    expect(await opsJobCounts(db)).toEqual({ inProgress: 2, installed: 0 });
    await expect(listOpsJobs(as(w.sam, w.clock), 'IN_PROGRESS')).rejects.toMatchObject({ code: 'forbidden' });

    at('2026-11-18T23:00:00Z');
    await markJobDone(as(w.ops, w.clock), { orderId: waiting.orderId });
    // Installed, and nothing asked for yet: there is no certificate.
    expect((await listOpsJobs(as(w.ops, w.clock), 'INSTALLED'))[0]).toMatchObject({ certificateOnFile: false, balanceAskedAt: null, balanceDueOn: null, balanceOverdue: false });
    expect((await listFinalPayments(as(w.fin, w.clock), 'DUE'))[0]).toMatchObject({ askedAt: null, balanceDueOn: null, overdue: false });
    await uploadDocument(as(w.ops, w.clock), { orderId: waiting.orderId, typeId: (await docType('compliance_certificate')).id, fileName: 'certificate.pdf', body: stream(pdf('certificate')) });
    expect((await listOpsJobs(as(w.ops, w.clock), 'INSTALLED'))[0]).toMatchObject({ certificateOnFile: true, balanceAskedAt: null });
    await askForBalance(as(w.ops, w.clock), { orderId: waiting.orderId });
    at('2026-11-30T23:00:00Z');
    jobs = await listOpsJobs(as(w.ops, w.clock), 'INSTALLED');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ orderId: waiting.orderId, rebateApplies: true, rebateApplied: false, rebateReceived: false, rebateOverdue: true, certificateOnFile: true, balanceAskedAt: expect.any(Date), balanceDueOn: parseDateOnly('2026-11-26'), balanceOverdue: true });
    expect(await opsJobCounts(db)).toEqual({ inProgress: 1, installed: 1 });

    // Finance sees what should still come in: the total of the accepted proposal less the deposit.
    expect(await finalPaymentsDueCount(db)).toBe(1);
    const due = await listFinalPayments(as(w.fin, w.clock), 'DUE');
    expect(due).toEqual([expect.objectContaining({ orderId: waiting.orderId, totalCents: 900_000, depositCents: 90_000, balanceCents: 810_000, overdue: true, receivedCents: null })]);
    await expect(listFinalPayments(as(w.sam, w.clock), 'DUE')).rejects.toMatchObject({ code: 'forbidden' });

    await confirmFinalPayment(as(w.fin, w.clock), { orderId: waiting.orderId, amountCents: 810_000, receivedOn: parseDateOnly('2026-11-30') });
    expect(await listFinalPayments(as(w.fin, w.clock), 'DUE')).toEqual([]);
    expect(await listFinalPayments(as(w.ops, w.clock), 'RECEIVED')).toEqual([expect.objectContaining({ orderId: waiting.orderId, receivedCents: 810_000, receivedOn: parseDateOnly('2026-11-30'), overdue: false })]);
    expect((await listOpsJobs(as(w.ops, w.clock), 'COMPLETED')).map((j) => j.orderId)).toEqual([waiting.orderId]);
  });
});

describe('notes from operations', () => {
  it('are written by operations only, and read by operations and the managers', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const ops = as(w.ops, w.clock);
    await addOpsNote(ops, { orderId, body: 'Roof is steeper than the photos show. Two installers booked.' });
    w.clock.advanceMinutes(1);
    await addOpsNote(ops, { orderId, body: 'Customer away 1 to 5 December.' });
    await expect(addOpsNote(ops, { orderId, body: '   ' })).rejects.toMatchObject({ code: 'validation' });
    await expect(addOpsNote(as(w.sam, w.clock), { orderId, body: 'From sales' })).rejects.toMatchObject({ code: 'forbidden' });

    // Newest first. A note the salesperson logs is not among them.
    for (const reader of [w.manager, w.ops]) {
      const view = await getOperationsView(as(reader, w.clock), orderId);
      expect(view?.notes.map((n) => [n.body, n.by])).toEqual([
        ['Customer away 1 to 5 December.', 'Olly Ops'],
        ['Roof is steeper than the photos show. Two installers booked.', 'Olly Ops'],
      ]);
    }
    // The salesperson does not follow what operations do with the order they pushed.
    expect(await getOperationsView(as(w.sam, w.clock), orderId)).toBeNull();
    // Another salesperson has no business with the order, and finance sees the money only.
    await expect(getOperationsView(as(w.alex, w.clock), orderId)).rejects.toMatchObject({ code: 'not_found' });
    expect(await getOperationsView(as(w.fin, w.clock), orderId)).toBeNull();
    // They are part of the order's history as well, on operations' side of it.
    expect(await db.activity.count({ where: { orderId, type: 'NOTE', summary: 'Note from operations', opsSide: true } })).toBe(2);
  });
});

describe('what the salesperson sees once operations has the order', () => {
  it('is the steps they have to act on, not what operations arrange in between', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const ops = as(w.ops, w.clock);
    const sam = as(w.sam, w.clock);
    const manager = as(w.manager, w.clock);
    const lines = async (reader: typeof sam) => (await getOrderTimeline(reader, orderId)).map((a) => a.summary);
    const files = async (reader: typeof sam) => (await getOrderDocuments(reader, orderId)).documents.map((d) => d.fileName);

    // Operations book the job, note something, and file a paper they got from the network.
    await goodsFromStock(orderId);
    await updateOpsJob(ops, booked(orderId));
    await confirmInstallDate(ops, { orderId, confirmed: true });
    await addOpsNote(ops, { orderId, body: 'Two installers booked.' });
    const approval = await uploadDocument(ops, { orderId, typeId: (await docType('approvals')).id, fileName: 'approval.pdf', body: stream(pdf('approval')) });
    // Nobody tells the salesperson the installation date any more.
    expect(await count(w.sam.id, 'ops.install_date')).toBe(0);

    const before = await lines(sam);
    expect(before).toContain('Accepted by operations');
    for (const hidden of ['Operations updated the job', 'Note from operations', 'Uploaded Approvals and certificates: approval.pdf']) {
      expect(before).not.toContain(hidden);
      expect(await lines(manager)).toContain(hidden);
      expect(await lines(ops)).toContain(hidden);
    }
    // The file is not in the salesperson's list, and its address leads nowhere for them.
    expect(await files(sam)).not.toContain('approval.pdf');
    expect(await files(manager)).toContain('approval.pdf');
    expect(await files(ops)).toContain('approval.pdf');
    await expect(openDocument(sam, { documentId: approval.id, purpose: 'download' })).rejects.toMatchObject({ code: 'not_found' });
    expect((await openDocument(manager, { documentId: approval.id, purpose: 'head' })).fileName).toBe('approval.pdf');

    // The job is done, the rebate is dealt with, the certificate is filed and the balance is asked for.
    w.clock.advanceDays(1);
    await markJobDone(ops, { orderId });
    await setRebateApplied(ops, { orderId, applied: true, amountCents: 320_000, method: 'NEXT_DAY' });
    const certificate = await uploadDocument(ops, { orderId, typeId: (await docType('compliance_certificate')).id, fileName: 'certificate.pdf', body: stream(pdf('certificate')) });
    await askForBalance(ops, { orderId });

    const after = await lines(sam);
    // What the salesperson acts on is there: the job is done, the certificate to pass on, the balance to collect.
    expect(after).toEqual(expect.arrayContaining(['Job done', 'Uploaded Certificate of compliance: certificate.pdf', 'Balance asked for: sales to collect it from the customer']));
    expect(after).not.toContain('Rebate applied for');
    expect(await lines(manager)).toContain('Rebate applied for');
    expect(await files(sam)).toContain('certificate.pdf');
    expect((await openDocument(sam, { documentId: certificate.id, purpose: 'head' })).fileName).toBe('certificate.pdf');
    expect(await getOperationsView(sam, orderId)).toBeNull();
    expect((await getOperationsView(manager, orderId))!.rebate).toMatchObject({ amountCents: 320_000 });
  });

  it('stays that way when the order comes back to sales', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const ops = as(w.ops, w.clock);
    const sam = as(w.sam, w.clock);
    const approvals = await docType('approvals');
    const approval = await uploadDocument(ops, { orderId, typeId: approvals.id, fileName: 'approval.pdf', body: stream(pdf('approval')) });
    await returnHandoff(ops, { orderId, reason: 'The customer wants a bigger battery after all.' });

    // The order is the salesperson's to work on again. What operations filed is still not theirs to see or to touch.
    expect((await getOrderDocuments(sam, orderId)).documents.map((d) => d.fileName)).not.toContain('approval.pdf');
    await expect(deleteDocument(sam, { documentId: approval.id })).rejects.toMatchObject({ code: 'not_found' });
    await expect(changeDocumentType(sam, { documentId: approval.id, typeId: (await docType('other')).id })).rejects.toMatchObject({ code: 'not_found' });
    // Nor are they told that operations hold a file when they add the same one themselves.
    await uploadDocument(sam, { orderId, typeId: approvals.id, fileName: 'approval-from-customer.pdf', body: stream(pdf('approval')) });
    expect((await getOrderDocuments(sam, orderId)).documents.map((d) => d.fileName)).toContain('approval-from-customer.pdf');
    expect((await getOrderDocuments(as(w.manager, w.clock), orderId)).documents.map((d) => d.fileName)).toEqual(expect.arrayContaining(['approval.pdf', 'approval-from-customer.pdf']));
    // The reason for the return is theirs to read.
    expect((await getOrderTimeline(sam, orderId)).map((a) => a.summary)).toContain('Returned by operations after they had accepted it');
  });
});

describe('the list of lead sources', () => {
  it('is kept by managers, and a source that is retired stays on the orders that carry it', async () => {
    const manager = as(w.manager, w.clock);
    await expect(createLeadOrigin(as(w.sam, w.clock), { label: 'Northside Electrical' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(createLeadOrigin(manager, { label: '  ' })).rejects.toMatchObject({ fieldErrors: { label: expect.any(String) } });
    await expect(createLeadOrigin(manager, { label: 'Partner' })).rejects.toMatchObject({ fieldErrors: { label: 'Already in use.' } });
    const created = await createLeadOrigin(manager, { label: 'Northside Electrical' });
    const { orderId } = await orderAt(w, 'ASSIGNED');
    await openJob(as(w.sam, w.clock), { orderId, leadOriginId: created.id });

    await updateLeadOrigin(manager, { originId: created.id, label: 'Northside Electrical Pty Ltd', isActive: false, sortOrder: 5 });
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { leadOrigin: true } })).toMatchObject({ leadOrigin: { label: 'Northside Electrical Pty Ltd', isActive: false } });
    // It is no longer a choice for the next job.
    const next = await orderAt(w, 'ASSIGNED', second);
    await expect(openJob(as(w.sam, w.clock), { orderId: next.orderId, leadOriginId: created.id })).rejects.toMatchObject({ fieldErrors: { leadOriginId: expect.any(String) } });
    // The last one in use cannot be retired, or no job could be opened.
    const all = await db.leadOrigin.findMany({ where: { isActive: true } });
    for (const o of all.slice(1)) await updateLeadOrigin(manager, { originId: o.id, label: o.label, isActive: false, sortOrder: o.sortOrder });
    const last = all[0]!;
    await expect(updateLeadOrigin(manager, { originId: last.id, label: last.label, isActive: false, sortOrder: last.sortOrder })).rejects.toMatchObject({ code: 'conflict' });
    await openJob(as(w.sam, w.clock), { orderId: next.orderId, leadOriginId: last.id });
    expect(await db.auditLog.count({ where: { action: { startsWith: 'lead_origin.' } } })).toBeGreaterThanOrEqual(3);
    expect((await leadOrigin(last.key)).isActive).toBe(true);
  });
});
