// The official lists of approved products: every panel, inverter and battery that can be installed
// with a rebate in Australia. The Clean Energy Regulator publishes them for everybody, as one CSV
// file each, and renews them every few days. They fill the catalogue (see services/library.ts of the
// core package). Nothing is sent: the files are fetched as any visitor of the site would.
import { LISTED_KINDS, LIST_FILES, getConfig, nowOf, noteListsNotRead, readOfficialList, takeInLists, todayDateOnly, type Ctx, type ListedKind, type ListsTaken, type OfficialList } from '@bluven/core';

/** The largest of them has half a megabyte. */
const MAX_BYTES = 20 * 1024 * 1024;

/** The lists could not be read, in words for a log line and for the page. */
export class ListsNotReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ListsNotReadError';
  }
}

async function download(kind: ListedKind, fetchImpl: typeof fetch, timeoutMs: number): Promise<string> {
  let res: Response;
  try {
    res = await fetchImpl(LIST_FILES[kind], { headers: { Accept: 'text/csv' }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new ListsNotReadError(`cer.gov.au could not be reached (${e instanceof Error ? e.message : 'network error'})`);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new ListsNotReadError(`cer.gov.au answered ${res.status}`);
  }
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new ListsNotReadError('cer.gov.au sent a file that is too large');
  try {
    return await res.text();
  } catch {
    throw new ListsNotReadError('cer.gov.au stopped sending before the file was complete');
  }
}

/**
 * Fetches the three lists and takes them into the catalogue. When one of them cannot be read,
 * nothing is changed: the catalogue keeps what the last reading gave it, and the page says why.
 */
export async function readApprovedLists(ctx: Ctx, opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<ListsTaken> {
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  try {
    const lists: OfficialList[] = [];
    for (const kind of LISTED_KINDS) {
      const list = readOfficialList(await download(kind, opts.fetchImpl ?? fetch, opts.timeoutMs ?? 60_000), today);
      if (list?.kind !== kind) throw new ListsNotReadError('cer.gov.au sent something else than the list');
      lists.push(list);
    }
    return await takeInLists(ctx, lists);
  } catch (e) {
    await noteListsNotRead(ctx, e instanceof Error ? e.message : 'unknown error');
    throw e;
  }
}
