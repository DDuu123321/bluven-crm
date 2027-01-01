import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can } from '@bluven/core';
import { listEmailTemplates } from '@bluven/integrations';
import { t } from '#i18n';
import { AddTemplate, TemplateList } from '@/components/email-templates';
import { CardBody, PageHeader } from '@/components/ui';
import { sentenceGap } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { deleteTemplateAction, saveTemplateAction } from '../actions';

export const generateMetadata = pageTitle('Email templates');

/** The texts everybody who writes to customers finds. */
export default async function EmailTemplatesPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'config.manage')) notFound();
  const templates = await listEmailTemplates(ctx);

  return (
    <>
      <PageHeader
        title={t('Email templates')}
        description={t('Ready-made texts for everybody who writes to customers. Whoever picks one gets it with the customer’s name and address filled in, and changes it as needed before sending.')}
        actions={<AddTemplate save={saveTemplateAction.bind(null, 'new')} />}
      />
      <TemplateList
        templates={templates}
        save={(id) => saveTemplateAction.bind(null, id)}
        remove={(id) => deleteTemplateAction.bind(null, id)}
        empty={t('Add the texts your team writes again and again: the first reply to an enquiry, the request for a bill and photos, the follow-up on a quote.')}
      />
      <CardBody className="px-0 text-xs text-slate-500">
        {t('A template is a starting point. Nothing is sent until whoever writes has read the e-mail and pressed Send.')}
        {sentenceGap()}
        {t('Each person can keep templates of their own as well.')}
        {sentenceGap()}
        <Link href="/account/templates" className="font-medium text-brand-700 hover:underline">
          {t('My templates')}
        </Link>
      </CardBody>
    </>
  );
}
