// The two pages that are opened without signing in, as pure rules: how far an order is in words for
// the customer, which files each page shows, and what the customer should have in hand.
import { describe, expect, it } from 'vitest';
import { connectionWords, customerSteps, handoverPack, parseDateOnly, shownToCustomer, shownToElectrician, type CustomerFacts } from '../src';

const day = (s: string) => parseDateOnly(s)!;

const before: CustomerFacts = {
  depositOn: day('2026-12-01'),
  connection: { state: 'TODO', network: 'Endeavour Energy', appliedOn: null, approvedOn: null },
  equipment: { state: 'OPEN', eta: null, on: null, pickedUp: false, ready: false },
  day: { on: null, agreed: false, otherAsked: false },
  installedOn: null,
  switchedOn: null,
  certificate: false,
  balance: { openCents: 900_000, dueOn: null, paid: false },
};
const step = (f: CustomerFacts, key: string) => customerSteps(f).find((s) => s.key === key);

describe('how far an order is, for the customer', () => {
  it('begins with the deposit and leaves out what comes later', () => {
    expect(customerSteps(before).map((s) => [s.key, s.state])).toEqual([
      ['ORDER', 'DONE'],
      ['APPROVAL', 'NOW'],
      ['EQUIPMENT', 'NOW'],
      ['DAY', 'LATER'],
      ['INSTALLED', 'LATER'],
      ['PAPERS', 'LATER'],
      ['BALANCE', 'LATER'],
    ]);
    expect(step(before, 'ORDER')!.text).toBe('We received your deposit on 1 Dec 2026. Your order is with our operations team.');
    expect(step({ ...before, depositOn: null }, 'ORDER')!.text).toBe('Your order is with our operations team.');
    expect(step(before, 'BALANCE')!.text).toBe('The remaining $9,000.00 is due once your system is installed.');
  });

  it('tells where the approval of the connection stands, and leaves it out where none is needed', () => {
    const connection = (over: Partial<CustomerFacts['connection']>) => step({ ...before, connection: { ...before.connection, ...over } }, 'APPROVAL');
    expect(connection({})!.text).toBe('We are getting the application to Endeavour Energy ready: connecting your system needs their approval.');
    expect(connection({ state: 'APPLIED', appliedOn: day('2026-12-02'), network: '' })!.text).toBe('We applied to your electricity network on 2 Dec 2026 for approval to connect your system, and are waiting for the answer.');
    expect(connection({ state: 'APPROVED', approvedOn: day('2026-12-09') })).toMatchObject({ state: 'DONE', text: 'The connection of your system is approved since 9 Dec 2026.' });
    expect(connection({ state: 'NOT_REQUIRED' })).toBeUndefined();
  });

  it('tells where the equipment is without naming a warehouse or a supplier', () => {
    const equipment = (over: Partial<CustomerFacts['equipment']>) => step({ ...before, equipment: { ...before.equipment, ...over } }, 'EQUIPMENT')!;
    expect(equipment({})).toMatchObject({ state: 'NOW', text: 'We are getting your equipment together.' });
    expect(equipment({ ready: true })).toMatchObject({ state: 'NOW', text: 'Your equipment is ready. We will let you know when it is brought to you.' });
    expect(equipment({ ready: true, state: 'PLANNED', eta: day('2026-12-14') }).text).toBe('Your equipment is ready, and is brought to you on 14 Dec 2026.');
    expect(equipment({ ready: true, state: 'PICKUP' })).toMatchObject({ state: 'DONE', text: 'Your equipment is ready. Your installer brings the equipment on the day.' });
    expect(equipment({ state: 'DELIVERED', on: day('2026-12-14') })).toMatchObject({ state: 'DONE', text: 'Your equipment was delivered on 14 Dec 2026.' });
    // The electrician has it: nothing was delivered to the customer.
    expect(equipment({ state: 'DELIVERED', on: day('2026-12-14'), pickedUp: true }).text).toBe('Your equipment is ready. Your installer brings the equipment on the day.');
  });

  it('asks whether the day suits, and says what was answered', () => {
    const on = day('2026-12-15');
    const text = (over: Partial<CustomerFacts['day']>) => step({ ...before, day: { on, agreed: false, otherAsked: false, ...over } }, 'DAY')!.text;
    expect(text({})).toBe('It is booked for 15 Dec 2026. Please tell us on this page whether the day suits you.');
    expect(text({ agreed: true })).toBe('It is booked for 15 Dec 2026, and you have agreed to the day.');
    expect(text({ agreed: true, otherAsked: true })).toBe('It is booked for 15 Dec 2026. You asked for another day, and we will get back to you about it.');
  });

  it('says after the installation what is still to come', () => {
    const after: CustomerFacts = { ...before, installedOn: day('2026-12-15'), switchedOn: day('2026-12-16'), balance: { openCents: 900_000, dueOn: day('2026-12-22'), paid: false } };
    expect(customerSteps(after).map((s) => s.key)).not.toContain('DAY');
    expect(step(after, 'INSTALLED')).toMatchObject({ state: 'DONE', text: 'Your system was installed, and has been switched on since 16 Dec 2026.' });
    expect(step({ ...after, switchedOn: null }, 'INSTALLED')!.text).toBe('Your system was installed on 15 Dec 2026.');
    expect(step(after, 'PAPERS')).toMatchObject({ state: 'NOW', text: 'We put it here as soon as it is issued.' });
    expect(step({ ...after, certificate: true }, 'PAPERS')).toMatchObject({ state: 'DONE' });
    expect(step(after, 'BALANCE')).toMatchObject({ state: 'NOW', text: 'The remaining $9,000.00 is due by 22 Dec 2026. How to pay it is at the top of this page.' });
    expect(step({ ...after, balance: { openCents: 0, dueOn: null, paid: true } }, 'BALANCE')).toMatchObject({ state: 'DONE', text: 'Your system is paid in full. Thank you.' });
    // Nobody knows the sum: none is made up.
    expect(step({ ...after, balance: { openCents: null, dueOn: null, paid: false } }, 'BALANCE')!.text).toBe('The remaining balance is due now. How to pay it is at the top of this page.');
  });
});

describe('the files a page shows', () => {
  it('are those of its folders, unless somebody decided otherwise for a file', () => {
    expect(shownToCustomer({ typeKey: 'compliance_certificate', forCustomer: null })).toBe(true);
    expect(shownToCustomer({ typeKey: 'meter_box', forCustomer: null })).toBe(false);
    expect(shownToCustomer({ typeKey: 'meter_box', forCustomer: true })).toBe(true);
    expect(shownToCustomer({ typeKey: 'signed_contract', forCustomer: false })).toBe(false);
    expect(shownToElectrician({ typeKey: 'meter_box', forElectrician: null })).toBe(true);
    // Nothing with a price on it reaches the electrician by itself.
    for (const typeKey of ['signed_contract', 'quote', 'invoice', 'deposit_proof', 'electricity_bill']) expect(shownToElectrician({ typeKey, forElectrician: null })).toBe(false);
  });
});

describe('what the customer should have in hand', () => {
  const facts = { installed: true, certificate: true, serials: false, without: { manual: [], warranty: ['Stratus battery'], disposal: [] }, photos: false, invoice: true };

  it('says what is there, and which model lacks a paper', () => {
    const pack = Object.fromEntries(handoverPack(facts).map((p) => [p.part, p]));
    expect(Object.keys(pack)).toEqual(['certificate', 'manual', 'warranty', 'disposal', 'serials', 'photos', 'invoice']);
    expect(pack.manual).toMatchObject({ there: true, lacking: [] });
    expect(pack.warranty).toMatchObject({ there: false, lacking: ['Stratus battery'] });
    expect([pack.certificate!.there, pack.serials!.there, pack.photos!.there, pack.invoice!.there]).toEqual([true, false, false, true]);
  });

  it('claims no papers of equipment that is not in yet', () => {
    const pack = handoverPack({ ...facts, installed: false, certificate: false, invoice: false, without: { manual: [], warranty: [], disposal: [] } });
    expect(pack.every((p) => !p.there)).toBe(true);
  });
});

describe('the connection, for the electrician', () => {
  it('says whether the system may be connected, by whose approval and under which number', () => {
    const c = { state: 'APPROVED' as const, network: 'Endeavour Energy', reference: 'NS-20417', approvedOn: day('2026-12-09') };
    expect(connectionWords(c)).toEqual({ ok: true, text: 'Approved on 9 Dec 2026 (Endeavour Energy, number NS-20417)' });
    expect(connectionWords({ ...c, network: '', reference: '', approvedOn: null })).toEqual({ ok: true, text: 'Approved' });
    expect(connectionWords({ ...c, state: 'NOT_REQUIRED' })).toEqual({ ok: true, text: 'No approval is needed' });
    expect(connectionWords({ ...c, state: 'APPLIED', network: '' })).toEqual({ ok: false, text: 'Applied for, and not approved yet (number NS-20417)' });
    expect(connectionWords({ ...c, state: 'TODO' })).toEqual({ ok: false, text: 'Not applied for yet' });
  });
});
