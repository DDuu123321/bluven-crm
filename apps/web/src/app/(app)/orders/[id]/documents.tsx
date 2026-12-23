import Link from 'next/link';
import { DOC_TYPE, formatBytes, getHandoffChecklist, getOrderDocuments, getOrderRetention, listReusableDocuments, type Ctx, type OrderHeader } from '@bluven/core';
import { rich, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FormMessage, Modal, SubmitButton } from '@/components/client';
import { DocTile } from '@/components/doc-tile';
import { Uploader } from '@/components/uploader';
import { Alert, Badge, Card, CardBody, CardHeader, Checkbox, Label, Select } from '@/components/ui';
import { fmtDate } from '@/lib/fmt';
import { changeDocumentTypeAction, deleteDocumentAction, deleteExpiringAction, keepDocumentsAction, reuseDocumentsAction } from './actions';

export async function DocumentsTab({ ctx, header, editable, staff }: { ctx: Ctx; header: OrderHeader; editable: boolean; staff: boolean }) {
  const { order } = header;
  const [{ types, documents, superseded }, reusable, checklist, retention] = await Promise.all([
    getOrderDocuments(ctx, order.id),
    editable ? listReusableDocuments(ctx, order.id) : Promise.resolve([]),
    getHandoffChecklist(ctx.db, order.id),
    getOrderRetention(ctx, order.id),
  ]);
  const due = retention && (retention.status === 'DUE' || retention.status === 'PAST') ? retention : null;
  const many = (due?.expiring.length ?? 0) !== 1;
  const missing = new Set(checklist.items.filter((i) => !i.ok && i.typeId).map((i) => i.typeId));
  const movable = types.filter((t) => !t.isSystem);
  const base = `/orders/${order.id}`;

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        {t('Files can be added at any stage. Items marked')}{' '}<Badge tone="amber">{t('Required')}</Badge>{' '}{t('must be here before the order can go to operations. Photos of the site belong to the property, so a later order at the same address can reuse them.')}
      </p>

      {due && (
        <Card id="retention">
          <CardHeader
            title={
              due.status === 'PAST'
                ? (many ? t('The retention period of {n} documents ended on {date}', { n: due.expiring.length, date: fmtDate(due.deadline) }) : t('The retention period of {n} document ended on {date}', { n: due.expiring.length, date: fmtDate(due.deadline) }))
                : (many ? t('{n} documents reach the end of their retention period on {date}', { n: due.expiring.length, date: fmtDate(due.deadline) }) : t('{n} document reaches the end of its retention period on {date}', { n: due.expiring.length, date: fmtDate(due.deadline) }))
            }
            description={due.autoDeleteAt ? many ? t('This order ended on {date}. If nobody decides, they are deleted automatically on {date2}.', { date: fmtDate(due.endedAt), date2: fmtDate(due.autoDeleteAt) }) : t('This order ended on {date}. If nobody decides, it is deleted automatically on {date2}.', { date: fmtDate(due.endedAt), date2: fmtDate(due.autoDeleteAt) }) : t('This order ended on {date}. Nothing is deleted until someone decides.', { date: fmtDate(due.endedAt) })}
            actions={due.status === 'PAST' ? <Badge tone="red">{t('Past')}</Badge> : <Badge tone="amber">{t('Soon')}</Badge>}
          />
          <CardBody className="space-y-3">
            <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
              {due.expiring.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0 truncate text-slate-900">{d.fileName}</span>
                  <span className="text-xs text-slate-500">
                    {t('{typeLabel} · {size} · period ends {date}', { typeLabel: t(d.typeLabel), size: formatBytes(d.sizeBytes), date: fmtDate(d.deadline) })}
                  </span>
                </li>
              ))}
            </ul>
            {staff ? (
              <div className="flex flex-wrap items-start gap-3">
                <ActionButton action={keepDocumentsAction.bind(null, order.id)} variant="primary">
                  {t('Keep for another year')}
                </ActionButton>
                <ActionButton
                  action={deleteExpiringAction.bind(null, order.id)}
                  variant="danger"
                  confirm={many ? t('Delete {n} documents of {orderNo}? They disappear from the order now and the files are removed from the server in 30 days.', { n: due.expiring.length, orderNo: order.orderNo }) : t('Delete {n} document of {orderNo}? It disappears from the order now and the file is removed from the server in 30 days.', { n: due.expiring.length, orderNo: order.orderNo })}
                >
                  {t('Delete now')}
                </ActionButton>
              </div>
            ) : null}
            <p className="text-xs text-slate-500">{t('The signed contract and the deposit proof are never part of this: they are kept for good.')}</p>
          </CardBody>
        </Card>
      )}
      {retention?.status === 'KEPT' && retention.deadline && (
        <p className="text-sm text-slate-500">
          {t('This order ended on {date}. Its documents are kept until at least {date2}; you will be reminded {reminderDays} days before.', { date: fmtDate(retention.endedAt), date2: fmtDate(retention.deadline), reminderDays: retention.reminderDays })}
        </p>
      )}

      {reusable.length > 0 && (
        <Card>
          <CardHeader title={t('Site photos from an earlier order at this address')} description={t('Check the dates: reuse only what still shows the site as it is today.')} />
          <CardBody>
            <ActionForm action={reuseDocumentsAction.bind(null, order.id)} className="space-y-3">
              <ul className="grid gap-2 sm:grid-cols-2">
                {reusable.map((d) => (
                  <li key={d.id} className="rounded-md border border-slate-200 p-2.5">
                    <Checkbox
                      name="documentId"
                      value={d.id}
                      label={
                        <>
                          <span className="font-medium text-slate-900">{d.fileName}</span>
                          <span className="block text-xs text-slate-500">
                            {d.takenAt ? t('{typeLabel} · from {fromOrderNo} · taken {date} · {size}', { typeLabel: t(d.typeLabel), fromOrderNo: d.fromOrderNo, date: fmtDate(d.takenAt), size: formatBytes(d.sizeBytes) }) : t('{typeLabel} · from {fromOrderNo} · uploaded {date} · {size}', { typeLabel: t(d.typeLabel), fromOrderNo: d.fromOrderNo, date: fmtDate(d.createdAt), size: formatBytes(d.sizeBytes) })}
                          </span>
                        </>
                      }
                    />
                  </li>
                ))}
              </ul>
              <FormMessage />
              <SubmitButton variant="secondary">{t('Reuse selected')}</SubmitButton>
            </ActionForm>
          </CardBody>
        </Card>
      )}

      {types.map((type) => {
        const docs = documents.filter((d) => d.typeId === type.id);
        const setAside = superseded.filter((d) => d.typeId === type.id);
        const viaFlow = type.key === DOC_TYPE.signedContract || type.key === DOC_TYPE.depositProof || type.key === DOC_TYPE.quote || type.key === DOC_TYPE.invoice;
        if (viaFlow && docs.length === 0 && setAside.length === 0) return null;
        return (
          <Card key={type.id} id={`type-${type.key}`}>
            <CardHeader
              title={
                <span className="flex flex-wrap items-center gap-2">
                  {t(type.label)}
                  {type.isRequiredForHandoff && (missing.has(type.id) ? <Badge tone="amber">{t('Required · missing')}</Badge> : <Badge tone="green">{t('Required · done')}</Badge>)}
                  <span className="text-xs font-normal text-slate-400">{type.scope === 'PROPERTY' ? t('belongs to the property') : t('belongs to this order')}</span>
                </span>
              }
              description={t(type.description)}
            />
            <CardBody className="space-y-3">
              {docs.length > 0 && (
                <ul className="grid gap-2 md:grid-cols-2">
                  {docs.map((d) => (
                    <DocTile
                      key={d.id}
                      doc={{ id: d.id, fileName: d.fileName, mimeType: d.mimeType, sizeBytes: d.sizeBytes, hasThumb: !!d.thumbKey, createdAt: d.createdAt, takenAt: d.takenAt, uploadedBy: d.uploadedBy?.name, source: d.source, note: d.note }}
                      actions={
                        <>
                          {d.replaces && (
                            <a href={`/api/documents/${d.replaces.id}`} target="_blank" rel="noreferrer" className="font-medium text-slate-500 hover:underline" title={t('{fileName}, added {date}', { fileName: d.replaces.fileName, date: fmtDate(d.replaces.createdAt) })}>
                              {t('Previous version')}
                            </a>
                          )}
                          {editable && !viaFlow && (
                          <>
                            <Modal trigger={t('Replace')} title={t('Replace {fileName}', { fileName: d.fileName })} description={t('The new file becomes the current version. The old one is kept in the history.')} variant="link">
                              <Uploader endpoint={`/api${base}/documents?typeId=${type.id}&replaces=${d.id}`} multiple={false} label={t('Choose the new file')} />
                            </Modal>
                            <Modal trigger={t('Move')} title={t('Move {fileName}', { fileName: d.fileName })} variant="link">
                              <ActionForm action={changeDocumentTypeAction.bind(null, d.id)} className="space-y-4">
                                <div>
                                  <Label htmlFor={`move-${d.id}`}>{t('Move to')}</Label>
                                  <Select id={`move-${d.id}`} name="typeId" defaultValue={type.id}>
                                    {movable.map((to) => (
                                      <option key={to.id} value={to.id}>
                                        {t(to.label)}
                                      </option>
                                    ))}
                                  </Select>
                                </div>
                                <FormMessage />
                                <div className="flex justify-end gap-2">
                                  <CancelButton />
                                  <SubmitButton>{t('Move')}</SubmitButton>
                                </div>
                              </ActionForm>
                            </Modal>
                            <ActionButton action={deleteDocumentAction.bind(null, d.id)} confirm={t('Delete {fileName}?', { fileName: d.fileName })} variant="link-danger">
                              {t('Delete')}
                            </ActionButton>
                          </>
                          )}
                        </>
                      }
                    />
                  ))}
                </ul>
              )}
              {setAside.length > 0 && (
                <details className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
                  <summary className="cursor-pointer text-xs font-medium text-slate-600">
                    {type.key === DOC_TYPE.signedContract ? t('No longer current ({n}): kept as a record of a signed copy that was removed or replaced', { n: setAside.length }) : type.key === DOC_TYPE.quote ? t('No longer current ({n}): kept as a record of a proposal file that was replaced', { n: setAside.length }) : t('No longer current ({n}): kept as a record of a deposit record that was withdrawn', { n: setAside.length })}
                  </summary>
                  <ul className="mt-2 space-y-1">
                    {setAside.map((d) => (
                      <li key={d.id} className="flex flex-wrap items-baseline gap-x-2 text-xs text-slate-500">
                        <a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer" className="font-medium text-slate-700 hover:underline">
                          {d.fileName}
                        </a>
                        <span>
                          {d.supersededAt ? t('{size} · added {date} · set aside {date2}', { size: formatBytes(d.sizeBytes), date: fmtDate(d.createdAt), date2: fmtDate(d.supersededAt) }) : t('{size} · added {date}', { size: formatBytes(d.sizeBytes), date: fmtDate(d.createdAt) })}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {viaFlow ? (
                <p className="text-xs text-slate-500">
                  {rich(t('Managed from the <a>Proposal & deposit</a> tab.'), {
                  a: (text) => (
                <Link href={`${base}?tab=deal`} className="font-medium text-brand-700 hover:underline">
                  {text}
                </Link>
              ),
                })}
                </p>
              ) : editable ? (
                <Uploader endpoint={`/api${base}/documents?typeId=${type.id}`} compact={docs.length > 0} />
              ) : (
                docs.length === 0 && <p className="text-sm text-slate-400">{t('No files.')}</p>
              )}
            </CardBody>
          </Card>
        );
      })}
      {!editable && documents.length === 0 && <Alert tone="slate">{t('No files have been added to this order.')}</Alert>}
    </div>
  );
}
