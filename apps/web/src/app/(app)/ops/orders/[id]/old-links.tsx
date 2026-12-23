'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';

/** The parts of the page that have moved to a section of their own, by the start of their name in an address. */
const MOVED: [name: string, tab: string][] = [
  ['mail', 'email'],
  ['notices', 'email'],
  ['equipment', 'goods'],
  ['cost', 'goods'],
  ['documents', 'documents'],
  ['folder-', 'documents'],
];

/**
 * Takes a link from before the page had sections to the right one: notifications and e-mails keep
 * the address they were written with. The server does not get to see that part of an address.
 */
export function OldLinks() {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    const name = window.location.hash.slice(1);
    const tab = MOVED.find(([start]) => name.startsWith(start))?.[1];
    if (tab) router.replace(`${pathname}?tab=${tab}#${name}`);
  }, [router, pathname]);
  return null;
}
