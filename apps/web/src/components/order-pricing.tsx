// The pricing of one order, for its managers and for finance: the calculator with what is known of
// the order filled in, and what was saved for it.
import Link from 'next/link';
import { PRICED_CATEGORIES, formatCents, getOrderPricing, parseDateOnly, standardGaps, type Ctx, type OrderPricingView } from '@bluven/core';
import { rich, t } from '#i18n';
import { saveOrderPricingAction } from '@/app/(app)/pricing/actions';
import { fmtDateTime, formatDateOnly } from '@/lib/fmt';
import { PricingCalculator, type PricedOrderProps, type PricingNotes } from './pricing';
import { Alert } from './ui';

export async function OrderPricing({ ctx, orderId }: { ctx: Ctx; orderId: string }) {
  const view = await getOrderPricing(ctx, orderId);
  return (
    <div className="space-y-4">
      <StandardGaps missing={standardGaps(view.standard).length > 0} />
      <PricingCalculator
        key={orderId}
        start={view.inputs}
        standard={view.standard}
        catalogue={view.catalogue}
        order={{
          fresh: view.fresh,
          recorded: view.recorded,
          notes: notesOf(view),
          known: { pvWatts: view.facts.pvWatts, batteryKwh: view.facts.batteryKwh, totalPrice: view.facts.totalPrice },
          equipment: jobEquipmentOf(view),
          status: statusOf(view),
          save: saveOrderPricingAction.bind(null, orderId),
        }}
      />
    </div>
  );
}

/** Says that the calculator has nothing to go by yet, and where to change that. */
export function StandardGaps({ missing }: { missing: boolean }) {
  if (!missing) return null;
  return (
    <Alert tone="amber" title={t('Some standard figures are not entered yet')}>
      {rich(t('Every calculation begins with them. Enter them once under <a>Standard figures</a>.'), {
        a: (c) => (
          <Link href="/pricing?tab=standard" className="font-medium underline">
            {c}
          </Link>
        ),
      })}
    </Alert>
  );
}

const statusOf = ({ saved }: OrderPricingView): string =>
  !saved ? t('Not saved yet. It begins with the standard figures and what is known of the order.') : saved.by ? t('Saved by {name} on {date}.', { name: saved.by, date: fmtDateTime(saved.at) }) : t('Saved on {date}.', { date: fmtDateTime(saved.at) });

/** Where the figures of the order come from. */
function notesOf({ quote, facts, installedOn, notedRebateCents }: OrderPricingView): PricingNotes {
  const proposal = quote && (quote.accepted ? t('Accepted proposal: version {version}', { version: quote.version }) : t('Latest proposal: version {version}', { version: quote.version }));
  const quoted = (figure: number | null) => (figure === null ? undefined : (proposal ?? t('What the customer asked for')));
  return {
    pvWatts: quoted(facts.pvWatts),
    batteryKwh: quoted(facts.batteryKwh),
    totalPrice: facts.totalPrice === null ? undefined : (proposal ?? undefined),
    zone: facts.postcode ? t('The address has postcode {postcode}.', { postcode: facts.postcode }) : undefined,
    period: installedOn ? t('Installation: {date}', { date: formatDateOnly(parseDateOnly(installedOn)) }) : t('No installation date yet, so it begins with today.'),
    rebate: !facts.rebate ? t('This job comes without a rebate.') : notedRebateCents !== null ? t('Operations noted a rebate of {amount}.', { amount: formatCents(notedRebateCents) }) : undefined,
  };
}

/** The equipment the job is known to have, and what the page says about where that is from. */
function jobEquipmentOf({ equipment }: OrderPricingView): PricedOrderProps['equipment'] {
  const from =
    equipment.from === 'LIST'
      ? t('As on the job’s list. Choose another model or number, and the figures follow.')
      : equipment.from === 'QUOTE'
        ? t('As the quote the customer accepted was read. Choose another model or number, and the figures follow.')
        : undefined;
  const several = t('The job has several models of this kind. This is the one it has the most of: the others are not in the size and the purchase price here.');
  return { choice: equipment.choice, from, several: Object.fromEntries(PRICED_CATEGORIES.filter((category) => equipment.several.includes(category)).map((category) => [category, several])) };
}
