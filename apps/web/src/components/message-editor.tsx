'use client';

// The message of an e-mail, written with formatting: bold, italic, underline, lists, links, the
// typeface, the size and the colour of the text. It shows the message as the customer will see
// it, and puts the HTML into a hidden field of the form. The server cleans that HTML again
// before anything is sent, so what this editor allows is a convenience, not the safeguard.
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style';
import { Placeholder } from '@tiptap/extensions';
import { Baseline, Bold, Italic, Link2, List, ListOrdered, RemoveFormatting, Underline } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { t } from '#i18n';
import { registerMessageBody, textToParagraphs } from './message-body';
import { cx } from './ui';

/** Typefaces every mail program has. The first is the message's own. */
const FONTS = [
  { label: 'Arial', value: '' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Times New Roman', value: "'Times New Roman', Times, serif" },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Tahoma', value: 'Tahoma, Geneva, sans-serif' },
  { label: 'Trebuchet MS', value: "'Trebuchet MS', Helvetica, sans-serif" },
  { label: 'Courier New', value: "'Courier New', Courier, monospace" },
];
/** Sizes in pixels. 14 is the message's own. */
const SIZES = ['10', '12', '14', '16', '18', '20', '24', '28', '32'];
const DEFAULT_SIZE = '14';
const COLOURS = [
  { label: 'Black', value: '#000000' },
  { label: 'Dark grey', value: '#4b5563' },
  { label: 'Grey', value: '#9ca3af' },
  { label: 'Bluven blue', value: '#08498d' },
  { label: 'Blue', value: '#2563eb' },
  { label: 'Teal', value: '#0d9488' },
  { label: 'Green', value: '#16a34a' },
  { label: 'Amber', value: '#d97706' },
  { label: 'Orange', value: '#ea580c' },
  { label: 'Red', value: '#dc2626' },
  { label: 'Pink', value: '#db2777' },
  { label: 'Purple', value: '#7c3aed' },
];

const sameFont = (a: string, b: string): boolean => a.replace(/["'\s]/g, '').toLowerCase() === b.replace(/["'\s]/g, '').toLowerCase();

/** Makes what was typed into a link address: a web address without its https://, or a mail address. */
function linkTarget(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^(https?:\/\/|mailto:)/i.test(value)) return value;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(value)) return `mailto:${value}`;
  if (/^[^\s]+\.[^\s]{2,}/.test(value) && !/^[a-z][a-z0-9+.-]*:/i.test(value)) return `https://${value}`;
  return null;
}

function ToolButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      // The text stays selected while a button is pressed.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cx(
        'inline-flex size-8 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900',
        active && 'bg-brand-50 text-brand-700 hover:bg-brand-100 hover:text-brand-800',
      )}
    >
      {children}
    </button>
  );
}

const toolSelect = 'h-8 rounded-md border border-slate-200 bg-surface px-2 pr-7 text-xs text-slate-700 hover:border-slate-300 focus:border-brand-500 focus:ring-3 focus:ring-brand-500/15 focus:outline-none';

function ColourPicker({ editor, current }: { editor: Editor; current: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const choose = (value: string | null) => {
    if (value) editor.chain().focus().setColor(value).run();
    else editor.chain().focus().unsetColor().run();
    setOpen(false);
  };
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        title={t('Text colour')}
        aria-label={t('Text colour')}
        aria-expanded={open}
        aria-haspopup="true"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-8 items-center justify-center rounded-md px-1.5 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
      >
        <span className="flex flex-col items-center">
          <Baseline className="size-4" aria-hidden />
          <span className="-mt-0.5 h-1 w-4 rounded-sm" style={{ background: current || '#1f2937' }} />
        </span>
      </button>
      {open && (
        <div role="group" aria-label={t('Text colour')} className="absolute top-9 left-0 z-20 w-52 rounded-lg border border-slate-200 bg-surface p-2 shadow-lg">
          <div className="grid grid-cols-6 gap-1.5">
            {COLOURS.map((c) => (
              <button
                key={c.value}
                type="button"
                title={t(c.label)}
                aria-label={t(c.label)}
                aria-pressed={current === c.value}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(c.value)}
                className={cx('size-6 rounded-md ring-1 ring-slate-300 ring-inset', current === c.value && 'outline-2 outline-offset-1 outline-brand-500')}
                style={{ background: c.value }}
              />
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs">
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(null)} className="font-medium text-brand-700 hover:underline">
              {t('Automatic')}
            </button>
            <label className="flex cursor-pointer items-center gap-1.5 text-slate-600">
              {t('Other')}
              <input type="color" aria-label={t('Other colour')} defaultValue={current || '#1f2937'} onChange={(e) => editor.chain().setColor(e.target.value).run()} className="size-6 cursor-pointer rounded border-0 bg-transparent p-0" />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

function LinkRow({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const existing = (editor.getAttributes('link').href as string | undefined) ?? '';
  const [value, setValue] = useState(existing.replace(/^mailto:/i, ''));
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  useEffect(() => input.current?.focus(), []);

  function apply() {
    const href = linkTarget(value);
    if (!href) {
      setError(t('Enter a web address, such as bluven.com.au, or an e-mail address.'));
      return;
    }
    const chain = editor.chain().focus();
    if (editor.state.selection.empty && !editor.isActive('link')) {
      chain.insertContent({ type: 'text', text: value.trim(), marks: [{ type: 'link', attrs: { href } }] }).run();
    } else {
      chain.extendMarkRange('link').setLink({ href }).run();
    }
    onDone();
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-2 py-2">
      <label className="text-xs font-medium text-slate-600" htmlFor={inputId}>
        {t('Link to')}
      </label>
      <input
        ref={input}
        id={inputId}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            apply();
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onDone();
            editor.commands.focus();
          }
        }}
        placeholder={t('bluven.com.au or name@example.com')}
        className="h-8 min-w-48 flex-1 rounded-md border border-slate-300 bg-surface px-2 text-sm text-slate-900 focus:border-brand-500 focus:ring-3 focus:ring-brand-500/15 focus:outline-none"
      />
      <button type="button" onClick={apply} className="h-8 rounded-md bg-brand-600 px-3 text-xs font-medium text-white hover:bg-brand-hover">
        {t('Apply')}
      </button>
      {existing && (
        <button
          type="button"
          onClick={() => {
            editor.chain().focus().extendMarkRange('link').unsetLink().run();
            onDone();
          }}
          className="h-8 rounded-md px-2 text-xs font-medium text-red-700 hover:bg-red-50"
        >
          {t('Remove link')}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          onDone();
          editor.commands.focus();
        }}
        className="h-8 rounded-md px-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
      >
        {t('Cancel')}
      </button>
      {error && (
        <p className="w-full text-xs text-red-600" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function Toolbar({ editor, onLink }: { editor: Editor; onLink: () => void }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const style = e.getAttributes('textStyle') as { fontFamily?: string; fontSize?: string; color?: string };
      return {
        bold: e.isActive('bold'),
        italic: e.isActive('italic'),
        underline: e.isActive('underline'),
        bullets: e.isActive('bulletList'),
        numbers: e.isActive('orderedList'),
        link: e.isActive('link'),
        font: style.fontFamily ? (FONTS.find((f) => f.value && sameFont(f.value, style.fontFamily!))?.value ?? '') : '',
        size: style.fontSize ? style.fontSize.replace(/px$/, '') : DEFAULT_SIZE,
        colour: style.color ?? '',
      };
    },
  });

  return (
    <div role="toolbar" aria-label={t('Formatting')} className="flex flex-wrap items-center gap-1 px-1.5 py-1.5">
      <select
        aria-label={t('Font')}
        title={t('Font')}
        value={state.font}
        onChange={(e) => (e.target.value ? editor.chain().focus().setFontFamily(e.target.value).run() : editor.chain().focus().unsetFontFamily().run())}
        className={cx(toolSelect, 'w-36')}
      >
        {FONTS.map((f) => (
          <option key={f.label} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>
      <select
        aria-label={t('Size')}
        title={t('Size')}
        value={SIZES.includes(state.size) ? state.size : ''}
        onChange={(e) => (e.target.value === DEFAULT_SIZE ? editor.chain().focus().unsetFontSize().run() : editor.chain().focus().setFontSize(`${e.target.value}px`).run())}
        className={cx(toolSelect, 'w-18')}
      >
        {!SIZES.includes(state.size) && <option value="">{state.size}</option>}
        {SIZES.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <span className="mx-0.5 h-5 w-px bg-slate-200" aria-hidden />
      <ToolButton label={t('Bold (Ctrl+B)')} active={state.bold} onClick={() => editor.chain().focus().toggleBold().run()}>
        <Bold className="size-4" aria-hidden />
      </ToolButton>
      <ToolButton label={t('Italic (Ctrl+I)')} active={state.italic} onClick={() => editor.chain().focus().toggleItalic().run()}>
        <Italic className="size-4" aria-hidden />
      </ToolButton>
      <ToolButton label={t('Underline (Ctrl+U)')} active={state.underline} onClick={() => editor.chain().focus().toggleUnderline().run()}>
        <Underline className="size-4" aria-hidden />
      </ToolButton>
      <ColourPicker editor={editor} current={state.colour} />
      <span className="mx-0.5 h-5 w-px bg-slate-200" aria-hidden />
      <ToolButton label={t('Bulleted list')} active={state.bullets} onClick={() => editor.chain().focus().toggleBulletList().run()}>
        <List className="size-4" aria-hidden />
      </ToolButton>
      <ToolButton label={t('Numbered list')} active={state.numbers} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
        <ListOrdered className="size-4" aria-hidden />
      </ToolButton>
      <ToolButton label={t('Link')} active={state.link} onClick={onLink}>
        <Link2 className="size-4" aria-hidden />
      </ToolButton>
      <span className="mx-0.5 h-5 w-px bg-slate-200" aria-hidden />
      <ToolButton label={t('Clear formatting')} onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}>
        <RemoveFormatting className="size-4" aria-hidden />
      </ToolButton>
    </div>
  );
}

/**
 * The message field of a compose form. `id` is how a template or a draft finds it. The HTML goes
 * to the server in the field `name`.
 *
 * With a `signature`, the field starts with an empty line and the signature under it. That alone
 * is nothing written: the form sends an empty message until something is typed, and a template
 * or a draft goes above the signature without asking.
 *
 * With `value`, the field edits a text that exists already, such as the signature itself, and
 * sends it whether or not it was changed.
 */
export function MessageEditor({ id, name = 'bodyHtml', signature = '', value, label, placeholder, short }: { id: string; name?: string; signature?: string; value?: string; label?: string; placeholder?: string; short?: boolean }) {
  const labelId = useId();
  const box = useRef<HTMLDivElement>(null);
  const [html, setHtml] = useState('');
  const [linking, setLinking] = useState(false);
  const editing = value !== undefined;
  const start = editing ? value : signature ? `<p></p>${signature}` : '';
  // What the field holds while nothing is written, as the editor itself spells it.
  const untouched = useRef('');
  const startsWith = useRef(start);
  const shown = useRef(start);
  const current = useRef<Editor | null>(null);
  // The first click into a message that holds only the signature goes to the empty line above it.
  const firstClick = useRef(true);

  const written = useCallback(
    (e: Editor): string => {
      if (e.isEmpty) return '';
      const now = e.getHTML();
      return !editing && now === untouched.current ? '' : now;
    },
    [editing],
  );

  const editor = useEditor({
    immediatelyRender: false,
    content: start,
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        strike: false,
        link: { openOnClick: false, autolink: true, linkOnPaste: true, defaultProtocol: 'https', protocols: ['mailto'], HTMLAttributes: { target: null, rel: null } },
      }),
      TextStyle,
      Color,
      FontFamily,
      FontSize,
      Placeholder.configure({ placeholder: placeholder ?? t('Write your message…') }),
    ],
    editorProps: {
      attributes: {
        id,
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-labelledby': labelId,
        class: `message-editor ${short ? 'min-h-28' : 'min-h-48'} max-h-[55vh] overflow-y-auto px-3 py-2.5 focus:outline-none`,
      },
      // A click lands wherever the mouse is, which in a short message is on the signature or below
      // it. Writing starts above the signature, so the first click is taken there. Later clicks go
      // where they point: the signature can be changed like the rest.
      handleClick: () => {
        const e = current.current;
        if (!firstClick.current || !e || editing || !signature) return false;
        firstClick.current = false;
        if (written(e) !== '') return false;
        e.commands.setTextSelection(1);
        return true;
      },
    },
    onCreate: ({ editor: e }) => {
      current.current = e;
      untouched.current = e.getHTML();
      setHtml(written(e));
    },
    onUpdate: ({ editor: e }) => setHtml(written(e)),
  });

  // A text that was saved, or taken from elsewhere, comes back from the server and is shown as it is kept.
  useEffect(() => {
    startsWith.current = start;
    if (!editor || editor.isDestroyed || !editing || shown.current === start) return;
    shown.current = start;
    editor.commands.setContent(start, { emitUpdate: true });
  }, [editor, editing, start]);

  // A template or a draft is put in from outside; a sent message leaves an empty form behind.
  useEffect(() => {
    if (!editor) return;
    const unregister = registerMessageBody(id, {
      isEmpty: () => written(editor) === '',
      setText: (text) => {
        if (editor.isDestroyed) return;
        const paragraphs = textToParagraphs(text);
        if (editing || !signature) {
          editor.chain().setContent(paragraphs, { emitUpdate: true }).focus('end').run();
          return;
        }
        // The text first, to learn where it ends: the cursor goes there, above the signature.
        editor.commands.setContent(paragraphs, { emitUpdate: false });
        const end = editor.state.doc.content.size;
        editor.chain().insertContentAt(end, signature).focus(Math.max(1, end - 1)).run();
      },
    });
    const form = box.current?.closest('form');
    const clear = () => {
      editor.commands.setContent(startsWith.current, { emitUpdate: true });
      firstClick.current = true;
      setLinking(false);
    };
    form?.addEventListener('reset', clear);
    return () => {
      unregister();
      form?.removeEventListener('reset', clear);
    };
  }, [editor, id, editing, signature, written]);

  return (
    <div ref={box}>
      <span id={labelId} className="mb-1.5 block text-xs font-medium text-slate-600">
        {label ?? t('Message|letter')}
      </span>
      <div className="overflow-hidden rounded-lg border border-slate-300 shadow-xs focus-within:border-brand-500 focus-within:ring-3 focus-within:ring-brand-500/15">
        {editor && <Toolbar editor={editor} onLink={() => setLinking((l) => !l)} />}
        {editor && linking && <LinkRow editor={editor} onDone={() => setLinking(false)} />}
        {/* The message on white, in the mail's own type, as the customer will see it. */}
        <div className="message-paper border-t border-slate-200">
          {editor ? <EditorContent editor={editor} /> : <div className={cx('message-editor px-3 py-2.5', short ? 'min-h-28' : 'min-h-48')} aria-hidden />}
        </div>
      </div>
      <input type="hidden" name={name} value={html} />
    </div>
  );
}
