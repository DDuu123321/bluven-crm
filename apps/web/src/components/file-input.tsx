'use client';

import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { t } from '#i18n';
import { cx } from './ui';

/**
 * A field to choose files with. The browser labels its own button in the language of the computer,
 * whatever the language of the page, so the button and the names of the files are drawn here. The
 * field itself lies over them, unseen: a click, the keyboard and a dropped file reach it as usual.
 */
export function FileInput({ multiple, className, ...props }: Omit<ComponentProps<'input'>, 'type' | 'onChange'>) {
  const input = useRef<HTMLInputElement>(null);
  const [names, setNames] = useState<string[]>([]);

  // A form that was saved empties its fields.
  useEffect(() => {
    const form = input.current?.form;
    const clear = () => setNames([]);
    form?.addEventListener('reset', clear);
    return () => form?.removeEventListener('reset', clear);
  }, []);

  return (
    <span className={cx('group relative flex items-center gap-3 rounded-md text-sm text-slate-700 focus-within:ring-3 focus-within:ring-brand-500/15', className)}>
      <span aria-hidden className="shrink-0 rounded-md border border-slate-300 bg-surface px-3 py-1.5 font-medium group-hover:bg-slate-50">
        {multiple ? t('Choose files') : t('Choose file')}
      </span>
      <span aria-hidden className={cx('min-w-0 truncate', names.length === 0 && 'text-slate-500')}>
        {names.join(t(', ')) || t('No file chosen')}
      </span>
      <input
        {...props}
        ref={input}
        type="file"
        multiple={multiple}
        onChange={(e) => setNames(Array.from(e.target.files ?? [], (f) => f.name))}
        className="absolute inset-0 w-full cursor-pointer opacity-0"
      />
    </span>
  );
}
