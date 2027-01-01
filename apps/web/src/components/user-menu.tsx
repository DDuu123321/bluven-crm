'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronsUpDown, FileText, KeyRound, LogOut, Mail } from 'lucide-react';
import { t } from '#i18n';
import { logoutAction } from '@/app/login/actions';
import type { ThemePref } from '@/lib/theme';
import { ActionButton, useCloseAway } from './client';
import { LanguageSwitch } from './language-switch';
import { ThemeSwitch } from './theme-switch';

const item = 'flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900';

export function UserMenu({ name, roles, mailbox, theme }: { name: string; roles: string; mailbox?: boolean; theme: ThemePref }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDetailsElement>(null);
  useCloseAway(ref, open, setOpen);
  return (
    <details ref={ref} open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="relative">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-slate-200/50 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white shadow-button">
          {name.slice(0, 1).toUpperCase()}
        </span>
        <span className="text-left leading-tight">
          <span className="block font-medium text-slate-800">{name}</span>
          <span className="block text-xs text-slate-500">{roles}</span>
        </span>
        <ChevronsUpDown aria-hidden className="size-3.5 text-slate-400" strokeWidth={1.75} />
      </summary>
      <div
        className="absolute right-0 z-20 mt-1.5 w-60 rounded-xl border border-slate-200 bg-surface p-1.5 shadow-lg"
        onClick={(e) => {
          // A link leads to another page, which the menu would stand in front of.
          if ((e.target as HTMLElement).closest('a')) setOpen(false);
        }}
      >
        {mailbox && (
          <>
            <Link href="/account/email" className={item}>
              <Mail aria-hidden className="size-4 text-slate-400" strokeWidth={1.75} />
              {t('Mailbox')}
            </Link>
            <Link href="/account/templates" className={item}>
              <FileText aria-hidden className="size-4 text-slate-400" strokeWidth={1.75} />
              {t('My templates')}
            </Link>
          </>
        )}
        <Link href="/account/password" className={item}>
          <KeyRound aria-hidden className="size-4 text-slate-400" strokeWidth={1.75} />
          {t('Change password')}
        </Link>
        <div className="my-1.5 border-t border-slate-100" />
        <LanguageSwitch />
        <ThemeSwitch initial={theme} />
        <div className="my-1.5 border-t border-slate-100" />
        <ActionButton action={logoutAction} variant="ghost" className="w-full justify-start gap-2.5 px-2 font-normal text-slate-700">
          <LogOut aria-hidden className="size-4 text-slate-400" strokeWidth={1.75} />
          {t('Sign out')}
        </ActionButton>
      </div>
    </details>
  );
}
