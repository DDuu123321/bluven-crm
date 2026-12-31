import { redirect } from 'next/navigation';
import { can, hasWorkbench } from '@bluven/core';
import { requireSession } from '@/lib/session';

/** Sends each person to the page they work from: the workbench, for everybody who has one. */
export default async function Home() {
  const { user } = await requireSession();
  if (hasWorkbench(user)) redirect('/work');
  if (can(user, 'finance.deposits')) redirect('/finance');
  if (can(user, 'support.work')) redirect('/support');
  if (can(user, 'admin.users')) redirect('/settings/users');
  redirect('/notifications');
}
