// The electricians operations books for installations. Operations keeps the list: a job's
// electrician is chosen from it, and one who is not on it yet is added on the spot.
import type { DbOrTx } from '@bluven/db';
import { actorId, nowOf, type Ctx, type UserActor } from '../context';
import { can } from '../domain';
import { FieldErrors, ForbiddenError, NotFoundError } from '../errors';
import { newId } from '../ids';
import { audit } from './audit';

function requireOps(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations keeps the list of electricians.');
  return ctx.actor;
}

export interface InstallerRow {
  id: string;
  name: string;
  /** Phone number or e-mail address. May be empty. */
  contact: string;
  /** Licence number, where operations keeps it. May be empty. */
  licence: string;
  isActive: boolean;
  /** How many jobs have this electrician on them. */
  jobs: number;
}

/** The list, by name. Without `all`, only the electricians that can be chosen for a job today. */
export async function listInstallers(db: DbOrTx, opts: { all?: boolean } = {}): Promise<InstallerRow[]> {
  const rows = await db.installer.findMany({
    where: opts.all ? {} : { isActive: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, contact: true, licence: true, isActive: true, _count: { select: { jobs: true } } },
  });
  return rows.map(({ _count, ...r }) => ({ ...r, jobs: _count.jobs }));
}

export interface InstallerInput {
  name: string;
  contact?: string;
  licence?: string;
}

interface Cleaned {
  name: string;
  contact: string;
  licence: string;
}

/** Only the name is needed. A name is on the list once, whatever its capitals. */
async function clean(db: DbOrTx, input: InstallerInput, exceptId: string | null): Promise<Cleaned> {
  const errors = new FieldErrors();
  const name = input.name.replace(/\s+/g, ' ').trim();
  const contact = (input.contact ?? '').replace(/\s+/g, ' ').trim();
  const licence = (input.licence ?? '').replace(/\s+/g, ' ').trim();
  if (!name) errors.add('name', 'Enter the electrician’s name.');
  else if (name.length > 100) errors.add('name', 'Use at most 100 characters.');
  if (contact.length > 200) errors.add('contact', 'Use at most 200 characters.');
  if (licence.length > 50) errors.add('licence', 'Use at most 50 characters.');
  if (name && name.length <= 100) {
    const same = await db.installer.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { isActive: true } });
    if (same) errors.add('name', same.isActive ? 'Already on the list.' : 'Already on the list, switched off. Switch that entry on again instead.');
  }
  errors.throwIfAny();
  return { name, contact, licence };
}

/** Adds an electrician to the list. */
export async function createInstaller(ctx: Ctx, input: InstallerInput): Promise<{ id: string; name: string }> {
  requireOps(ctx);
  const data = await clean(ctx.db, input, null);
  const id = newId('ins');
  await ctx.db.installer.create({ data: { id, ...data, createdAt: nowOf(ctx), createdById: actorId(ctx) } });
  await audit(ctx.db, ctx, { action: 'installer.create', entityType: 'Installer', entityId: id, summary: `Added the electrician ${data.name} to the list`, after: data });
  return { id, name: data.name };
}

/**
 * Changes an entry, or switches it off or on. An electrician who is switched off can no longer
 * be chosen and stays on the jobs that have them.
 */
export async function updateInstaller(ctx: Ctx, input: InstallerInput & { installerId: string; isActive: boolean }): Promise<void> {
  requireOps(ctx);
  const current = await ctx.db.installer.findUnique({ where: { id: input.installerId } });
  if (!current) throw new NotFoundError('Electrician not found.');
  const data = { ...(await clean(ctx.db, input, current.id)), isActive: input.isActive };
  const before = { name: current.name, contact: current.contact, licence: current.licence, isActive: current.isActive };
  if (JSON.stringify(before) === JSON.stringify(data)) return;
  await ctx.db.installer.update({ where: { id: current.id }, data });
  await audit(ctx.db, ctx, { action: 'installer.update', entityType: 'Installer', entityId: current.id, summary: `Updated the electrician ${data.name}${data.isActive === current.isActive ? '' : data.isActive ? ': switched on again' : ': switched off'}`, before, after: data });
}
