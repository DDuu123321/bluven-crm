import { getOrderDocuments } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton } from '@/components/client';
import { DocTile } from '@/components/doc-tile';
import { Card, CardBody, CardHeader } from '@/components/ui';
import { Uploader } from '@/components/uploader';
import { deleteDocumentAction } from '../../../orders/[id]/actions';
import type { OpsOrder } from './order';

/** The folder of the order: what sales collected, and what operations adds. */
export async function DocumentsTab({ o }: { o: OpsOrder }) {
  const { ctx, user, order, canAddFiles } = o;
  const { documents, types } = await getOrderDocuments(ctx, order.id);
  return (
    <Card id="documents">
      <CardHeader
        title={t('Documents')}
        description={
          canAddFiles
            ? o.arranges
              ? t('Add what you get from the customer or the installer. Of what you add, sales sees only the certificate of compliance.')
              : t('Everything on file for this order. What you add here, operations and the managers see as well; sales does not.')
            : t('The files as they are now.')
        }
      />
      <CardBody className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-2">
        {types
          .filter((type) => documents.some((d) => d.typeId === type.id) || (canAddFiles && !type.isSystem))
          .map((type) => (
            <div key={type.id} id={`folder-${type.key}`} className="min-w-0 scroll-mt-24 rounded-md outline-brand-400 target:outline-2 target:outline-offset-8">
              <p className="mb-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">{t(type.label)}</p>
              <ul className="space-y-2">
                {documents
                  .filter((d) => d.typeId === type.id)
                  .map((d) => (
                    <DocTile
                      key={d.id}
                      doc={{ id: d.id, fileName: d.fileName, mimeType: d.mimeType, sizeBytes: d.sizeBytes, hasThumb: !!d.thumbKey, createdAt: d.createdAt, takenAt: d.takenAt, uploadedBy: d.uploadedBy?.name, source: d.source, note: d.note }}
                      actions={
                        canAddFiles && !type.isSystem && d.uploadedById === user.id ? (
                          <ActionButton action={deleteDocumentAction.bind(null, d.id)} variant="link-danger" confirm={t('Remove “{fileName}” from this order?', { fileName: d.fileName })}>
                            {t('Remove')}
                          </ActionButton>
                        ) : undefined
                      }
                    />
                  ))}
              </ul>
              {canAddFiles && !type.isSystem && (
                <div className="mt-2">
                  <Uploader endpoint={`/api/orders/${order.id}/documents?typeId=${type.id}`} compact />
                </div>
              )}
            </div>
          ))}
        {documents.length === 0 && !canAddFiles && <p className="text-sm text-slate-500">{t('No files.')}</p>}
      </CardBody>
    </Card>
  );
}
