import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can } from '@bluven/core';
import { listEmailTemplates } from '@bluven/integrations';
import { t } from '#i18n';
import { AddTemplate, TemplateList } from '@/components/email-templates';
import { CardBody, PageHeader } from '@/components/ui';
import { sentenceGap } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { deleteOwnTemplateAction, saveOwnTemplateAction } from './actions';

export const generateMetadata = pageTitle('My templates');

/** The texts a person keeps for their own e-mails to customers. */
export default async function OwnTemplatesPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'mail.connect')) notFound();
  const templates = await listEmailTemplates(ctx, 'OWN');

  return (
    <>
      <PageHeader
        title={t('My templates')}
        description={t('Texts of your own for e-mails to customers. You find them first when you write, and nobody else sees them.')}
        actions={<AddTemplate own save={saveOwnTemplateAction.bind(null, 'new')} />}
      />
      <TemplateList
        own
        templates={templates}
        save={(id) => saveOwnTemplateAction.bind(null, id)}
        remove={(id) => deleteOwnTemplateAction.bind(null, id)}
        empty={t('Add a text here, or write an e-mail to a customer and press “Keep as my template” under it.')}
      />
      <CardBody className="px-0 text-xs text-slate-500">
        {t('A template is a starting point. Nothing is sent until whoever writes has read the e-mail and pressed Send.')}
        {can(user, 'config.manage') && (
          <>
            {sentenceGap()}
            <Link href="/settings/email-templates" className="font-medium text-brand-700 hover:underline">
              {t('Templates for everybody')}
            </Link>
          </>
        )}
      </CardBody>
    </>
  );
}
