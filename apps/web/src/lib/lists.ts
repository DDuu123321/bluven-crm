import 'server-only';
import type { ListsTaken } from '@bluven/core';

/** One sentence on what a reading of the official lists brought. */
export function listsTakenWords({ models, added, recognised }: ListsTaken): string {
  if (added + recognised === 0) return `The lists are read: ${models} models, all of them in the catalogue already.`;
  return `The lists are read: ${models} models, ${added} of them new.`;
}
