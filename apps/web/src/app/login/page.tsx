import Link from 'next/link';
import { redirect } from 'next/navigation';
import { passwordLinkMailbox } from '@bluven/integrations';
import { getDb } from '@bluven/db';
import { t } from '#i18n';
import { ActionForm, FormMessage, SubmitButton } from '@/components/client';
import { Input, Label } from '@/components/ui';
import { getCurrentUser, pageTitle, settleLanguage } from '@/lib/session';
import { loginAction } from './actions';
import { SignInFrame } from './frame';

export const generateMetadata = pageTitle('Sign in');

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ changed?: string }> }) {
  if (await getCurrentUser()) redirect('/');
  await settleLanguage();
  const { changed } = await searchParams;
  // A link by e-mail needs a mailbox to go out from. Without one, an administrator is who helps.
  const byEmail = !!(await passwordLinkMailbox(getDb()));
  return (
    <SignInFrame title={t('Welcome back')} lead={t('Sign in to continue')}>
      {changed !== undefined && (
        <p role="status" className="mb-4 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-700 ring-1 ring-emerald-200 ring-inset">
          {t('Your new password is set. Sign in with it.')}
        </p>
      )}
      <ActionForm action={loginAction} keepValues className="space-y-4">
        <FormMessage />
        <div>
          <Label htmlFor="email">{t('Email')}</Label>
          <Input id="email" name="email" type="email" autoComplete="username" required autoFocus className="h-10" />
        </div>
        <div>
          <Label htmlFor="password">{t('Password')}</Label>
          <Input id="password" name="password" type="password" autoComplete="current-password" required className="h-10" />
        </div>
        <SubmitButton className="h-10 w-full" pendingLabel={t('Signing in…')}>
          {t('Sign in')}
        </SubmitButton>
      </ActionForm>
      <p className="mt-6 text-xs text-slate-500">
        {byEmail ? (
          <Link href="/login/forgot" className="font-medium text-brand-700 hover:underline">
            {t('Forgot your password?')}
          </Link>
        ) : (
          t('Forgot your password? Ask an administrator to reset it.')
        )}
      </p>
    </SignInFrame>
  );
}
