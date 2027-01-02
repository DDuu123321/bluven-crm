import { Check, Circle } from 'lucide-react';
import { PACK_PART_LABEL, decidesWhatIsShown, getOrderDocuments, packOf, shownToCustomer, shownToElectrician, type PackPart, type PackView } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton } from '@/components/client';
import { DocTile } from '@/components/doc-tile';
import { Card, CardBody, CardHeader, cx } from '@/components/ui';
import { Uploader } from '@/components/uploader';
import { deleteDocumentAction } from '../../../orders/[id]/actions';
import { showFileAction } from '../../../visits/actions';
import type { OpsOrder } from './order';

/** Where each paper of the handover is put right. The catalogue, with the makers' papers, is operations' to open. */
function packPlace(part: PackPart, base: string, arranges: boolean): string | null {
  switch (part) {
    case 'certificate':
      return `${base}?tab=documents#folder-compliance_certificate`;
    case 'photos':
      return `${base}?tab=documents#folder-installation_photos`;
    case 'invoice':
      return `${base}?tab=invoice`;
    case 'serials':
      return arranges ? `${base}?tab=goods#installed` : `${base}#installed`;
    default:
      return arranges ? '/ops/purchasing/equipment' : null;
  }
}

/** What a customer should have in hand once their system is in, and what of it is there. Most of it puts itself together. */
function PackCard({ pack, base, arranges }: { pack: PackView; base: string; arranges: boolean }) {
  return (
    <Card id="handover">
      <CardHeader
        title={t('What the customer should have in hand')}
        description={pack.there === pack.parts.length ? t('Everything is on their page.') : t('{n} of {m} are on their page. The rest is put in place here.', { n: pack.there, m: pack.parts.length })}
      />
      <CardBody>
        <ul className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2 xl:grid-cols-3">
          {pack.parts.map(({ part, there, lacking }) => {
            const place = there ? null : packPlace(part, base, arranges);
            return (
              <li key={part} className="flex items-start gap-2">
                {there ? <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-green-600" strokeWidth={2.5} /> : <Circle aria-hidden className="mt-0.5 size-4 shrink-0 text-slate-300" />}
                <span className="min-w-0">
                  {place ? (
                    <a href={place} className="font-medium text-brand-700 hover:underline">
                      {t(PACK_PART_LABEL[part])}
                    </a>
                  ) : (
                    <span className={there ? 'text-slate-700' : 'text-slate-500'}>{t(PACK_PART_LABEL[part])}</span>
                  )}
                  <span className="sr-only">{there ? t('There|a paper') : t('Missing|a paper')}</span>
                  {lacking.length > 0 && <span className="block text-xs text-slate-500">{t('Missing for {items}', { items: lacking.join(t(', ')) })}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}

/** Whether one of the two readers outside finds a file on their page. Pressing it turns that round. */
function ShownTo({ id, fileName, to, shown }: { id: string; fileName: string; to: 'CUSTOMER' | 'ELECTRICIAN'; shown: boolean }) {
  const customer = to === 'CUSTOMER';
  return (
    <ActionButton
      action={showFileAction.bind(null, id, to, shown ? 'no' : 'yes')}
      title={
        customer
          ? shown
            ? t('The customer finds “{fileName}” on their page. Press to take it off.', { fileName })
            : t('The customer does not see “{fileName}”. Press to put it on their page.', { fileName })
          : shown
            ? t('The electrician finds “{fileName}” on their page. Press to take it off.', { fileName })
            : t('The electrician does not see “{fileName}”. Press to put it on their page.', { fileName })
      }
      triggerClassName={cx(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset transition-colors',
        shown ? 'bg-green-50 text-green-800 ring-green-600/20 hover:bg-green-100' : 'bg-surface text-slate-400 ring-slate-200 hover:text-slate-700',
      )}
    >
      {shown && <Check aria-hidden className="size-3" strokeWidth={2.5} />}
      {customer ? t('Customer') : t('Electrician')}
    </ActionButton>
  );
}

/** The folder of the order: what sales collected, and what operations adds. */
export async function DocumentsTab({ o, base }: { o: OpsOrder; base: string }) {
  const { ctx, user, order, canAddFiles } = o;
  const [{ documents, types }, pack] = await Promise.all([getOrderDocuments(ctx, order.id), packOf(ctx, order.id)]);
  const decides = decidesWhatIsShown(ctx) && !!o.view;
  return (
    <div className="space-y-4">
      {pack && <PackCard pack={pack} base={base} arranges={o.arranges} />}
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
          actions={decides && documents.length > 0 ? <span className="text-xs text-slate-500">{t('Green: on that person’s page')}</span> : undefined}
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
                          <>
                            {canAddFiles && !type.isSystem && d.uploadedById === user.id && (
                              <ActionButton action={deleteDocumentAction.bind(null, d.id)} variant="link-danger" confirm={t('Remove “{fileName}” from this order?', { fileName: d.fileName })}>
                                {t('Remove')}
                              </ActionButton>
                            )}
                            {decides && (
                              <span className="flex items-center gap-1.5">
                                <ShownTo id={d.id} fileName={d.fileName} to="CUSTOMER" shown={shownToCustomer({ forCustomer: d.forCustomer, typeKey: type.key })} />
                                <ShownTo id={d.id} fileName={d.fileName} to="ELECTRICIAN" shown={shownToElectrician({ forElectrician: d.forElectrician, typeKey: type.key })} />
                              </span>
                            )}
                          </>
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
    </div>
  );
}
