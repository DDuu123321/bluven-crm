import Link from 'next/link';
import type { Metadata } from 'next';
import { PASSWORD_LINK_GONE, PASSWORD_MIN_LENGTH, passwordLinkOwner } from '@bluven/core';
import { getDb } from '@bluven/db';
import { retell, t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { Input, Label } from '@/components/ui';
import { pageTitle, settleLanguage } from '@/lib/session';
import { chooseNewPasswordAction } from '../actions';
import { SignInFrame } from '../frame';

/** The address of this page holds the link. It is not passed on to any other site, and not for search engines. */
export async function generateMetadata(): Promise<Metadata> {
  return { ...(await pageTitle('Choose a new password')()), referrer: 'no-referrer', robots: { index: false, follow: false } };
}

export default async function NewPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  await settleLanguage();
  const { token = '' } = await searchParams;
  // Looking at the page does not use the link up: only setting a password does.
  const owner = await passwordLinkOwner(getDb(), token);
  return (
    <SignInFrame title={t('Choose a new password')} lead={owner ? t('For the account {email}', { email: owner.email }) : undefined}>
      {owner ? (
        <ActionForm action={chooseNewPasswordAction} keepValues className="space-y-4">
          <FormMessage />
          <input type="hidden" name="token" value={token} />
          <div>
            <Label htmlFor="next">{t('New password')}</Label>
            <Input id="next" name="next" type="password" autoComplete="new-password" required autoFocus minLength={PASSWORD_MIN_LENGTH} className="h-10" />
            <p className="mt-1 text-xs text-slate-500">{t('At least {PASSWORD_MIN_LENGTH} characters.', { PASSWORD_MIN_LENGTH })}</p>
            <FieldError name="next" />
          </div>
          <div>
            <Label htmlFor="confirm">{t('New password again')}</Label>
            <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required className="h-10" />
            <FieldError name="confirm" />
          </div>
          <SubmitButton className="h-10 w-full">{t('Set the password')}</SubmitButton>
        </ActionForm>
      ) : (
        <>
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200 ring-inset">
            {retell(PASSWORD_LINK_GONE)}
          </p>
          <p className="mt-4 text-sm">
            <Link href="/login/forgot" className="font-medium text-brand-700 hover:underline">
              {t('Ask for a new link')}
            </Link>
          </p>
        </>
      )}
      <p className="mt-6 text-xs">
        <Link href="/login" className="font-medium text-brand-700 hover:underline">
          {t('Back to sign in')}
        </Link>
      </p>
    </SignInFrame>
  );
}
