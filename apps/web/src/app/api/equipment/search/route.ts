import { can, freeStockOf, keepsDevices, searchEquipment, sizeWords } from '@bluven/core';
import type { FoundModels } from '@/components/model-picker';
import { authenticate, errorResponse, json } from '@/lib/http';

/** How many a field shows at a time. Whoever does not find it there types another letter. */
const SHOWN = 30;

/** The models a field for choosing one offers: those the company works with first. Without prices, as after-sales chooses models too. */
export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const { ctx } = auth;
  if (!keepsDevices(ctx)) return json({ ok: false, error: 'You do not have access to this.' }, 403);
  const params = new URL(request.url).searchParams;
  try {
    const found = await searchEquipment(ctx, { q: params.get('q') ?? '', category: params.get('kind') ?? '', except: params.getAll('not').slice(0, 200), pageSize: SHOWN });
    // How many are free is operations' to know.
    const free = params.get('free') === '1' && ctx.actor.kind === 'user' && can(ctx.actor, 'ops.handoffs') ? await freeStockOf(ctx.db, found.rows.map((e) => e.id)) : null;
    const models: FoundModels = {
      total: found.total,
      kinds: found.kinds,
      rows: found.rows.map((e) => ({
        id: e.id,
        name: e.name,
        facts: [e.brand, e.series, e.model].filter((words, i, all) => words && !e.name.toLowerCase().includes(words.toLowerCase()) && all.indexOf(words) === i).join(' · '),
        size: sizeWords(e),
        ours: e.inUse || e.used,
        free: free ? (free.get(e.id) ?? []).reduce((n, at) => n + at.free, 0) : null,
      })),
    };
    return json({ ok: true, data: models });
  } catch (e) {
    return errorResponse(e);
  }
}
