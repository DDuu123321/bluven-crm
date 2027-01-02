'use server';

import { refresh } from 'next/cache';
import { saveXeroChoices } from '@bluven/core';
import { disconnectXero, readXeroListsNow } from '@bluven/integrations';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { str } from '@/lib/form';

/** Where the invoices are booked in Xero, and how they arrive there. */
export async function saveXeroChoicesAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await saveXeroChoices(ctx, {
      saleAccount: str(formData, 'saleAccount'),
      saleTaxType: str(formData, 'saleTaxType'),
      rebateAccount: str(formData, 'rebateAccount'),
      rebateTaxType: str(formData, 'rebateTaxType'),
      arriveAs: str(formData, 'arriveAs'),
    });
    return { message: 'Saved.' };
  });
}

export async function readXeroListsAction(): Promise<ActionResult> {
  const result = await runAction(async (ctx) => {
    await readXeroListsNow(ctx);
    return { message: 'Read. The lists below are up to date.' };
  });
  // What went wrong can be the connection itself, and the page says how that stands.
  if (!result.ok) refresh();
  return result;
}

export async function disconnectXeroAction(): Promise<ActionResult> {
  return runAction(async (ctx) => {
    const { withdrawn } = await disconnectXero(ctx);
    return {
      message: withdrawn
        ? 'Disconnected.'
        : 'Disconnected: the CRM no longer has access. Xero did not confirm that the permission is gone on its side too; to be sure, remove the CRM under Connected apps in Xero.',
    };
  });
}
