'use server';

import { createEmailTemplate, deleteEmailTemplate, templateFromLetter, updateEmailTemplate } from '@bluven/integrations';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { str } from '@/lib/form';

/** Adds a template of the person's own, or changes one. */
export async function saveOwnTemplateAction(id: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(id, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const input = { name: str(formData, 'name'), subject: str(formData, 'subject'), body: String(formData.get('body') ?? ''), isActive: true, sortOrder: 0 };
    if (id === 'new') await createEmailTemplate(ctx, input, 'OWN');
    else await updateEmailTemplate(ctx, { id, ...input }, 'OWN');
    return { message: id === 'new' ? `Kept among your templates: “${input.name.trim()}”.` : 'Saved.' };
  });
}

export async function deleteOwnTemplateAction(id: string): Promise<ActionResult> {
  if (!validArgs(id)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await deleteEmailTemplate(ctx, { id }, 'OWN');
  });
}

/** Reads a letter that is being written as a text to use again. Nothing is saved. */
export async function letterAsTemplateAction(kind: 'order' | 'request', id: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(kind, id, formData) || (kind !== 'order' && kind !== 'request')) return INVALID_REQUEST;
  return runAction(
    async (ctx) => {
      const draft = await templateFromLetter(ctx, kind === 'order' ? { orderId: id } : { requestId: id }, { subject: str(formData, 'subject'), bodyHtml: String(formData.get('bodyHtml') ?? '') });
      return { data: { ...draft } };
    },
    { refresh: false },
  );
}
