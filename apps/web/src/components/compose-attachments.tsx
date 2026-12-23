'use client';

// The attachments of a message. Files already in the order are ticked; files from the computer
// are uploaded into the order's documents first, then go with the message like any other. So
// whatever was sent to the customer is also kept on the order.
import { useRouter } from 'next/navigation';
import { Paperclip } from 'lucide-react';
import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { t } from '#i18n';
import { uploadFile } from './uploader';
import { buttonClass, cx } from './ui';

export interface AttachableDocument {
  id: string;
  fileName: string;
  label: string;
  sizeBytes: number;
}

export interface AttachmentUpload {
  /** Where a file is uploaded into the order, without the query string. */
  url: string;
  /** The kinds of document a file from the computer can be filed as. */
  types: { id: string; label: string }[];
  defaultTypeId: string;
}

/** What one message may carry. The server checks it again. */
const LIMIT_BYTES = 20 * 1024 * 1024;

const size = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

interface Progress {
  name: string;
  progress: number;
  error?: string;
}

export function ComposeAttachments({ documents, upload, note }: { documents: AttachableDocument[]; upload: AttachmentUpload | null; note?: string }) {
  const router = useRouter();
  const box = useRef<HTMLFieldSetElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const typeSelect = useId();
  // Uploaded here, newest first, until the page has them among the order's documents.
  const [added, setAdded] = useState<AttachableDocument[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [typeId, setTypeId] = useState(upload?.defaultTypeId ?? '');
  const [busy, setBusy] = useState<Progress[]>([]);
  const [failed, setFailed] = useState<Progress[]>([]);
  const [over, setOver] = useState(false);

  // A sent message leaves nothing ticked behind.
  useEffect(() => {
    const form = box.current?.closest('form');
    const clear = () => {
      setChosen(new Set());
      setFailed([]);
    };
    form?.addEventListener('reset', clear);
    return () => form?.removeEventListener('reset', clear);
  }, []);

  const known = new Set(documents.map((d) => d.id));
  const all = [...added.filter((d) => !known.has(d.id)), ...documents];
  const picked = all.filter((d) => chosen.has(d.id));
  const total = picked.reduce((sum, d) => sum + d.sizeBytes, 0);

  const toggle = (id: string, on: boolean) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  async function send(files: File[]) {
    if (!upload || files.length === 0 || busy.length > 0) return;
    const label = upload.types.find((t) => t.id === typeId)?.label ?? '';
    setFailed([]);
    setBusy(files.map((f) => ({ name: f.name, progress: 0 })));
    const errors: Progress[] = [];
    for (const [index, file] of files.entries()) {
      const result = await uploadFile(`${upload.url}?typeId=${encodeURIComponent(typeId)}&name=${encodeURIComponent(file.name)}`, file, (progress) =>
        setBusy((prev) => prev.map((p, i) => (i === index ? { ...p, progress } : p))),
      );
      const id = result.ok && typeof result.data?.id === 'string' ? result.data.id : null;
      if (id) {
        setAdded((prev) => [{ id, fileName: file.name, label, sizeBytes: file.size }, ...prev]);
        toggle(id, true);
      } else errors.push({ name: file.name, progress: 0, error: result.ok ? t('The server did not say where the file went.') : result.error });
    }
    setBusy([]);
    setFailed(errors);
    if (picker.current) picker.current.value = '';
    // The order's documents now hold the files; the rest of the page shows them too.
    router.refresh();
  }

  function onDrop(event: DragEvent<HTMLFieldSetElement>) {
    if (!upload) return;
    event.preventDefault();
    setOver(false);
    void send(Array.from(event.dataTransfer.files));
  }

  return (
    <fieldset
      ref={box}
      onDragOver={(e) => {
        if (!upload) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cx('rounded-lg border border-slate-200 p-3', over && 'border-brand-400 bg-brand-50/50')}
    >
      <legend className="px-1 text-xs font-medium text-slate-600">{t('Attachments')}</legend>
      {all.length > 0 ? (
        <div className="max-h-44 space-y-1 overflow-y-auto">
          {all.map((d) => (
            <label key={d.id} className="flex items-center gap-2 rounded px-1 py-0.5 text-sm text-slate-700 hover:bg-slate-50">
              <input type="checkbox" name="documentIds" value={d.id} checked={chosen.has(d.id)} onChange={(e) => toggle(d.id, e.target.checked)} className="size-4 rounded border-slate-300" />
              <span className="min-w-0 truncate">{d.fileName}</span>
              <span className="shrink-0 text-xs text-slate-400">
                {d.label} · {size(d.sizeBytes)}
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p className="text-sm text-slate-500">{t('This order has no files yet.')}</p>
      )}

      {busy.length > 0 && (
        <ul className="mt-2 space-y-1" aria-live="polite">
          {busy.map((p, i) => (
            <li key={`${p.name}-${i}`} className="text-xs text-slate-600">
              <div className="flex justify-between gap-2">
                <span className="truncate">{t('Uploading {name}', { name: p.name })}</span>
                <span>{Math.round(p.progress * 100)}%</span>
              </div>
              <div className="mt-0.5 h-1 overflow-hidden rounded bg-slate-100">
                <div className="h-full bg-brand-500 transition-[width]" style={{ width: `${Math.round(p.progress * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {failed.map((p, i) => (
        <p key={`${p.name}-${i}`} className="mt-2 text-xs text-red-600" role="alert">
          {t('{name} was not uploaded: {error}', { name: p.name, error: p.error })}
        </p>
      ))}

      {upload && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <button type="button" onClick={() => picker.current?.click()} disabled={busy.length > 0} className={buttonClass('secondary', 'sm')}>
            <Paperclip className="size-3.5" aria-hidden />
            {busy.length > 0 ? t('Uploading…') : t('Add files from computer')}
          </button>
          <input
            ref={picker}
            type="file"
            multiple
            aria-label={t('Files from computer')}
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => void send(Array.from(e.target.files ?? []))}
          />
          <label htmlFor={typeSelect} className="text-xs text-slate-500">
            {t('Saved in the order’s documents as')}
          </label>
          <select
            id={typeSelect}
            value={typeId}
            onChange={(e) => setTypeId(e.target.value)}
            disabled={busy.length > 0}
            className="h-7 rounded-md border border-slate-200 bg-surface px-2 pr-7 text-xs text-slate-700 focus:border-brand-500 focus:outline-none"
          >
            {upload.types.map((type) => (
              <option key={type.id} value={type.id}>
                {type.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {picked.length > 0 && (
        <p className={cx('mt-2 text-xs', total > LIMIT_BYTES ? 'text-red-600' : 'text-slate-500')}>
          {picked.length === 1 ? total > LIMIT_BYTES ? t('{n} file attached, {value}. That is more than {n2} MB together: the mail service will not take it. Send fewer or smaller files.', { n: picked.length, value: size(total), n2: LIMIT_BYTES / 1024 / 1024 }) : t('{n} file attached, {value}', { n: picked.length, value: size(total) }) : total > LIMIT_BYTES ? t('{n} files attached, {value}. That is more than {n2} MB together: the mail service will not take it. Send fewer or smaller files.', { n: picked.length, value: size(total), n2: LIMIT_BYTES / 1024 / 1024 }) : t('{n} files attached, {value}', { n: picked.length, value: size(total) })}
        </p>
      )}
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
    </fieldset>
  );
}
