// How long what is waited for may take. Some waits come with a day of their own: the supplier
// names the day the goods come, the customer is given a day to pay the balance by, the
// installation is booked for a day. The others get one here, so many working days after they
// began, so that nothing can wait without an end: once the day has passed, the wait is over and
// somebody in the company has the next move again.
// Pure functions, safe for browser code.

/** The waits that have no day of their own. */
export const WAIT_KEYS = ['accept', 'goodsDay', 'dateAnswer', 'approval', 'rebate', 'rebateQuick', 'formality'] as const;
export type WaitKey = (typeof WAIT_KEYS)[number];

/** Working days each of them may take. */
export type WaitLimits = Record<WaitKey, number>;

export const DEFAULT_WAIT_LIMITS: WaitLimits = {
  accept: 2,
  goodsDay: 3,
  dateAnswer: 3,
  approval: 10,
  rebate: 20,
  rebateQuick: 3,
  formality: 10,
};

/** The fewest and the most working days a limit can be set to. */
export const WAIT_DAYS_MIN = 1;
export const WAIT_DAYS_MAX = 90;

/** What each limit is for, as the rules page asks for it: the words that stand before the number of working days. */
export const WAIT_LABEL: Record<WaitKey, string> = {
  accept: 'Operations accepts or refuses a pushed order within',
  goodsDay: 'The supplier names a day for goods that are ordered within',
  dateAnswer: 'The customer answers the dates e-mail, or what else they are asked, within',
  approval: 'A connection approval that is applied for comes within',
  rebate: 'A rebate applied for the usual way comes in within',
  rebateQuick: 'A rebate applied for the quicker way comes in within',
  formality: 'Anything else that is applied for outside comes through within',
};

/** What happens once the limit has passed. */
export const WAIT_THEN: Record<WaitKey, string> = {
  accept: 'After that the order is marked as late for operations, and the managers see it among the orders to look at.',
  goodsDay: 'After that operations is to ask the supplier, and to enter the day on the purchase order.',
  dateAnswer: 'After that operations is to call the customer.',
  approval: 'After that operations is to ask the network where it is.',
  rebate: 'After that operations is to ask where the money is.',
  rebateQuick: 'After that operations is to ask where the money is.',
  formality: 'After that operations is to ask where it stands. A formality can have a limit of its own.',
};

/** Something that has been waited for since a day, and should have come by another. Both are dates without a time, written as midnight UTC. */
export interface Wait {
  since: Date;
  by: Date;
}

/** The wait, if the day it was given has passed. On the day itself it has not. Null: nothing is waited for, or its day has not passed. */
export function waitOver(wait: Wait | null | undefined, today: Date): Wait | null {
  return wait && today.getTime() > wait.by.getTime() ? wait : null;
}
