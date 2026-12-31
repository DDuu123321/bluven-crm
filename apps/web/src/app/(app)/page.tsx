import { redirect } from 'next/navigation';
import { hasWorkbench } from '@bluven/core';
import { requireSession } from '@/lib/session';

/** Sends each person to the page they work from: the workbench. Somebody without a role has only what they are told. */
export default async function Home() {
  const { user } = await requireSession();
  redirect(hasWorkbench(user) ? '/work' : '/notifications');
}
