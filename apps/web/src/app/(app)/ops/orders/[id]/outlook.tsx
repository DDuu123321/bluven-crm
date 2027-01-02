// What a job waits for, above its goods: how many items are open, the day all of them can be here,
// and the one step that is next. What a customer who rings can be told is said with it.
import { CalendarClock } from 'lucide-react';
import { comingForLine, goodsOutlook, type GoodsOutlook, type JobLine, type JobSupplyView } from '@bluven/core';
import { t } from '#i18n';
import { Card, LinkButton, cx } from '@/components/ui';
import { formatDayMonth, sentences } from '@/lib/fmt';

/** How it stands, in a sentence. */
function headline(o: GoodsOutlook): string {
  const date = o.by ? formatDayMonth(o.by) : '';
  if (o.missing > 0) {
    // What is on its way for the others says the earliest day, and nothing where that is open itself.
    if (date && !o.undated && !o.late) return o.missing === 1 ? t('{n} item is still to be found. All of it can be here on {date} at the earliest', { n: o.missing, date }) : t('{n} items are still to be found. All of it can be here on {date} at the earliest', { n: o.missing, date });
    return o.missing === 1 ? t('{n} item is still to be found', { n: o.missing }) : t('{n} items are still to be found', { n: o.missing });
  }
  if (o.late) return t('Everything is on its way, and some of it should have been here by now');
  if (o.undated || !date) return t('Everything is on its way, and some of it has no day yet');
  return t('Everything is on its way, and expected here by {date}', { date });
}

/**
 * The card on top of a job's goods, while something of them is open. `missing`: the items of which
 * units are neither here nor on their way. `elsewhere`: whether another warehouse of ours has some
 * of an item to spare, so that it is brought over and not ordered.
 */
export function OutlookCard({ orderId, supply, elsewhere, today }: { orderId: string; supply: JobSupplyView; elsewhere: (line: JobLine) => boolean; today: Date }) {
  const goods = supply.lines.filter((l) => l.kind === 'GOODS');
  const outlook = goodsOutlook(goods.map((l) => ({ missing: l.missing, awaited: l.awaited, coming: comingForLine(supply, l) })), today);
  if (outlook.open === 0) return null;
  const short = goods.filter((l) => l.missing > 0 && l.equipmentId);
  const toOrder = short.filter((l) => !elsewhere(l));
  const bad = outlook.late;
  return (
    <Card id="outlook">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
        <span aria-hidden className={cx('flex size-9 shrink-0 items-center justify-center rounded-lg', bad ? 'bg-red-50 text-red-600' : outlook.missing > 0 ? 'bg-amber-50 text-amber-600' : 'bg-blue-50 text-blue-600')}>
          <CalendarClock className="size-[18px]" strokeWidth={1.75} />
        </span>
        <div className="min-w-56 flex-1">
          <p className="text-sm font-semibold text-slate-900">{headline(outlook)}</p>
          <p className="mt-0.5 text-sm text-slate-500">
            {sentences(
              short.length > 0 && toOrder.length === 0 ? t('Another warehouse of ours has what is missing: bring it over below.') : '',
              bad && outlook.missing > 0 ? t('Some of what is on its way should have been here by now.') : '',
              bad ? t('Ask the supplier, and put the new day on the purchase order.') : '',
              !outlook.weekOf
                ? t('The electrician is booked once everything is here.')
                : outlook.missing > 0
                  ? t('The electrician is booked once everything is here. A customer who asks before that can be told: the week of {date} at the earliest.', { date: formatDayMonth(outlook.weekOf) })
                  : t('The electrician is booked once everything is here. A customer who asks before that can be told: the week of {date}.', { date: formatDayMonth(outlook.weekOf) }),
            )}
          </p>
        </div>
        {toOrder.length > 0 && (
          <LinkButton variant="primary" href={short.length === 1 ? `/ops/purchasing/new?need=${short[0]!.id}` : `/ops/purchasing/new?order=${orderId}`}>
            {t('Order what is missing')}
          </LinkButton>
        )}
      </div>
    </Card>
  );
}
