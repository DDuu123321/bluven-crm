'use client';

// Interactive pieces: forms that call Server Actions or form endpoints, dialogs and one-click actions.
import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { t } from '#i18n';
import type { ActionFn, ActionResult } from '@/lib/action-types';
import { buttonClass, cx, type ButtonSize, type ButtonVariant } from './ui';
import { useWaiting } from './waiting';

interface FormState {
  pending: boolean;
  result: ActionResult | null;
}
const FormContext = createContext<FormState>({ pending: false, result: null });
const DialogContext = createContext<{ close: () => void } | null>(null);

const NETWORK_ERROR: ActionResult = { ok: false, error: 'Could not reach the server. Check your connection and try again.' };

const SAID = 'crm:said';

/**
 * Says on the page itself what a step did, for a few seconds. A step taken in a dialog closes the
 * dialog, and its words with it: without this, a step that went through looks the same as a
 * dialog that was closed without sending.
 */
export function sayOnPage(message: string, refused = false): void {
  window.dispatchEvent(new CustomEvent(SAID, { detail: { text: message, refused } }));
}

/** Where those words appear. Once, in the frame of the app. */
export function SaidOnPage() {
  const [said, setSaid] = useState<{ at: number; text: string; refused: boolean } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const on = (e: Event) => {
      const { text, refused } = (e as CustomEvent<{ text: string; refused: boolean }>).detail;
      setSaid({ at: Date.now(), text, refused });
      clearTimeout(timer);
      // A refusal stays longer: it has to be read, and there is nothing else on the page that repeats it.
      timer = setTimeout(() => setSaid(null), refused ? 12000 : 7000);
    };
    window.addEventListener(SAID, on);
    return () => {
      window.removeEventListener(SAID, on);
      clearTimeout(timer);
    };
  }, []);
  if (!said) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-16 z-40 flex justify-center px-4">
      <div
        key={said.at}
        role={said.refused ? 'alert' : 'status'}
        className={cx(
          'pointer-events-auto flex max-w-xl items-start gap-3 rounded-lg px-4 py-2.5 text-sm font-medium shadow-lg ring-1 ring-inset',
          said.refused ? 'bg-red-50 text-red-800 ring-red-200' : 'bg-emerald-50 text-emerald-800 ring-emerald-200',
        )}
      >
        <span>{said.text}</span>
        <button type="button" aria-label={t('Dismiss')} className={cx('-mr-1 rounded px-1', said.refused ? 'text-red-700/70 hover:text-red-900' : 'text-emerald-700/70 hover:text-emerald-900')} onClick={() => setSaid(null)}>
          ×
        </button>
      </div>
    </div>
  );
}

async function postForm(endpoint: string, body: FormData): Promise<ActionResult> {
  const res = await fetch(endpoint, { method: 'POST', body });
  try {
    return (await res.json()) as ActionResult;
  } catch {
    return { ok: false, error: t('The server answered with an error ({status}).', { status: res.status }) };
  }
}

export interface ActionFormProps {
  /** A Server Action taking the form data. */
  action?: ActionFn;
  /** Alternatively: a form endpoint that accepts multipart POST (used when files are attached). */
  endpoint?: string;
  children: ReactNode;
  /** For controls elsewhere on the page that belong to this form (their `form` attribute). */
  id?: string;
  className?: string;
  /** Keep the entered values after a successful submit. */
  keepValues?: boolean;
  /** Ask before submitting. */
  confirm?: string;
  /** Leave the enclosing dialog open after success. */
  stayOpen?: boolean;
}

/**
 * A form wired to a Server Action or a form endpoint. Shows field errors next to their fields
 * (via <FieldError>), a summary (via <FormMessage>) and disables <SubmitButton> while pending.
 * Submission is driven from onSubmit so that a failed attempt keeps what the user typed.
 */
export function ActionForm({ action, endpoint, children, id, className, keepValues, confirm, stayOpen }: ActionFormProps) {
  const router = useRouter();
  const dialog = useContext(DialogContext);
  const [pending, start] = useWaiting();
  const [result, setResult] = useState<ActionResult | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (confirm && !window.confirm(confirm)) return;
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(form, submitter);
    start(async (stillHere) => {
      let next: ActionResult;
      try {
        next = endpoint ? await postForm(endpoint, data) : await action!(data);
      } catch {
        next = NETWORK_ERROR;
      }
      setResult(next);
      if (!next.ok) {
        if (next.data?.signedOut) router.push('/login');
        return;
      }
      if (!keepValues) form.reset();
      if (!stayOpen && dialog) {
        dialog.close();
        if (next.message) sayOnPage(next.message);
      }
      // Somebody who has gone on to something else meanwhile is not taken away from it.
      if (next.redirectTo) {
        if (stillHere()) router.push(next.redirectTo);
      } else if (endpoint) router.refresh();
    });
  }

  return (
    <FormContext.Provider value={{ pending, result }}>
      <form id={id} onSubmit={onSubmit} className={className} noValidate>
        {children}
      </form>
    </FormContext.Provider>
  );
}

/** Error text for one field, as reported by the server. */
export function FieldError({ name }: { name: string }) {
  const { result } = useContext(FormContext);
  const message = result && !result.ok ? result.fieldErrors?.[name] : undefined;
  if (!message) return null;
  return (
    <p className="mt-1 text-xs text-red-600" role="alert">
      {message}
    </p>
  );
}

/**
 * A part of a form that shows only while the server's answer names the given field: a choice that
 * is put to the person at the moment it is needed, and not before. What stands in it is not sent
 * while it does not show.
 */
export function WhenFieldError({ name, children }: { name: string; children: ReactNode }) {
  const { result } = useContext(FormContext);
  return result && !result.ok && result.fieldErrors?.[name] ? <>{children}</> : null;
}

/** Form-level outcome: the error, or the success message when there is one. */
export function FormMessage({ className }: { className?: string }) {
  const { result } = useContext(FormContext);
  if (!result) return null;
  if (!result.ok) {
    const orderId = typeof result.data?.orderId === 'string' ? result.data.orderId : null;
    return (
      <div role="alert" className={cx('rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200 ring-inset', className)}>
        {t(result.error)}
        {orderId && (
          <a href={`/orders/${orderId}`} className="ml-1 font-medium underline">
            {t('Open it')}
          </a>
        )}
      </div>
    );
  }
  if (!result.message) return null;
  return (
    <div role="status" className={cx('rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-700 ring-1 ring-emerald-200 ring-inset', className)}>
      {result.message}
    </div>
  );
}

/** The data of the last successful submit, for forms that show a result (for example a new token). */
export function useFormResult(): ActionResult | null {
  return useContext(FormContext).result;
}

export function SubmitButton({
  children,
  variant = 'primary',
  size,
  className,
  name,
  value,
  pendingLabel,
  disabled,
  title,
}: {
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  name?: string;
  value?: string;
  pendingLabel?: string;
  disabled?: boolean;
  title?: string;
}) {
  const { pending } = useContext(FormContext);
  return (
    <button type="submit" name={name} value={value} title={title} disabled={pending || disabled} className={cx(buttonClass(variant, size), className)}>
      {pending ? (pendingLabel ?? t('Saving…')) : children}
    </button>
  );
}

/** Closes the enclosing dialog and puts the form back to the saved values, so a later reopen starts clean. */
export function CancelButton({ children }: { children?: ReactNode }) {
  const dialog = useContext(DialogContext);
  if (!dialog) return null;
  return (
    <button type="reset" className={buttonClass('ghost')} onClick={dialog.close}>
      {children ?? t('Cancel')}
    </button>
  );
}

/** A button that opens a dialog. The dialog body is rendered by the server and passed in as children. */
export function Modal({
  trigger,
  title,
  children,
  variant = 'secondary',
  size,
  triggerClassName,
  description,
  lazy,
}: {
  trigger: ReactNode;
  title: string;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  triggerClassName?: string;
  description?: ReactNode;
  /** What is in it is made when it is first opened: for a window that stands in every row of a long list. */
  lazy?: boolean;
}) {
  const [made, setMade] = useState(!lazy);
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBeside = useRef(false);
  const titleId = useId();
  return (
    <>
      <button
        type="button"
        className={triggerClassName ?? buttonClass(variant, size)}
        onClick={() => {
          setMade(true);
          ref.current?.showModal();
        }}
      >
        {trigger}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        // Whatever the table cell it is opened from says of its own text, and whether or not the menu it is opened from still shows.
        className="pointer-events-auto visible text-left whitespace-normal"
        onPointerDown={(e) => {
          pressedBeside.current = e.target === ref.current;
        }}
        onClick={(e) => {
          // A click beside the window closes it: one that began there too. Selecting text by dragging and
          // letting go beside the window also ends as a click there, and must not close what is being written.
          if (pressedBeside.current && e.target === ref.current) ref.current?.close();
          pressedBeside.current = false;
        }}
      >
        <DialogContext.Provider value={{ close: () => ref.current?.close() }}>
          <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-3.5">
            <div>
              <h2 id={titleId} className="text-base font-semibold text-slate-900">
                {title}
              </h2>
              {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
            </div>
            <button type="button" aria-label={t('Close')} className="-mr-1 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={() => ref.current?.close()}>
              <svg aria-hidden viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M5 5l10 10M15 5L5 15" />
              </svg>
            </button>
          </div>
          <div className="max-h-[75vh] overflow-y-auto px-5 py-4">{made && children}</div>
        </DialogContext.Provider>
      </dialog>
    </>
  );
}

/** One click, one Server Action. Shows the error inline if it fails, and what was done when the action says so. */
export function ActionButton({
  action,
  children,
  variant,
  size,
  confirm,
  className,
  triggerClassName,
  title,
  workName,
  saysOnPage,
  inMenu,
}: {
  action: () => Promise<ActionResult>;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  confirm?: string;
  className?: string;
  /** The whole look of the button, in place of a variant, for one that fills the place it stands in. */
  triggerClassName?: string;
  title?: string;
  /** For work that takes long: its name, by which the button still says “Working…” when the person comes back to it. */
  workName?: string;
  /** For a button that goes away with what it did: what it says is said on the page, where it stays to be read. */
  saysOnPage?: boolean;
  /** For a button in a menu, which closes when it is pressed: a refusal is said on the page too. 'danger' for one that removes something. */
  inMenu?: boolean | 'danger';
}) {
  const router = useRouter();
  const [pending, start] = useWaiting(workName);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  return (
    <span className={inMenu ? 'block' : triggerClassName ? 'flex h-full flex-col gap-1' : 'inline-flex flex-col items-start gap-1'}>
      <button
        type="button"
        title={title}
        disabled={pending}
        className={inMenu ? cx(inMenu === 'danger' ? MENU_ITEM_DANGER : MENU_ITEM, className) : (triggerClassName ?? cx(buttonClass(variant, size), className))}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          setError(null);
          setDone(null);
          start(async (stillHere) => {
            let result: ActionResult;
            try {
              result = await action();
            } catch {
              result = NETWORK_ERROR;
            }
            if (!result.ok) {
              if (inMenu) sayOnPage(t(refusalWords(result)), true);
              else setError(refusalWords(result));
            } else if (result.redirectTo) {
              if (stillHere()) router.push(result.redirectTo);
            } else if (result.message) {
              if (saysOnPage || inMenu) sayOnPage(result.message);
              else setDone(result.message);
            }
          });
        }}
      >
        {pending ? t('Working…') : children}
      </button>
      {error && (
        <span role="alert" className="max-w-xs text-xs text-red-600">
          {t(error)}
        </span>
      )}
      {done && !error && (
        <span role="status" className="max-w-xs text-xs text-emerald-700">
          {done}
        </span>
      )}
    </span>
  );
}

/**
 * What a one-click button says when it is refused. It has no fields to point at, so where the
 * refusal is about fields, their messages are what is said: "correct the highlighted fields"
 * would leave the person with nothing to correct.
 */
function refusalWords(result: Extract<ActionResult, { ok: false }>): string {
  const fields = [...new Set(Object.values(result.fieldErrors ?? {}).filter(Boolean))];
  return fields.length > 0 ? fields.join(' ') : result.error;
}

/** How an entry of a menu looks: a full line to press, whether it is a button, a link or the button of a window. */
export const MENU_ITEM = 'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm whitespace-nowrap text-slate-700 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50';
export const MENU_ITEM_DANGER = 'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm whitespace-nowrap text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50';

/** A click anywhere else closes a menu that is open, and so does Escape. A window opened from it belongs to it. */
export function useCloseAway(ref: RefObject<HTMLElement | null>, open: boolean, setOpen: (open: boolean) => void): void {
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [ref, open, setOpen]);
}

/**
 * The steps that are rarely taken, behind one button: what takes a step back, what gives the
 * record away, what ends it. The entries are rendered by the server and passed in: buttons, links,
 * and the buttons of windows. They stay on the page while the menu is closed, only out of sight, so
 * that a window opened from the menu stays open when the menu closes behind it.
 */
export function MoreMenu({
  label,
  children,
  words,
  align = 'right',
  size,
  quiet,
}: {
  /** What the button and what it opens are called. It is what the button says, unless `words` says it shorter. */
  label: string;
  children: ReactNode;
  /** Shorter words on the button, where the page around it says what the menu is about: "More" on a line of its own subject. The label has to begin with them. */
  words?: string;
  align?: 'left' | 'right';
  size?: ButtonSize;
  /** Three dots in place of words, for a menu that stands on every row of a list. */
  quiet?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const ref = useRef<HTMLDivElement>(null);
  useCloseAway(ref, open, setOpen);
  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        aria-label={words || quiet ? label : undefined}
        title={quiet ? label : undefined}
        className={quiet ? cx('inline-flex size-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700', open && 'bg-slate-100 text-slate-700') : buttonClass('secondary', size)}
        onClick={() => setOpen((was) => !was)}
      >
        {quiet ? (
          <svg aria-hidden viewBox="0 0 20 20" className="size-4" fill="currentColor">
            <circle cx="4" cy="10" r="1.6" />
            <circle cx="10" cy="10" r="1.6" />
            <circle cx="16" cy="10" r="1.6" />
          </svg>
        ) : (
          <>
            {words ?? label}
            <svg aria-hidden viewBox="0 0 20 20" className={cx('text-slate-400 transition-transform', size === 'sm' ? '-mr-0.5 size-3.5' : 'size-4', open && 'rotate-180')} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5.5 7.5 10 12l4.5-4.5" />
            </svg>
          </>
        )}
      </button>
      {/* A group of buttons that opens and closes: it is walked with Tab like the rest of the page, so it is not called a menu. */}
      <div
        id={panel}
        role="group"
        aria-label={label}
        className={cx('absolute z-30 mt-1.5 min-w-52 rounded-lg border border-slate-200 bg-surface p-1 shadow-lg', align === 'right' ? 'right-0' : 'left-0', !open && 'pointer-events-none invisible')}
        onClick={(e) => {
          // Choosing an entry closes the menu. What is pressed inside a window that was opened from it does not.
          const pressed = e.target as HTMLElement;
          if (!pressed.closest('dialog') && pressed.closest('button, a')) setOpen(false);
        }}
      >
        {children}
      </div>
    </div>
  );
}
