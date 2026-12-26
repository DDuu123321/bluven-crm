import type { CustomerNews } from '@bluven/core';
import { retell, t } from '#i18n';
import { seenAction } from '@/app/(app)/notifications/actions';
import { fmtDateTime, relativeTime } from '@/lib/fmt';
import { ActionButton } from './client';
import { SeenOnOpen } from './news';
import { Alert, Badge, LinkButton } from './ui';

const heading = (news: CustomerNews): string => (news.ids.length > 1 ? t('{n} new from the customer', { n: news.ids.length }) : t('New from the customer'));

/** On a row of a list: this customer was heard from, and whoever is looking has not looked yet. */
export function NewsBadge({ news }: { news: CustomerNews | undefined }) {
  if (!news) return null;
  return (
    <div className="mt-1">
      <Badge tone="blue" dot title={retell(news.title)}>
        {heading(news)}
      </Badge>
    </div>
  );
}

/**
 * On the page of the order or the request itself: what came in, the newest first. Going there
 * reads it, so it is shown this once; what arrives while the page is open stays until the person
 * says they have seen it.
 */
export function NewsAlert({ news, mailHref }: { news: CustomerNews | undefined; mailHref?: string }) {
  return (
    <>
      <SeenOnOpen ids={news?.ids ?? []} />
      {news && (
        <Alert tone="blue" title={heading(news)}>
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1">
              <p>
                {retell(news.title)}
                <span className="opacity-70" title={fmtDateTime(news.at)}>
                  {' · '}
                  {relativeTime(news.at)}
                </span>
              </p>
              {news.body && <p className="line-clamp-2 whitespace-pre-line opacity-80">{retell(news.body)}</p>}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              {mailHref && news.mail > 0 && (
                <LinkButton href={mailHref} size="sm">
                  {t('Read the e-mail')}
                </LinkButton>
              )}
              <ActionButton action={seenAction.bind(null, news.ids, false)} size="sm">
                {t('Got it')}
              </ActionButton>
            </div>
          </div>
        </Alert>
      )}
    </>
  );
}
