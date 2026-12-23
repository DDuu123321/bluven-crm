import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { OperationsView, OpsTodoKey } from '@bluven/core';
import { retell, t } from '#i18n';
import { Badge, Card, CardHeader, cx } from '@/components/ui';

/** Where each thing is done: further down on the first section, or on another one. */
const PLACE: Record<OpsTodoKey, string | null> = {
  notice: '?tab=email#notices',
  list: '?tab=goods#equipment',
  purchase: '?tab=goods#equipment',
  ca: '#job-item-ca',
  stc: '#job-item-stc',
  delivery: '#job-item-delivery',
  installer: '#job-item-installer',
  installDate: '#job-item-date',
  confirmDate: '#job-dates',
  tellDates: '#job-dates',
  jobDone: null,
  rebate: '#after',
  certificate: '?tab=documents#folder-compliance_certificate',
  invoice: '?tab=invoice',
  balance: '#after',
  cost: '?tab=goods#cost',
};

/** The first thing on the page: what operations has to do for this job now, each with the way there, and what is being waited for. */
export function TodoCard({ view, base, description }: { view: OperationsView; base: string; description?: string }) {
  const now = view.todo.filter((i) => i.state !== 'WAITING');
  const waiting = view.todo.filter((i) => i.state === 'WAITING');
  return (
    <Card id="todo" className="mb-4">
      <CardHeader title={t('To do now')} description={description} actions={now.length === 0 ? <Badge tone="green">{t('Nothing open')}</Badge> : <Badge tone="amber">{t('{n} to do', { n: now.length })}</Badge>} />
      {now.length > 0 ? (
        <ul className="grid grid-cols-1 gap-2.5 p-4 sm:grid-cols-2 xl:grid-cols-3">
          {now.map((i) => {
            const place = PLACE[i.key];
            const urgent = i.state === 'URGENT';
            const words = (
              <>
                <span aria-hidden className={cx('mt-1.5 size-2 shrink-0 rounded-full', urgent ? 'bg-red-600' : 'bg-amber-500')} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-slate-900">
                    {t(i.title)}
                    {urgent && <Badge tone="red">{t('Do this first')}</Badge>}
                  </span>
                  {i.detail && <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">{retell(i.detail)}</span>}
                </span>
                {place && <ChevronRight aria-hidden className="mt-0.5 size-4 shrink-0 text-slate-400" />}
              </>
            );
            const tile = cx('flex h-full items-start gap-2.5 rounded-lg px-3 py-2.5 ring-1 ring-inset', urgent ? 'bg-red-50 ring-red-600/20' : 'ring-slate-200');
            const link = cx(tile, 'transition-colors hover:bg-slate-50 hover:ring-brand-400');
            return (
              <li key={i.key}>
                {place === null ? (
                  <div className={tile}>{words}</div>
                ) : place.startsWith('#') ? (
                  // Not a Link: only the browser's own way there marks the place it leads to.
                  <a href={place} className={link}>
                    {words}
                  </a>
                ) : (
                  <Link href={`${base}${place}`} className={link}>
                    {words}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-5 py-4 text-sm text-slate-600">{waiting.length > 0 ? t('Nothing for you to do on this job at the moment.') : t('Everything on this job is done.')}</p>
      )}
      {waiting.length > 0 && (
        <div className="border-t border-slate-100 px-5 py-3 text-xs leading-relaxed text-slate-500">
          <p className="font-medium text-slate-600">{t('Waiting for')}</p>
          <ul className="mt-1 flex flex-wrap gap-x-6 gap-y-1">
            {waiting.map((i) => (
              <li key={i.key}>
                <span className="text-slate-700">{t(i.title)}</span>
                {i.detail && ` · ${retell(i.detail)}`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
