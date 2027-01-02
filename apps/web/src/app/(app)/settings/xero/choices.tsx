'use client';

import { useState } from 'react';
import { accountsFor, rateToStartWith, ratesFor, XERO_LINE_GST, type XeroChoices, type XeroLineKind, type XeroLists } from '@bluven/core/domain';
import { t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { Label, Select } from '@/components/ui';
import { saveXeroChoicesAction } from './actions';

/** One of the two lines of an invoice: the account it is booked to, and its tax rate, which follows from the account where only one fits. */
function Line({ kind, lists, start, names, title, hint }: { kind: XeroLineKind; lists: XeroLists; start: { account: string; rate: string }; names: { account: string; rate: string }; title: string; hint: string }) {
  const [account, setAccount] = useState(accountsFor(kind, lists).some((a) => a.code === start.account) ? start.account : '');
  const [rate, setRate] = useState(start.rate);
  const rates = ratesFor(kind, account, lists);
  return (
    <fieldset>
      <legend className="text-sm font-medium text-slate-900">{title}</legend>
      <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{hint}</p>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={names.account}>{t('Account')}</Label>
          <Select
            id={names.account}
            name={names.account}
            value={account}
            onChange={(e) => {
              setAccount(e.target.value);
              setRate(rateToStartWith(kind, e.target.value, lists));
            }}
          >
            <option value="">{t('Choose…')}</option>
            {accountsFor(kind, lists).map((a) => (
              <option key={a.code} value={a.code}>
                {a.code} {a.name}
              </option>
            ))}
          </Select>
          <FieldError name={names.account} />
        </div>
        <div>
          <Label htmlFor={names.rate}>{t('Tax rate')}</Label>
          <Select id={names.rate} name={names.rate} value={rates.some((r) => r.taxType === rate) ? rate : ''} onChange={(e) => setRate(e.target.value)} disabled={account === ''}>
            <option value="">{t('Choose…')}</option>
            {rates.map((r) => (
              <option key={r.taxType} value={r.taxType}>
                {r.name}
              </option>
            ))}
          </Select>
          {account !== '' && rates.length === 0 && <p className="mt-1 text-xs text-amber-700">{t('Xero has no tax rate of {percent} % for this account. Choose another account.', { percent: XERO_LINE_GST[kind] })}</p>}
          <FieldError name={names.rate} />
        </div>
      </div>
    </fieldset>
  );
}

/** Where the invoices are booked in Xero, and how they arrive there. */
export function XeroChoicesForm({ lists, choices }: { lists: XeroLists; choices: XeroChoices }) {
  const arrival = (value: XeroChoices['arriveAs'], label: string, hint: string) => (
    <label className="flex items-start gap-2 text-sm text-slate-700">
      <input type="radio" name="arriveAs" value={value} defaultChecked={choices.arriveAs === value} className="mt-0.5 size-4 accent-brand-600" />
      <span>
        <span className="font-medium text-slate-900">{label}</span>
        <span className="block text-xs leading-relaxed text-slate-500">{hint}</span>
      </span>
    </label>
  );
  return (
    <ActionForm action={saveXeroChoicesAction} keepValues stayOpen className="space-y-6">
      <Line
        kind="sale"
        lists={lists}
        start={{ account: choices.saleAccount, rate: choices.saleTaxType }}
        names={{ account: 'saleAccount', rate: 'saleTaxType' }}
        title={t('The price of the system')}
        hint={t('An income account, with the tax rate for 10 % GST.')}
      />
      <Line
        kind="rebate"
        lists={lists}
        start={{ account: choices.rebateAccount, rate: choices.rebateTaxType }}
        names={{ account: 'rebateAccount', rate: 'rebateTaxType' }}
        title={t('The discount for the STCs')}
        hint={t('A line of its own below the price, with a tax rate without GST. Which account it belongs to is for your accountant to say.')}
      />
      <fieldset className="space-y-2.5">
        <legend className="mb-2 text-sm font-medium text-slate-900">{t('How an invoice arrives')}</legend>
        {arrival('DRAFT', t('As a draft'), t('Finance or the accountant looks at it in Xero and approves it there. Good for the beginning.'))}
        {arrival('AUTHORISED', t('Approved'), t('It counts in the accounts at once.'))}
        <FieldError name="arriveAs" />
      </fieldset>
      <FormMessage />
      <SubmitButton>{t('Save')}</SubmitButton>
    </ActionForm>
  );
}
