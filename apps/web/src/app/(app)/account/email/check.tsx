'use client';

import Link from 'next/link';
import { t } from '#i18n';
import { useFormResult } from '@/components/client';

/** What came of looking for one address, ready to show. */
export interface MailCheckView {
  address: string;
  colleague: string | null;
  customers: { name: string; orderId: string | null }[];
  otherCustomers: number;
  folders: string[];
  /** Zoho listed no message in any folder, which for a mailbox in use means the reading itself fails. */
  nothingListed: boolean;
  messages: { subject: string; at: string; folder: string; says: string; orderId: string | null; requestId: string | null }[];
}

const orderLink = (orderId: string | null, label: string) =>
  orderId ? (
    <Link href={`/orders/${orderId}?tab=email`} className="text-brand-700 underline">
      {label}
    </Link>
  ) : (
    label
  );

/** The answer to "why is this customer's mail not in the CRM", under the form that asks it. */
export function MailCheckResult() {
  const result = useFormResult();
  const check = result?.ok ? (result.data?.check as MailCheckView | undefined) : undefined;
  if (!check) return null;
  const onRecord = check.customers.length + check.otherCustomers;
  return (
    <div role="status" className="space-y-3 border-t border-slate-100 pt-3 text-sm text-slate-700">
      <ul className="list-disc space-y-1 pl-5">
        {check.colleague && (
          <li className="text-amber-700">
            {t('{address} is {colleague}’s address in the CRM. Mail from a colleague is never filed on a customer.', { address: check.address, colleague: check.colleague })}
          </li>
        )}
        <li>
          {onRecord === 0 ? t('It is on no customer’s record.') : t('On the record of: ')}
          {check.customers.map((c, i) => (
            <span key={i}>
              {i > 0 && ', '}
              {orderLink(c.orderId, c.name)}
            </span>
          ))}
          {check.otherCustomers > 0 && (check.customers.length ? t(', and {otherCustomers} more you do not work with', { otherCustomers: check.otherCustomers }) : t('{otherCustomers} more you do not work with', { otherCustomers: check.otherCustomers }))}
        </li>
        <li>{t('Looked in {folders}.', { folders: check.folders.join('; ') || t('no folder: Zoho named none the CRM reads') })}</li>
      </ul>
      {check.messages.length === 0 ? (
        <p>
          {check.nothingListed
            ? t('Zoho gave the CRM no messages at all. If there is mail in these folders, the CRM cannot read this mailbox: tell a manager.')
            : t('No mail from {address} is among the newest messages there. The CRM does not read spam or archived mail.', { address: check.address })}
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-md ring-1 ring-slate-200 ring-inset">
          {check.messages.map((m, i) => (
            <li key={i} className="px-3 py-2">
              <span className="font-medium text-slate-900">{m.subject}</span>
              <span className="ml-2 text-xs text-slate-500">
                {m.at}, {m.folder}
              </span>
              <div>
                {m.says} {m.orderId && orderLink(m.orderId, t('Open the order'))}
                {m.requestId && (
                  <Link href={`/support/${m.requestId}`} className="text-brand-700 underline">
                    {t('Open the request')}
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
