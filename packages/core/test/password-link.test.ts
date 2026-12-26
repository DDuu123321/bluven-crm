import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  PASSWORD_LINK_GONE,
  getSessionUser,
  login,
  notePasswordLink,
  passwordLinkOwner,
  purgePasswordLinks,
  redeemPasswordReset,
  requestPasswordReset,
  resetAttemptLimits,
  updateUser,
} from '../src';
import { as, makeUser, resetDb, testDb, type TestUser } from './helpers';

const db = testDb();
let admin: TestUser;
let sam: TestUser;
const start = new Date('2026-12-26T02:00:00Z');
const after = (minutes: number) => new Date(start.getTime() + minutes * 60_000);

beforeEach(async () => {
  await resetDb();
  resetAttemptLimits();
  admin = await makeUser(['ADMIN'], 'Ada Admin');
  sam = await makeUser(['SALES'], 'Sam Sales');
});

describe('a forgotten password', () => {
  it('makes a link for an account that can sign in, and for nobody else', async () => {
    expect(await requestPasswordReset(db, { email: 'nobody@bluven.test', now: start })).toBeNull();
    expect(await requestPasswordReset(db, { email: 'not an address', now: start })).toBeNull();
    const left = await makeUser(['SALES'], 'Lee Left');
    await updateUser(as(admin), { userId: left.id, name: left.name, roles: left.roles, isActive: false });
    expect(await requestPasswordReset(db, { email: left.email, now: start })).toBeNull();
    expect(await db.passwordReset.count()).toBe(0);

    // The address as people type it, and the language of the account for the e-mail.
    await db.user.update({ where: { id: sam.id }, data: { language: 'zh' } });
    const link = await requestPasswordReset(db, { email: `  ${sam.email.toUpperCase()} `, ip: '203.0.113.9', now: start });
    expect(link).toMatchObject({ expiresAt: after(60), user: { id: sam.id, name: 'Sam Sales', email: sam.email, language: 'zh' } });
    expect(link!.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // What is kept is a hash of it: reading the database does not give anybody a link.
    const [row] = await db.passwordReset.findMany();
    expect(row).toMatchObject({ userId: sam.id, usedAt: null, ip: '203.0.113.9', tokenHash: createHash('sha256').update(link!.token).digest('hex') });
    expect(JSON.stringify(row)).not.toContain(link!.token);
  });

  it('makes three links an hour for one account at most', async () => {
    for (const minute of [0, 1, 2]) expect(await requestPasswordReset(db, { email: sam.email, now: after(minute) })).not.toBeNull();
    expect(await requestPasswordReset(db, { email: sam.email, now: after(3) })).toBeNull();
    // Somebody else is not held up by it, and the hour passes.
    expect(await requestPasswordReset(db, { email: admin.email, now: after(3) })).not.toBeNull();
    expect(await requestPasswordReset(db, { email: sam.email, now: after(61) })).not.toBeNull();
  });

  it('sets the password the person chose, once, and lets them in again', async () => {
    const elsewhere = await login(db, { email: sam.email, password: 'Test-password-1' });
    // Guessed wrong until the account locked, which is how many people come to ask for the link.
    for (let i = 0; i < 6; i++) await login(db, { email: sam.email, password: `wrong-guess-${i}` }).catch(() => undefined);
    expect((await db.user.findUniqueOrThrow({ where: { id: sam.id } })).lockedUntil).not.toBeNull();
    const first = (await requestPasswordReset(db, { email: sam.email, now: start }))!;
    const link = (await requestPasswordReset(db, { email: sam.email, now: after(1) }))!;

    // Looking at the page does not use the link up, however often.
    for (let i = 0; i < 3; i++) expect(await passwordLinkOwner(db, link.token, after(2))).toEqual({ email: sam.email, name: 'Sam Sales' });
    // A password that will not do is refused, and the link is still good.
    await expect(redeemPasswordReset(db, { token: link.token, password: 'short', now: after(2) })).rejects.toMatchObject({ fieldErrors: { next: 'Use at least 10 characters.' } });
    await expect(redeemPasswordReset(db, { token: link.token, password: sam.email, now: after(2) })).rejects.toMatchObject({ fieldErrors: { next: 'Do not use your email address as your password.' } });
    expect(await getSessionUser(db, elsewhere.token)).not.toBeNull();

    expect(await redeemPasswordReset(db, { token: link.token, password: 'A-password-of-my-own', ip: '203.0.113.9', userAgent: 'vitest', now: after(3) })).toEqual({ email: sam.email });
    // Signed out everywhere, the lock gone, and nothing more to change at sign-in.
    expect(await getSessionUser(db, elsewhere.token)).toBeNull();
    expect(await db.user.findUniqueOrThrow({ where: { id: sam.id } })).toMatchObject({ failedLoginCount: 0, lockedUntil: null, mustChangePassword: false });
    await expect(login(db, { email: sam.email, password: 'Test-password-1' })).rejects.toThrow('Incorrect email or password.');
    resetAttemptLimits();
    expect((await login(db, { email: sam.email, password: 'A-password-of-my-own' })).user).toMatchObject({ id: sam.id, mustChangePassword: false });

    // The link is used up, and so is the other one that was still out.
    for (const token of [link.token, first.token]) {
      expect(await passwordLinkOwner(db, token, after(4))).toBeNull();
      await expect(redeemPasswordReset(db, { token, password: 'Another-password-9', now: after(4) })).rejects.toThrow(PASSWORD_LINK_GONE);
    }
    expect((await login(db, { email: sam.email, password: 'A-password-of-my-own' })).user.id).toBe(sam.id);

    const entry = await db.auditLog.findFirstOrThrow({ where: { action: 'auth.password_change', entityId: sam.id } });
    expect(entry).toMatchObject({ actorId: sam.id, summary: `Sam Sales chose a new password by the link sent to ${sam.email}`, ip: '203.0.113.9' });
  });

  it('lets one of two people with the same link in', async () => {
    const link = (await requestPasswordReset(db, { email: sam.email, now: start }))!;
    const tries = await Promise.allSettled(['First-password-11', 'Second-password-22'].map((password) => redeemPasswordReset(db, { token: link.token, password, now: after(1) })));
    expect(tries.map((t) => t.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(tries.find((t) => t.status === 'rejected')).toMatchObject({ reason: { message: PASSWORD_LINK_GONE } });
  });

  it('stops working after an hour, with the account, and for anything that is not a link', async () => {
    const link = (await requestPasswordReset(db, { email: sam.email, now: start }))!;
    expect(await passwordLinkOwner(db, link.token, after(59))).not.toBeNull();
    expect(await passwordLinkOwner(db, link.token, after(60))).toBeNull();
    await expect(redeemPasswordReset(db, { token: link.token, password: 'A-password-of-my-own', now: after(60) })).rejects.toThrow(PASSWORD_LINK_GONE);

    const other = (await requestPasswordReset(db, { email: sam.email, now: after(61) }))!;
    await updateUser(as(admin), { userId: sam.id, name: sam.name, roles: sam.roles, isActive: false });
    expect(await passwordLinkOwner(db, other.token, after(62))).toBeNull();
    await expect(redeemPasswordReset(db, { token: other.token, password: 'A-password-of-my-own', now: after(62) })).rejects.toThrow(PASSWORD_LINK_GONE);

    for (const token of ['', 'x', other.token.slice(1), `${other.token}x`, '../../etc/passwd', 'a'.repeat(5000)]) {
      expect(await passwordLinkOwner(db, token, after(62))).toBeNull();
      await expect(redeemPasswordReset(db, { token, password: 'A-password-of-my-own', now: after(62) })).rejects.toThrow(PASSWORD_LINK_GONE);
    }
    // Nothing of all this changed the password.
    await updateUser(as(admin), { userId: sam.id, name: sam.name, roles: sam.roles, isActive: true });
    expect((await login(db, { email: sam.email, password: 'Test-password-1' })).user.id).toBe(sam.id);
  });

  it('writes down whether a link went out, and forgets one that did not', async () => {
    const sent = (await requestPasswordReset(db, { email: sam.email, now: start }))!;
    await notePasswordLink(db, sent, { from: 'ada@bluven.test' }, { ip: '203.0.113.9', now: () => start });
    const lost = (await requestPasswordReset(db, { email: sam.email, now: after(1) }))!;
    await notePasswordLink(db, lost, { problem: 'The mail service could not be reached.' }, { now: () => after(1) });

    const entries = await db.auditLog.findMany({ where: { entityId: sam.id, action: { startsWith: 'auth.password_link' } }, orderBy: { at: 'asc' } });
    expect(entries.map((e) => [e.action, e.actorLabel, e.summary])).toEqual([
      ['auth.password_link', 'Sign-in page', `A link to choose a new password was sent to ${sam.email}, from ada@bluven.test`],
      ['auth.password_link_failed', 'Sign-in page', `The link to choose a new password could not be sent to ${sam.email}: The mail service could not be reached.`],
    ]);
    // The audit log never holds what is in a link.
    expect(JSON.stringify(entries)).not.toContain(sent.token);
    // The one that never left cannot be used, and does not count against the three an hour.
    expect(await passwordLinkOwner(db, lost.token, after(2))).toBeNull();
    expect(await passwordLinkOwner(db, sent.token, after(2))).not.toBeNull();
    expect(await db.passwordReset.count({ where: { userId: sam.id } })).toBe(1);
  });

  it('clears away the links nobody can use any more', async () => {
    const old = (await requestPasswordReset(db, { email: sam.email, now: start }))!;
    const recent = (await requestPasswordReset(db, { email: admin.email, now: after(24 * 60) }))!;
    // An hour of use, and a day more.
    expect(await purgePasswordLinks(db, after(25 * 60 - 1))).toBe(0);
    expect(await purgePasswordLinks(db, after(25 * 60))).toBe(1);
    expect(await passwordLinkOwner(db, recent.token, after(24 * 60 + 5))).not.toBeNull();
    expect(await db.passwordReset.count({ where: { tokenHash: createHash('sha256').update(old.token).digest('hex') } })).toBe(0);
  });
});
