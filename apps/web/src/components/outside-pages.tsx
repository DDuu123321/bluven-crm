// The windows in which the company gives somebody outside their page: the customer theirs of the
// order, the electrician the sheet of a visit. Each has its address to copy, says whether it was
// opened, and can be switched off or given a new address.
import { ExternalLink } from 'lucide-react';
import { customerPageMessage, pageUrl, visitSheetMessage, type CustomerPageState, type PageLinkView, type VisitView } from '@bluven/core';
import { t } from '#i18n';
import type { ActionResult } from '@/lib/action-types';
import { endCustomerPageAction, endVisitSheetAction, makeCustomerPageAction, makeVisitSheetAction } from '@/app/(app)/visits/actions';
import { fmtDateTime } from '@/lib/fmt';
import { ActionButton, Modal } from './client';
import { CopyText } from './copy-text';
import { Alert, buttonClass, type ButtonSize, type ButtonVariant } from './ui';

function PageWindow({
  trigger,
  title,
  description,
  link,
  message,
  ended,
  make,
  end,
  endQuestion,
  variant,
  size,
  triggerClassName,
}: {
  trigger: string;
  title: string;
  description: string;
  link: PageLinkView | null;
  message: string;
  /** Somebody switched it off. */
  ended?: string;
  make: () => Promise<ActionResult>;
  end: () => Promise<ActionResult>;
  endQuestion: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  triggerClassName?: string;
}) {
  return (
    <Modal trigger={trigger} title={title} description={description} variant={variant} size={size} triggerClassName={triggerClassName}>
      {link ? (
        <div className="space-y-4">
          <CopyText label={t('A message to send')} text={message} rows={4} />
          <CopyText label={t('The address alone')} text={link.url} rows={2} />
          <p className="text-xs text-slate-500">
            {link.openedAt ? (link.opens === 1 ? t('Opened once, {date}.', { date: fmtDateTime(link.openedAt) }) : t('Opened {n} times, last {date}.', { n: link.opens, date: fmtDateTime(link.openedAt) })) : t('Not opened yet.')}
          </p>
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
            {/* Somebody of the company who is signed in only looks, and is not counted. */}
            <a href={link.url} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'sm')}>
              <ExternalLink aria-hidden className="size-3.5" />
              {t('See the page')}
            </a>
            <ActionButton action={make} size="sm" confirm={t('Give the page a new address? The one that was sent no longer opens.')}>
              {t('New address')}
            </ActionButton>
            <ActionButton action={end} size="sm" confirm={endQuestion}>
              {t('Switch the page off')}
            </ActionButton>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {ended && <Alert tone="amber">{ended}</Alert>}
          <ActionButton action={make} variant="primary">
            {t('Make the page')}
          </ActionButton>
        </div>
      )}
    </Modal>
  );
}

/** The customer's page of their order. */
export function CustomerPageWindow({ orderId, firstName, state, variant, size, triggerClassName }: { orderId: string; firstName: string; state: CustomerPageState; variant?: ButtonVariant; size?: ButtonSize; triggerClassName?: string }) {
  return (
    <PageWindow
      trigger={t('The customer’s page')}
      title={t('The customer’s page')}
      description={t('A page without signing in: how far the order is, the day to agree to, what is to be paid, their papers, and a way to write to us. Nothing about suppliers, costs or our notes is on it.')}
      link={state.link}
      message={state.link ? customerPageMessage(firstName, state.link.url) : ''}
      ended={state.ended ? t('The page was switched off. The e-mails to the customer go out without it until there is a new one.') : undefined}
      make={makeCustomerPageAction.bind(null, orderId)}
      end={endCustomerPageAction.bind(null, orderId)}
      endQuestion={t('Switch the customer’s page off? The address they have no longer opens, and our e-mails no longer speak of it.')}
      variant={variant}
      size={size}
      triggerClassName={triggerClassName}
    />
  );
}

/** The electrician's sheet of a visit: only for one that is booked and has an electrician. */
export function VisitSheetWindow({ visit, address, variant, size, triggerClassName }: { visit: VisitView; address: string; variant?: ButtonVariant; size?: ButtonSize; triggerClassName?: string }) {
  if (visit.state !== 'BOOKED' || !visit.installerId) return null;
  const link = visit.link ? { url: pageUrl('ELECTRICIAN', visit.link.token), createdAt: visit.createdAt, openedAt: visit.link.openedAt, opens: visit.link.opens } : null;
  return (
    <PageWindow
      trigger={t('The electrician’s page')}
      title={t('The electrician’s page')}
      description={t('A page without signing in for this one visit: where, when and what, the goods, the papers they need, and buttons to accept the day, to ask for another one and to say that the work is finished. No prices are on it.')}
      link={link}
      message={link ? visitSheetMessage({ installer: visit.installer, kind: visit.kind, day: visit.day, address }, link.url) : ''}
      make={makeVisitSheetAction.bind(null, visit.id)}
      end={endVisitSheetAction.bind(null, visit.id)}
      endQuestion={t('Switch the electrician’s page off? The address they have no longer opens.')}
      variant={variant}
      size={size}
      triggerClassName={triggerClassName}
    />
  );
}
