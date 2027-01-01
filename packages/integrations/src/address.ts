// The address of an order as its design in Pylon and its electricity bills have it. It is shown
// on the property, and a person confirms it with one press: nobody types it again, and nothing
// is written on the property unseen.
import type { DbOrTx } from '@bluven/db';
import {
  BILL_DOC_TYPE,
  CURRENT_DOCUMENT,
  ConflictError,
  ValidationError,
  addressIsWhole,
  addressOfProperty,
  addressStanding,
  completedFrom,
  formatAddress,
  inTx,
  lockOrderForEdit,
  propertyAddress,
  readAddress,
  readsOpsSide,
  requireOrderView,
  setConfirmedAddress,
  siteAddressOf,
  type Ctx,
  type SiteAddress,
} from '@bluven/core';
import { compareBillsAgain } from './ai/bills';

export type AddressSource = 'pylon' | 'bill';

export interface FoundAddress {
  /** The address on one line, as it is shown. Confirming says it again, so that what is written is what was looked at. */
  text: string;
  address: SiteAddress;
  from: AddressSource[];
  /** FILLS: the property has no complete address yet. DIFFERS: it has another one. */
  standing: 'FILLS' | 'DIFFERS';
  /** Nothing is missing, so that one press is enough. Otherwise a person fills in the rest. */
  whole: boolean;
}

async function found(db: DbOrTx, ctx: Ctx, orderId: string): Promise<FoundAddress[]> {
  const order = await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { siteAddress: true, property: { select: { addressLine1: true, addressLine2: true, suburb: true, state: true, postcode: true } } } });
  const bills = await db.billReading.findMany({
    where: { orderId, isBill: true, supplyAddress: { not: '' }, document: { is: { ...CURRENT_DOCUMENT, type: { key: BILL_DOC_TYPE }, ...(readsOpsSide(ctx) ? {} : { opsSide: false }) } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 5,
    select: { supplyAddress: true },
  });
  const has = addressOfProperty(order.property);
  const site = siteAddressOf(order.siteAddress);
  const read: { address: SiteAddress; from: AddressSource }[] = [...(site ? [{ address: site, from: 'pylon' as const }] : []), ...bills.flatMap((b) => {
    const address = readAddress(b.supplyAddress);
    return address ? [{ address, from: 'bill' as const }] : [];
  })];
  const out: FoundAddress[] = [];
  for (const { address, from } of read) {
    const standing = addressStanding(address, has);
    if (standing === 'SAME') continue;
    const full = standing === 'FILLS' ? completedFrom(address, has) : address;
    const before = out.find((f) => addressStanding(full, f.address) !== 'DIFFERS');
    if (before) {
      if (!before.from.includes(from)) before.from.push(from);
      // The bill may print the suburb where the street of the other runs on, and the other way round.
      if (!before.whole && addressIsWhole(full)) Object.assign(before, { address: full, text: formatAddress(propertyAddress(full)), whole: true });
      continue;
    }
    // A bill alone that is for another house than the property's is said with the bill.
    if (standing === 'DIFFERS' && from === 'bill' && has.line1.trim()) continue;
    out.push({ text: formatAddress(propertyAddress(full)), address: full, from: [from], standing, whole: addressIsWhole(full) });
  }
  return out;
}

/** The addresses read for the order that the property does not have yet, for whoever works on it. */
export async function foundAddresses(ctx: Ctx, orderId: string): Promise<FoundAddress[]> {
  const { view } = await requireOrderView(ctx.db, ctx, orderId);
  return view === 'FULL' ? found(ctx.db, ctx, orderId) : [];
}

/** Writes one of them on the property, on a person's word. `text` is the address as they saw it. */
export async function confirmAddress(ctx: Ctx, input: { orderId: string; text: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForEdit(tx, ctx, input.orderId);
    const address = (await found(tx, ctx, order.id)).find((f) => f.text === input.text);
    if (!address) throw new ConflictError('This address is no longer the one that was found. Look at it again.');
    if (!address.whole) throw new ValidationError('A part of this address is missing. Fill it in before you save it.');
    await setConfirmedAddress(tx, ctx, order, address.address, address.from);
  });
  await compareBillsAgain(ctx, input.orderId);
}
