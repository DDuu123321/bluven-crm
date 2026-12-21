// The message field of a compose form, found by its id. A template or an AI draft is put into it
// from outside the editor, so the editor lists itself here while it is on the page.

export interface MessageBody {
  /** Nothing written yet. */
  isEmpty(): boolean;
  /** Replaces what is written with plain text: paragraphs at blank lines, links where there are addresses. */
  setText(text: string): void;
}

const bodies = new Map<string, MessageBody>();

/** Called by the editor when it appears; the function it returns, when it goes. */
export function registerMessageBody(id: string, body: MessageBody): () => void {
  bodies.set(id, body);
  return () => {
    if (bodies.get(id) === body) bodies.delete(id);
  };
}

/** The message field with this id, if one is on the page. */
export function messageBody(id: string): MessageBody | null {
  return bodies.get(id) ?? null;
}

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Plain text as the editor's paragraphs: a blank line starts a new one, a single line break stays a line break. */
export function textToParagraphs(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]]/g, (url) => `<a href="${url}">${url}</a>`).replace(/\n/g, '<br>')}</p>`)
    .join('');
}
