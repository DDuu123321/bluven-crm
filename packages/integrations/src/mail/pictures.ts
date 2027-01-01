// The pictures in the text of a letter: which of them came with it, which are the sender's own, and
// which file of the mailbox stands where. Zoho puts an address of its own in the place of each, in
// forms it does not document, so a picture is recognised by whatever its tag says of it.
import { ICON_SIDE, decodeEntities, htmlToText, isForward, pictureMark, picturesIn, type LetterPicture, type PlacedPicture } from '@bluven/core';

/** A file of a letter, as far as it takes to find its place in the text. */
export interface PictureFile {
  name: string;
  /** What the text calls it by. Null for a file that was attached. */
  contentId: string | null;
}

export interface PictureInLetter extends LetterPicture {
  /** It came with the letter. Others are loaded from the web, or written into the letter itself. */
  came: boolean;
}

/** More pictures or files than this in one letter are not told apart. */
const MAX_TOLD_APART = 200;

/** An address at the mail service for a picture in the text. */
const AT_THE_MAILBOX = /ImageDisplay|[?&;](?:mode=inline|cid=)/i;
const ZOHO_HOST = /^(?:https?:)?\/\/(?:[^/?#]+\.)?zoho(?:mail|cdn)?(?:\.[a-z]+)+(?:[/?#:]|$)/i;

/** "cid:one@mail" in the letter as it was sent, a path or an address of the mail service in the letter as that hands it out. */
function cameWithLetter({ src }: PlacedPicture): boolean {
  if (/^data:/i.test(src)) return false;
  return !/^(?:https?:)?\/\//i.test(src) || AT_THE_MAILBOX.test(src) || ZOHO_HOST.test(src);
}

/** Every picture in the text of a letter, in order. What somebody passes on is what they want to show, and so their own. */
export function picturesOf(letter: { subject: string; html: string }): PictureInLetter[] {
  const passedOn = isForward(letter.subject);
  return picturesIn(letter.html).map((p) => {
    const came = cameWithLetter(p);
    return { ...p, came, own: came && (p.own || passedOn) };
  });
}

/** An address with its percent signs resolved. */
const plain = (text: string): string =>
  text.replace(/(?:%[0-9a-f]{2})+/gi, (coded) => {
    try {
      return decodeURIComponent(coded);
    } catch {
      return coded;
    }
  });

/** What a tag says, readable: its entities and the percent signs of its addresses resolved. */
function spelledOut(tag: string): string {
  const said = decodeEntities(tag);
  return `${said}\n${plain(said)}`.toLowerCase();
}

const PART_OF_A_NAME = /[\w-]/;

/** Whether a name stands in a text as a whole, and not as a part of a longer one: "1.jpg" is not in "11.jpg". */
function standsIn(text: string, name: string): boolean {
  for (let at = name ? text.indexOf(name) : -1; at >= 0; at = text.indexOf(name, at + 1)) {
    if (!PART_OF_A_NAME.test(text[at - 1] ?? '') && !PART_OF_A_NAME.test(text[at + name.length] ?? '')) return true;
  }
  return false;
}

/** Tells whether a tag calls its picture by this content id: cid:…, cid=…, data-cid="…". A long one is told wherever it stands. */
function calls(contentId: string): (text: string) => boolean {
  const id = contentId.toLowerCase();
  const named = new RegExp(`cid\\s*[:=]\\s*["'<]*${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w@$-]|\\.\\w)`);
  return (text) => named.test(text) || (id.length >= 10 && standsIn(text, id));
}

/**
 * Which file stands in the place of each picture. By the content id its tag names; then by the
 * file's name; and when that leaves as many places as files, in their order. Null where none does.
 */
export function matchPictures<F extends PictureFile>(pictures: readonly PlacedPicture[], files: readonly F[]): (F | null)[] {
  const match = pictures.map((): F | null => null);
  const told = files.slice(0, MAX_TOLD_APART);
  const said = pictures.slice(0, MAX_TOLD_APART).map((p) => spelledOut(p.tag));
  const taken = new Set<F>();
  const give = (at: number, file: F | undefined) => {
    if (!file) return;
    match[at] = file;
    taken.add(file);
  };
  const open = () => said.flatMap((_, at) => (match[at] || !cameWithLetter(pictures[at]!) ? [] : [at]));
  const byId = told.flatMap((file) => (file.contentId ? [{ file, calledIn: calls(file.contentId) }] : []));
  // The same picture can stand in two places.
  for (const at of open()) give(at, byId.find((f) => f.calledIn(said[at]!))?.file);
  const byName = [...told].sort((a, b) => Number(a.contentId === null) - Number(b.contentId === null));
  for (const at of open()) give(at, byName.find((f) => !taken.has(f) && standsIn(said[at]!, f.name.toLowerCase())));
  const places = open();
  const left = told.filter((f) => f.contentId !== null && !taken.has(f));
  if (places.length === left.length) places.forEach((at, n) => give(at, left[n]));
  return match;
}

/**
 * The sender's pictures that are not among the files, by what the text calls them: the mailbox
 * hands a picture out by that as well. Those the text has no such name for are left out.
 */
export function namedInText(pictures: readonly PictureInLetter[], files: readonly PictureFile[]): PictureFile[] {
  const match = matchPictures(pictures, files);
  const named = new Map<string, PictureFile>();
  pictures.slice(0, MAX_TOLD_APART).forEach(({ own, src }, at) => {
    if (!own || match[at]) return;
    const contentId = plain((/^cid:(.+)$/i.exec(src) ?? /[?&;]cid=([^&;#]+)/i.exec(src))?.[1] ?? '').trim();
    if (contentId) named.set(contentId, { name: plain(/[?&;]f=([^&;#]+)/i.exec(src)?.[1] ?? '').trim() || 'image', contentId });
  });
  return [...named.values()];
}

/** Whether the text has a picture of the sender's, for certain one of the letter, that none of the files is. */
export const lacksPicture = (pictures: readonly PictureInLetter[], match: readonly (PictureFile | null)[]): boolean => pictures.some((p, at) => p.own && !match[at] && (/^cid:/i.test(p.src) || AT_THE_MAILBOX.test(p.src)));

/**
 * The readable text of a letter with a mark where one of its pictures stands. The file there gives
 * the mark its name; `shown` can say that it is to have none. Where the sender has put a picture
 * and no file is known to stand, `unknown` says whether the place is marked all the same.
 */
export function textOfLetter<F extends PictureFile>(letter: { subject: string; html: string }, files: readonly F[], opts: { shown?: (file: F) => boolean; unknown?: boolean } = {}): string {
  const pictures = picturesOf(letter);
  const match = matchPictures(pictures, files);
  const marks = pictures.map((p, at) => {
    const file = match[at];
    if (file) return opts.shown?.(file) === false ? '' : pictureMark(file.name);
    return opts.unknown && p.own && (p.shownSide ?? Infinity) >= ICON_SIDE ? pictureMark('') : '';
  });
  return htmlToText(letter.html, (_picture, index) => marks[index] ?? '');
}
