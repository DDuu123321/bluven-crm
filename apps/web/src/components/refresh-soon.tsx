'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Brings the page up to date every fifteen seconds while something on it is about to change by
 * itself, for five minutes at most. Not while a dialog is open or the tab is in the background.
 */
export function RefreshSoon() {
  const router = useRouter();
  useEffect(() => {
    let left = 20;
    const timer = setInterval(() => {
      if (document.hidden || document.querySelector('dialog[open]')) return;
      router.refresh();
      if (--left <= 0) clearInterval(timer);
    }, 15_000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
