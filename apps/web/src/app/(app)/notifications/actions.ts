'use server';

import { markNotificationsRead, setDailySummary } from '@bluven/core';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { bool } from '@/lib/form';

export async function markAllReadAction() {
  return runAction(async (ctx) => {
    await markNotificationsRead(ctx, 'all');
  });
}

/**
 * Reads the notifications about something the person has just been shown, or says they have seen.
 * `quietly` leaves the page as it is: it is the page that has just shown them.
 */
export async function seenAction(ids: string[], quietly?: boolean): Promise<ActionResult> {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200 || !ids.every((id) => validArgs(id))) return INVALID_REQUEST;
  return runAction(
    async (ctx) => {
      await markNotificationsRead(ctx, ids);
    },
    { refresh: quietly !== true },
  );
}

export async function dailySummaryAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const on = bool(formData, 'dailySummary');
    await setDailySummary(ctx, on);
    return { message: on ? 'Saved. Your first summary comes tomorrow morning.' : 'Saved. You get an e-mail for each notification again.' };
  });
}
