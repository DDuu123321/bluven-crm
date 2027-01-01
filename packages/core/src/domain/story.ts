// The story of an order, cut into the steps it went through, so that a page can show the steps
// one under the other and keep what happened at each of them behind it. Pure functions.
import { ORDER_STAGES, type OrderStage } from './stages';

export interface StoryLine {
  type: string;
  actorId: string | null;
  occurredAt: Date;
  payload?: unknown;
}

/** Something that happened, with the files that were put on record together with it. */
export interface StoryMoment<E extends StoryLine> {
  entry: E;
  files: E[];
}

/** A stretch of the story between two changes of the stage. */
export interface StoryStep<E extends StoryLine> {
  stage: OrderStage;
  since: Date;
  /** Newest first. */
  moments: StoryMoment<E>[];
}

const MINUTE = 60_000;
/** Files filed within this time of something the same person did belong to it. */
const TOGETHER = 10 * MINUTE;
/** What the same person did this shortly before the stage changed is what changed it. */
const CAUSE = MINUTE;

const apart = (a: StoryLine, b: StoryLine): number => Math.abs(a.occurredAt.getTime() - b.occurredAt.getTime());

/**
 * The entries as the things that happened. A file goes with what the same person did around it:
 * the signed contract with its being archived, the proposal with its being sent. Files that came
 * by themselves, one after the other, are one moment too. Newest first, as the entries are given.
 */
export function storyMoments<E extends StoryLine>(entries: readonly E[]): StoryMoment<E>[] {
  const moments = new Map<E, StoryMoment<E>>();
  for (const e of entries) if (e.type !== 'DOCUMENT') moments.set(e, { entry: e, files: [] });
  entries.forEach((e, i) => {
    if (e.type !== 'DOCUMENT') return;
    const near = (from: number, step: number): E | null => {
      for (let j = from; j >= 0 && j < entries.length; j += step) {
        const other = entries[j]!;
        if (apart(other, e) >= TOGETHER) return null;
        if (other.type !== 'DOCUMENT' && other.actorId === e.actorId) return other;
      }
      return null;
    };
    const later = near(i - 1, -1);
    const earlier = near(i + 1, 1);
    const owner = later && earlier ? (apart(earlier, e) < apart(later, e) ? earlier : later) : (later ?? earlier);
    if (owner) {
      moments.get(owner)!.files.push(e);
      return;
    }
    // Filed by itself: with the file before it, when that is the same person's and just as recent.
    const before = entries[i - 1];
    const run = before?.type === 'DOCUMENT' && before.actorId === e.actorId && apart(before, e) < TOGETHER ? [...moments.values()].find((m) => m.entry === before || (m.entry.type === 'DOCUMENT' && m.files.includes(before))) : undefined;
    if (run) run.files.push(e);
    else moments.set(e, { entry: e, files: [] });
  });
  const at = new Map(entries.map((e, i) => [e, i]));
  return [...moments.values()].sort((a, b) => at.get(a.entry)! - at.get(b.entry)!);
}

const stageOf = (value: unknown): OrderStage | null => ((ORDER_STAGES as readonly string[]).includes(String(value)) ? (value as OrderStage) : null);
const moved = (e: StoryLine): { from: OrderStage | null; to: OrderStage } | null => {
  if (e.type !== 'STAGE_CHANGE') return null;
  const payload = (e.payload ?? {}) as { from?: unknown; to?: unknown };
  const to = stageOf(payload.to);
  return to && { from: stageOf(payload.from), to };
};

/**
 * The steps an order went through, the one it is at first. What moved it on, such as the proposal
 * that was sent, is the first thing of the step it led to. A step the order only passed through,
 * with nothing that happened at it, is left out.
 */
export function storySteps<E extends StoryLine>(entries: readonly E[]): StoryStep<E>[] {
  const steps: { stage: OrderStage; since: Date | null; entries: E[] }[] = [];
  let rest = [...entries];
  while (rest.length > 0) {
    const i = rest.findIndex((e) => moved(e));
    if (i < 0) break;
    const change = rest[i]!;
    let end = i + 1;
    while (end < rest.length && !moved(rest[end]!) && rest[end]!.actorId === change.actorId && apart(rest[end]!, change) <= CAUSE) end += 1;
    steps.push({ stage: moved(change)!.to, since: change.occurredAt, entries: [...rest.slice(0, i), ...rest.slice(i + 1, end)] });
    rest = rest.slice(end);
    // What is left is from before the first change on record: the step it was the change from.
    if (rest.length > 0 && !rest.some((e) => moved(e))) {
      steps.push({ stage: moved(change)!.from ?? 'NEW', since: null, entries: rest });
      rest = [];
    }
  }
  if (rest.length > 0) steps.push({ stage: 'NEW', since: null, entries: rest });
  return steps.filter((s, i) => i === 0 || s.entries.length > 0).map((s) => ({ stage: s.stage, since: s.since ?? s.entries[s.entries.length - 1]!.occurredAt, moments: storyMoments(s.entries) }));
}
