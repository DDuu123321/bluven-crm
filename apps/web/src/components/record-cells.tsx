// The cells the lists have in common, so that a row starts the same way wherever it stands:
// the name people say for the record, which is the way to it, and its number under that.
// A list has no button that only opens a record: its last column is for what changes something.
import type { ReactNode } from 'react';
import Link from 'next/link';
import { Td, cx } from './ui';

/**
 * The first cell of a row: what the row is about, as the link to it, and what identifies it
 * under that. For an order that is the customer and the order number. What else belongs to
 * the record, such as a mark that the customer wrote, goes under the number. Without a place
 * to go to, on a form that would be lost by leaving it, the name is only written.
 */
export function RecordCell({ href, name, code, children, className }: { href?: string | null; name: string; code?: string | null; children?: ReactNode; className?: string }) {
  return (
    <Td className={className}>
      {href ? (
        <Link href={href} title={name} className="block max-w-64 truncate font-medium text-slate-900 hover:text-brand-700">
          {name}
        </Link>
      ) : (
        <div title={name} className="max-w-64 truncate font-medium text-slate-900">
          {name}
        </div>
      )}
      {code && <div className="truncate text-xs text-slate-500 tabular-nums">{code}</div>}
      {children}
    </Td>
  );
}

/** Where the job is. Cut short where it is long, and read in full by pointing at it. */
export function PlaceCell({ address, className }: { address: string | null | undefined; className?: string }) {
  return (
    <Td className={cx('text-slate-600', className)}>
      {address ? (
        <div className="max-w-80 truncate" title={address}>
          {address}
        </div>
      ) : (
        <span className="text-slate-300">—</span>
      )}
    </Td>
  );
}
