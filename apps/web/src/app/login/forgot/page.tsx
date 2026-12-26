import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PASSWORD_LINK_MINUTES } from '@bluven/core';
import { getDb } from '@bluven/db';
import { passwordLinkMailbox } from '@bluven/integrations';
import { t } from '#i18n';
import { ActionForm, FormMessage, SubmitButton } from '@/components/client';
import { Input, Label } from '@/components/ui';
import { getCurrentUser, pageTitle, settleLanguage } from '@/lib/session';
import { askForPasswordLinkAction } from '../actions';
import { SignInFrame } from '../frame';

export const generateMetadata = pageTitle('Forgot your password?');

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ sent?: string }> }) {
  if (await getCurrentUser()) redirect('/');
  await settleLanguage();
  const { sent } = await searchParams;
  const byEmail = !!(await passwordLinkMailbox(getDb()));
  const asking = byEmail && sent === undefined;
  return (
    <SignInFrame title={t('Forgot your password?')} lead={asking ? t('Enter the email address you sign in with. A link to choose a new password is sent to it.') : undefined}>
      {!byEmail ? (
        <p className="text-sm text-slate-600">{t('The CRM cannot send the link at the moment. Ask an administrator to reset your password.')}</p>
      ) : asking ? (
        <ActionForm action={askForPasswordLinkAction} keepValues className="space-y-4">
          <FormMessage />
          <div>
            <Label htmlFor="email">{t('Email')}</Label>
            <Input id="email" name="email" type="email" autoComplete="username" required autoFocus className="h-10" />
          </div>
          <SubmitButton className="h-10 w-full" pendingLabel={t('Sending the link…')}>
            {t('Send me the link')}
          </SubmitButton>
        </ActionForm>
      ) : (
        <div role="status" className="space-y-3 text-sm text-slate-600">
          <p className="rounded-md bg-emerald-50 px-3 py-2 text-emerald-700 ring-1 ring-emerald-200 ring-inset">{t('If that address has an account here, an e-mail with a link is on its way.')}</p>
          <p>{t('The link works once, for {minutes} minutes.', { minutes: PASSWORD_LINK_MINUTES })}</p>
          <p>{t('Nothing after a few minutes? Look in the spam folder, check the address, or ask an administrator to reset your password.')}</p>
        </div>
      )}
      <p className="mt-6 text-xs">
        <Link href="/login" className="font-medium text-brand-700 hover:underline">
          {t('Back to sign in')}
        </Link>
      </p>
    </SignInFrame>
  );
}
