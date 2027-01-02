// The download of the official lists of approved products, with a stand-in for the regulator's site.
// The products are invented, in the form the lists have.
import { beforeEach, describe, expect, it } from 'vitest';
import { LIST_FILES, createEquipment, libraryState, searchEquipment, systemCtx, type Ctx, type ListedKind } from '@bluven/core';
import { Clock, as, makeUser, resetDb, testDb, type TestUser } from '../../core/test/helpers';
import { ListsNotReadError, readApprovedLists } from '../src';

const db = testDb();
const clock = new Clock();
let ctx: Ctx;
let ops: TestUser;

const FILES: Record<ListedKind, string> = {
  PANEL: ['Licensee/Certificate Holder,Model Number,CEC Approved Date,Expiry Date,Fire Tested', '"Helio Modules Co., Ltd",HX48D-440/LR (IEC 61215-2021),3/03/2026,3/03/2029,Yes', '"Helio Modules Co., Ltd",HX48D-445/LR (IEC 61215-2021),3/03/2026,3/03/2029,Yes'].join('\r\n'),
  INVERTER: ['Manufacturer,Series,Model Number,AC Power (kW),Approval Date,Expiry date', 'Corona Power Pty Ltd,Corona Home,CH10-T2 (AS4777-2 2020),10,1/02/2025,1/02/2028'].join('\r\n'),
  BATTERY: ['Manufacturer/Certificate Holder Account,Brand Name,Series,Model Number,Nominal Battery Capacity (kWh),Usable Capacity (kWh),CEC Approved Date,CEC Expiry Date', 'Stratus Storage GmbH,STRATUS,Stack,ST-STACK-10,10.24,10,1/02/2026,1/06/2028'].join('\r\n'),
};

/** The site as the tests script it: what it answers for one of the three files, the lists for the others. */
function site(over: Partial<Record<ListedKind, () => Response | Promise<Response>>> = {}) {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: String(url), headers: Object.fromEntries(new Headers(init?.headers)) });
    const kind = (Object.keys(LIST_FILES) as ListedKind[]).find((k) => LIST_FILES[k] === String(url))!;
    return over[kind]?.() ?? new Response(`\uFEFF${FILES[kind]}`, { headers: { 'content-type': 'text/csv' } });
  }) as typeof fetch;
  return { asked, fetchImpl };
}

beforeEach(async () => {
  await resetDb();
  clock.current = new Date('2026-11-10T01:00:00Z');
  ctx = systemCtx(db, 'Equipment lists', clock.now);
  ops = await makeUser(['OPS'], 'Olly Ops');
});

describe('reading the official lists', () => {
  it('fetches the three of them as any visitor would, and takes them in', async () => {
    const own = await createEquipment(as(ops, clock), { category: 'PANEL', name: 'HX48D-440/LR', priceCents: 12_000 });
    const { asked, fetchImpl } = site();
    expect(await readApprovedLists(ctx, { fetchImpl })).toEqual({ models: 4, added: 3, recognised: 1, ended: 0 });
    expect(asked.map((a) => a.url).sort()).toEqual(Object.values(LIST_FILES).sort());
    expect(asked.every((a) => a.url.startsWith('https://cer.gov.au/'))).toBe(true);
    // Nothing about the company goes along.
    expect(asked.map((a) => Object.keys(a.headers))).toEqual([['accept'], ['accept'], ['accept']]);
    expect(await libraryState(db)).toEqual({ readAt: clock.now(), failedAt: null, problem: '' });
    expect((await searchEquipment(as(ops, clock), { q: 'hx48d' })).rows.map((r) => r.id)[0]).toBe(own.id);
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'equipment.library' } })).toMatchObject({ actorId: null, actorLabel: 'Equipment lists', summary: 'Read the official lists: 4 models, 3 of them new' });
  });

  it('changes nothing when one of them cannot be read, and says why', async () => {
    await readApprovedLists(ctx, { fetchImpl: site().fetchImpl });
    const readAt = clock.now();
    const failures: [() => Response | Promise<Response>, string][] = [
      [() => new Response('no', { status: 503 }), 'cer.gov.au answered 503'],
      [() => Promise.reject(new Error('socket hang up')), 'cer.gov.au could not be reached (socket hang up)'],
      [() => new Response('<html>We are working on the site</html>'), 'cer.gov.au sent something else than the list'],
      // The file of another list under this one's address.
      [() => new Response(FILES.PANEL), 'cer.gov.au sent something else than the list'],
      [() => new Response('x', { headers: { 'content-length': String(50 * 1024 * 1024) } }), 'cer.gov.au sent a file that is too large'],
      [() => new Response(new ReadableStream({ start: (c) => c.error(new Error('cut')) })), 'cer.gov.au stopped sending before the file was complete'],
    ];
    for (const [answer, problem] of failures) {
      clock.current = new Date(clock.current.getTime() + 60_000);
      await expect(readApprovedLists(ctx, { fetchImpl: site({ BATTERY: answer }).fetchImpl }), problem).rejects.toThrow(ListsNotReadError);
      expect(await libraryState(db)).toEqual({ readAt, failedAt: clock.now(), problem });
      expect(await db.equipment.count()).toBe(4);
    }
    // The next reading that works forgets the failure.
    await readApprovedLists(ctx, { fetchImpl: site().fetchImpl });
    expect(await libraryState(db)).toMatchObject({ failedAt: null, problem: '' });
  });
});
