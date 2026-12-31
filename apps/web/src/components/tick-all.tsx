'use client';

import { useEffect, useRef } from 'react';

const boxes = (form: string, name: string): HTMLInputElement[] => [...document.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][form="${form}"][name="${name}"]`)].filter((box) => !box.disabled);

/** Ticks every box, or clears every one. It writes to the page and not to anything of the component, so it stands outside it. */
function setAll(form: string, name: string, on: boolean): void {
  for (const box of boxes(form, name)) box.checked = on;
}

/** Makes the box at the top say what the boxes below say: all ticked, none, or some. */
function show(top: HTMLInputElement | null, form: string, name: string): void {
  if (!top) return;
  const all = boxes(form, name);
  const ticked = all.filter((box) => box.checked).length;
  top.checked = all.length > 0 && ticked === all.length;
  top.indeterminate = ticked > 0 && ticked < all.length;
}

/**
 * The box at the top of a column of tick boxes: it ticks them all, or clears them all. The boxes
 * below stay plain inputs of the form named here, so the form reads them as it always did.
 */
export function TickAll({ form, name, label }: { form: string; name: string; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const sync = () => show(ref.current, form, name);
    // A form that is reset gives its boxes their first values back only once the event is over.
    const afterReset = () => setTimeout(sync, 0);
    sync();
    document.addEventListener('change', sync);
    document.addEventListener('reset', afterReset);
    return () => {
      document.removeEventListener('change', sync);
      document.removeEventListener('reset', afterReset);
    };
  }, [form, name]);
  return <input ref={ref} type="checkbox" aria-label={label} title={label} className="size-4 rounded border-slate-300 accent-brand-600" onChange={(e) => setAll(form, name, e.currentTarget.checked)} />;
}
