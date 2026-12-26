'use client';

// Waiting for the server without holding the page still.
//
// React keeps every transition back until an asynchronous one has ended, and going to another page
// or to another tab is a transition. An action awaited inside `startTransition` therefore leaves
// the page standing still for as long as the server takes: half a minute when the assistant
// writes. So what waits for the server is kept track of here, in plain state.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

// Work that goes on while the person looks at something else, by a name of its own: the button
// that started it still says so when they come back, and nobody asks for the same thing twice.
const going = new Set<string>();
const watchers = new Set<() => void>();
const watch = (watcher: () => void) => {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
};
const tell = () => watchers.forEach((watcher) => watcher());

/** What the work is handed: whether the person is still looking at what started it. */
export type StillHere = () => boolean;

/**
 * Whether something is waiting for the server, and the way to start it. A second start while the
 * first is under way does nothing. `name` is for slow work that is the same wherever on the page it
 * was started: `summary:<order>`, say.
 */
export function useWaiting(name?: string): [boolean, (work: (stillHere: StillHere) => Promise<void>) => void] {
  const [waiting, setWaiting] = useState(false);
  const elsewhere = useSyncExternalStore(
    watch,
    () => (name ? going.has(name) : false),
    () => false,
  );
  const busy = useRef(false);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const start = useCallback(
    (work: (stillHere: StillHere) => Promise<void>) => {
      if (busy.current || (name && going.has(name))) return;
      busy.current = true;
      setWaiting(true);
      if (name) {
        going.add(name);
        tell();
      }
      void work(() => here.current)
        // What the work does with the server's answer is its own to handle; anything else is a fault to be seen.
        .catch((fault: unknown) => console.error(fault))
        .finally(() => {
          busy.current = false;
          if (name) {
            going.delete(name);
            tell();
          }
          if (here.current) setWaiting(false);
        });
    },
    [name],
  );
  return [waiting || elsewhere, start];
}
