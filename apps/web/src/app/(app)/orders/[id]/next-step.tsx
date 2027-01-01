import type { ReactNode } from 'react';
import { cx } from '@/components/ui';

/** The lower part of the card at the top of an order: the step that moves it on, set off from where the order stands. */
export function NextStep({ tone = 'brand', className, children }: { tone?: 'brand' | 'amber'; className?: string; children: ReactNode }) {
  return (
    <div id="next" className={cx('border-t px-5 py-3.5', tone === 'amber' ? 'border-amber-200 bg-amber-50/70' : 'border-brand-100 bg-brand-50/60', className)}>
      {children}
    </div>
  );
}
