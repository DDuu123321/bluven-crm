import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import '@fontsource-variable/inter';
import './globals.css';
import { THEME_COOKIE, THEME_SCRIPT, parseThemePref } from '@/lib/theme';

export const metadata: Metadata = {
  title: { default: 'Bluven CRM', template: '%s · Bluven CRM' },
  description: 'Sales CRM for Bluven',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f5f7fa' },
    { media: '(prefers-color-scheme: dark)', color: '#0a1220' },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const pref = parseThemePref((await cookies()).get(THEME_COOKIE)?.value);
  return (
    // The head script may switch data-theme before React takes over, hence the warning is suppressed.
    <html lang="en-AU" data-theme={pref === 'dark' ? 'dark' : 'light'} data-theme-pref={pref} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
