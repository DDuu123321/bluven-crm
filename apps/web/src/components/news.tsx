'use client';

// What is new for the person looking, wherever in the CRM they are: the bell at the top of every
// page, the notice that pops up when something arrives, and the number in the browser's tab.
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Headset, Mail, X, type LucideIcon } from 'lucide-react';
import { announcedAtStart, toAnnounce } from '@bluven/core/domain';
import { t } from '#i18n';
import { markAllReadAction, seenAction } from '@/app/(app)/notifications/actions';
import type { News, NewsEntry } from '@/lib/news';
import { refreshCounts } from './app-nav';
import { buttonClass, cx } from './ui';
import { useWaiting } from './waiting';

/** How long a notice stays that is not about a customer. One about a customer stays until it is closed or opened. */
const NOTICE_SECONDS = 12;
/** How many notices are shown one above the other. The rest is a line that leads to the list. */
const NOTICES_SHOWN = 3;
/** The pages that list orders or requests: they show a mark on the row something arrived for. */
const LISTS = ['/orders', '/orders/unassigned', '/ops', '/support', '/notifications'];

interface Notice extends NewsEntry {
  /** Seconds until it goes by itself. Null for one that stays. */
  left: number | null;
}

interface Shown {
  /** What the last request brought, and the server's version it replaced. A newer version from the server wins again. */
  polled: { base: News; news: News } | null;
  notices: Notice[];
}

// One watcher for the page, kept apart from React: it lives as long as the tab does, whatever is drawn.
let shown: Shown = { polled: null, notices: [] };
const NOTHING: Shown = { polled: null, notices: [] };
const watchers = new Set<() => void>();
const arrivals = new Set<(fresh: NewsEntry[]) => void>();
let inflight: Promise<void> | null = null;
let lastLoadedAt = 0;
let latestBase: News | null = null;
let whose = '';

function show(next: Shown): void {
  shown = next;
  for (const watcher of watchers) watcher();
}
const watch = (watcher: () => void) => {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
};

// Which notifications this tab has announced already, so that loading the page again does not
// announce them a second time. A tab that is new starts from that moment: what was unread before
// is in the bell, and is not announced.
interface Seen {
  since: number;
  ids: Set<string>;
}
const storeKey = (userId: string) => `bluven.news.${userId}`;
let known: Seen | null = null;

function knownIn(userId: string, first: News): Seen {
  if (known && whose === userId) return known;
  whose = userId;
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(storeKey(userId)) ?? 'null') as { since?: unknown; ids?: unknown } | null;
    if (stored && typeof stored.since === 'number' && Array.isArray(stored.ids)) return (known = { since: stored.since, ids: new Set(stored.ids as string[]) });
  } catch {
    // No storage, or something else in it: this tab starts afresh.
  }
  return (known = announcedAtStart(first.asOf, first.items.map((item) => item.id)));
}

function remember(userId: string, seen: Seen): void {
  try {
    window.sessionStorage.setItem(storeKey(userId), JSON.stringify({ since: seen.since, ids: [...seen.ids].slice(-400) }));
  } catch {
    // Without storage the notices are announced again after the page is loaded anew. Nothing is lost.
  }
}

/** Takes in what is unread now: announces what this tab has not announced yet, and drops the notices of what has been read since. */
function take(next: News, userId: string, from: { base: News } | 'server'): void {
  const seen = knownIn(userId, next);
  const fresh = toAnnounce(next.items, seen);
  for (const item of next.items) seen.ids.add(item.id);
  remember(userId, seen);
  const unread = new Set(next.items.map((item) => item.id));
  // With more unread than the answer lists, one that is missing from it may simply be an older one.
  const complete = next.unread <= next.items.length;
  const kept = shown.notices.filter((notice) => !complete || unread.has(notice.id));
  const notices = [...fresh.map((item) => ({ ...item, left: item.customer ? null : NOTICE_SECONDS })), ...kept];
  show({ polled: from === 'server' ? shown.polled : { base: from.base, news: next }, notices });
  if (fresh.length > 0 && from !== 'server') for (const arrival of arrivals) arrival(fresh);
}

/**
 * Asks what is unread, unless that has just been asked. `now` is for after something has been
 * read: an answer that is on its way may still count it as unread.
 */
export function refreshNews(now = false): Promise<void> {
  if (inflight) return now ? inflight.then(() => refreshNews(true)) : inflight;
  if ((!now && Date.now() - lastLoadedAt < 3_000) || !latestBase) return Promise.resolve();
  const base = latestBase;
  const userId = whose;
  inflight = fetch('/api/me/news', { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) return;
      const news = (await res.json()) as News;
      lastLoadedAt = Date.now();
      if (whose === userId) take(news, userId, { base });
    })
    .catch(() => undefined) // offline: keep what we have
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

const dismiss = (id: string) => show({ ...shown, notices: shown.notices.filter((notice) => notice.id !== id) });
const dismissAll = () => show({ ...shown, notices: [] });

/** A second has passed with the page in view: notices that go by themselves are a second nearer to it. */
function tick(): void {
  if (document.hidden || !shown.notices.some((notice) => notice.left !== null)) return;
  show({ ...shown, notices: shown.notices.map((notice) => (notice.left === null ? notice : { ...notice, left: notice.left - 1 })).filter((notice) => notice.left === null || notice.left > 0) });
}

// ---------------------------------------------------------------------------
// On the desktop of the computer, for somebody who is in another tab or program
// ---------------------------------------------------------------------------

const DESKTOP_KEY = 'bluven.desktop-notices';
type DesktopState = 'unknown' | 'unsupported' | 'blocked' | 'on' | 'off';
const desktopWatchers = new Set<() => void>();

function desktopState(): DesktopState {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  try {
    return Notification.permission === 'granted' && window.localStorage.getItem(DESKTOP_KEY) === 'on' ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

function setDesktop(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(DESKTOP_KEY, 'on');
    else window.localStorage.removeItem(DESKTOP_KEY);
  } catch {
    // Without storage the choice cannot be kept, and the page goes on saying that it is off.
  }
  for (const watcher of desktopWatchers) watcher();
}

const watchDesktop = (watcher: () => void) => {
  desktopWatchers.add(watcher);
  window.addEventListener('storage', watcher);
  return () => {
    desktopWatchers.delete(watcher);
    window.removeEventListener('storage', watcher);
  };
};

/** Shows a notice outside the browser. Some browsers only allow that from a service worker, and then nothing is shown. */
function onDesktop(title: string, body: string, id?: string): void {
  try {
    const notice = new Notification(title, { body, tag: id, icon: '/brand/bluven-mark.png' });
    notice.onclick = () => {
      window.focus();
      notice.close();
      // The address answers with a redirect that reads the notification on the way, so it is a navigation of the browser's own.
      if (id) window.open(`/notifications/${id}`, '_self');
    };
  } catch {
    // Not possible in this browser.
  }
}

/** The switch for notices on the computer's desktop. The choice is this browser's, not the account's. */
export function DesktopNotices() {
  const state = useSyncExternalStore<DesktopState>(watchDesktop, desktopState, () => 'unknown');
  if (state === 'unknown') return null;
  if (state === 'unsupported') return <p className="text-sm text-slate-500">{t('This browser cannot show notices on the desktop.')}</p>;
  if (state === 'blocked') return <p className="text-sm text-slate-600">{t('This browser blocks notices from the CRM. Allow them in the browser’s settings for this site, then switch them on here.')}</p>;
  const title = t('Notices on this computer are on');
  const sample = t('This is how news from the CRM appears while you are elsewhere.');
  const switchOn = () => {
    // The browser asks the person once. What they said is read from the browser afterwards.
    void Promise.resolve(Notification.requestPermission())
      .catch(() => undefined)
      .then(() => {
        const allowed = Notification.permission === 'granted';
        setDesktop(allowed);
        if (allowed) onDesktop(title, sample);
      });
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className={cx('inline-flex items-center gap-1.5 text-sm', state === 'on' ? 'font-medium text-emerald-700' : 'text-slate-600')}>
        <span aria-hidden className={cx('size-2 rounded-full', state === 'on' ? 'bg-emerald-500' : 'bg-slate-300')} />
        {state === 'on' ? t('On in this browser') : t('Off in this browser')}
      </span>
      {state === 'on' ? (
        <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setDesktop(false)}>
          {t('Switch off')}
        </button>
      ) : (
        <button type="button" className={buttonClass('primary', 'sm')} onClick={switchOn}>
          {t('Switch on')}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The bell, the notices and the number in the tab
// ---------------------------------------------------------------------------

const ICONS: Partial<Record<NewsEntry['kind'], LucideIcon>> = { email: Mail, support: Headset };

function Entry({ entry, onDismiss }: { entry: NewsEntry; onDismiss?: () => void }) {
  const Icon = ICONS[entry.kind] ?? Bell;
  return (
    <div className="flex items-start gap-2.5">
      <span aria-hidden className={cx('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full', entry.customer ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-slate-500')}>
        <Icon className="size-4" strokeWidth={1.75} />
      </span>
      {/* A plain link: the answer is a redirect, which reads the notification on the way. */}
      <a href={`/notifications/${entry.id}`} className="block min-w-0 flex-1 hover:opacity-80">
        {entry.customer && <span className="block text-[11px] font-semibold tracking-wide text-brand-700 uppercase">{t('From a customer')}</span>}
        <span className="line-clamp-2 block text-sm font-medium text-slate-900">{entry.title}</span>
        {entry.body && <span className="mt-0.5 line-clamp-2 block text-sm whitespace-pre-line text-slate-500">{entry.body}</span>}
        <span className="mt-0.5 block text-xs text-slate-400">{entry.when}</span>
      </a>
      {onDismiss && (
        <button type="button" aria-label={t('Close this notice')} onClick={onDismiss} className="-mt-0.5 -mr-1 shrink-0 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
          <X aria-hidden className="size-4" strokeWidth={1.75} />
        </button>
      )}
    </div>
  );
}

/**
 * The bell in the header, with what belongs to it. `initial` is what was unread when the server
 * drew the page; from then on the browser asks every half minute, and when the tab comes back
 * into view.
 */
export function NewsBell({ initial, userId }: { initial: News; userId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const state = useSyncExternalStore(watch, () => shown, () => NOTHING);
  const news = state.polled && state.polled.base === initial ? state.polled.news : initial;
  const unread = news.unread;
  const [openOn, setOpenOn] = useState<string | null>(null);
  // The list closes by itself when the person goes to another page.
  const open = openOn === pathname;
  const [marking, startMarking] = useWaiting();
  const box = useRef<HTMLDivElement>(null);
  const here = useRef(pathname);
  const behind = useRef(false);

  useEffect(() => {
    here.current = pathname;
  }, [pathname]);

  // What the server has just drawn is the newest there is.
  useEffect(() => {
    latestBase = initial;
    take(initial, userId, 'server');
  }, [initial, userId]);

  useEffect(() => {
    const arrived = (fresh: NewsEntry[]) => {
      void refreshCounts(true);
      if (desktopState() === 'on' && !document.hasFocus()) for (const entry of fresh.slice(0, NOTICES_SHOWN)) onDesktop(entry.title, entry.body, entry.id);
      // A page that shows the very thing brings itself up to date, as do the lists, which mark the row.
      const path = here.current;
      const concerned = LISTS.includes(path) || fresh.some((entry) => (entry.orderId && path.includes(entry.orderId)) || (entry.path.length > 1 && path.startsWith(entry.path)));
      if (!concerned) return;
      if (document.hidden || document.querySelector('dialog[open]')) behind.current = true;
      else router.refresh();
    };
    const back = () => {
      if (document.hidden) return;
      void refreshNews();
      if (behind.current && !document.querySelector('dialog[open]')) {
        behind.current = false;
        router.refresh();
      }
    };
    arrivals.add(arrived);
    const asking = setInterval(() => void refreshNews(), 30_000);
    const clock = setInterval(tick, 1_000);
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      arrivals.delete(arrived);
      clearInterval(asking);
      clearInterval(clock);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, [router]);

  // Going to another page is a moment to ask again: something may have been read on the way.
  useEffect(() => {
    void refreshNews();
  }, [pathname]);

  // The number in the browser's tab, for somebody who has the CRM open behind other tabs.
  useEffect(() => {
    const apply = () => {
      const plain = document.title.replace(/^\(\d+\+?\) /, '');
      const wanted = unread > 0 ? `(${unread > 99 ? '99+' : unread}) ${plain}` : plain;
      if (document.title !== wanted) document.title = wanted;
    };
    apply();
    // Every page sets its own title as it is drawn.
    const titles = new MutationObserver(apply);
    titles.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => titles.disconnect();
  }, [unread]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpenOn(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenOn(null);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const markAll = () =>
    startMarking(async () => {
      await markAllReadAction().catch(() => null);
      dismissAll();
      await refreshNews(true);
      void refreshCounts(true);
    });

  const listed = news.items.slice(0, 6);
  const notices = state.notices.slice(0, NOTICES_SHOWN);
  const more = state.notices.length - notices.length;

  return (
    <>
      <div ref={box} className="relative">
        <button
          type="button"
          aria-expanded={open}
          aria-label={unread > 0 ? t('Notifications, {unread} unread', { unread }) : t('Notifications, none unread')}
          title={t('Notifications')}
          onClick={() => setOpenOn(open ? null : pathname)}
          className={cx('relative flex size-9 items-center justify-center rounded-lg transition-colors hover:bg-slate-200/50', unread > 0 ? 'text-slate-800' : 'text-slate-500 hover:text-slate-800')}
        >
          <Bell aria-hidden className="size-[18px]" strokeWidth={1.75} />
          {unread > 0 && (
            <span aria-hidden className="absolute -top-0.5 -right-0.5 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[11px] leading-[18px] font-semibold text-white tabular-nums ring-2 ring-canvas">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
        {open && (
          <section aria-label={t('Unread notifications')} className="absolute right-0 z-20 mt-1.5 w-[22rem] max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-200 bg-surface shadow-lg">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5">
              <h2 className="text-sm font-semibold text-slate-900">{unread > 0 ? t('{unread} unread', { unread }) : t('Notifications')}</h2>
              {unread > 0 && (
                <button type="button" disabled={marking} onClick={markAll} className="text-xs font-medium text-brand-700 hover:underline disabled:opacity-50">
                  {t('Mark all as read')}
                </button>
              )}
            </div>
            {listed.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-slate-500">{t('You are all caught up.')}</p>
            ) : (
              <ul className="max-h-[60vh] divide-y divide-slate-100 overflow-y-auto">
                {listed.map((entry) => (
                  <li key={entry.id} className="px-4 py-2.5">
                    <Entry entry={entry} />
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-slate-100 px-4 py-2.5 text-center">
              <Link href="/notifications" className="text-sm font-medium text-brand-700 hover:underline">
                {unread > listed.length ? t('See all notifications ({n} more unread)', { n: unread - listed.length }) : t('See all notifications')}
              </Link>
            </div>
          </section>
        )}
      </div>

      {/* Drawn on the page itself, not inside the header: the header's blur would make its own box the corner they sit in. */}
      {state.notices.length > 0 &&
        createPortal(
          <div aria-live="polite" aria-label={t('New notifications')} role="region" className="pointer-events-none fixed right-4 bottom-4 z-30 flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2">
            {notices.map((notice) => (
              <div key={notice.id} className={cx('pointer-events-auto rounded-xl border bg-surface p-3 shadow-lg', notice.customer ? 'border-brand-300 ring-1 ring-brand-200' : 'border-slate-200')}>
                <Entry entry={notice} onDismiss={() => dismiss(notice.id)} />
              </div>
            ))}
            {(more > 0 || state.notices.length > 1) && (
              <div className="pointer-events-auto flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-surface px-3 py-2 text-xs shadow-lg">
                {more > 0 ? (
                  <Link href="/notifications?show=unread" className="font-medium text-brand-700 hover:underline">
                    {t('and {n} more', { n: more })}
                  </Link>
                ) : (
                  <span />
                )}
                <button type="button" onClick={dismissAll} className="font-medium text-slate-500 hover:text-slate-800">
                  {t('Close them all')}
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * On the page of an order or a request: what a customer sent has been shown by drawing the page,
 * so the notifications about it are read. That happens when the person goes there, not when the
 * page brings itself up to date with something that has only just arrived: that stays unread, in
 * front of them, until they say they have seen it or come back to the page.
 */
export function SeenOnOpen({ ids }: { ids: string[] }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const latest = useRef(ids);
  useEffect(() => {
    latest.current = ids;
  }, [ids]);
  useEffect(() => {
    const seen = () => {
      // Opened in a tab nobody has looked at yet: it counts once they do.
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', seen);
      const now = latest.current;
      if (now.length === 0) return;
      void seenAction(now, true)
        .then(() => Promise.all([refreshNews(true), refreshCounts(true)]))
        .catch(() => undefined);
    };
    seen();
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [pathname, search]);
  return null;
}
