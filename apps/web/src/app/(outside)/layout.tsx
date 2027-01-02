// The pages that are opened without signing in, each by an address that cannot be guessed: the
// customer's page of their order, and the sheet an electrician has of one visit. They are in
// English whatever language somebody of the company reads the CRM in, like every letter to a
// customer. That is why their words are written as they are and do not go through t().
import type { ReactNode } from 'react';
import { SaidOnPage } from '@/components/client';
import { LanguageProvider } from '@/i18n/language-context';

export default function OutsideLayout({ children }: { children: ReactNode }) {
  return (
    <LanguageProvider language="en">
      <div lang="en-AU" className="min-h-screen text-[15px] leading-relaxed">
        {children}
      </div>
      <SaidOnPage />
    </LanguageProvider>
  );
}
