import type { Ctx, HandoffSnapshot, OperationsSettings, OperationsView, OrderHeader, OrderInvoices, SessionUser, getOrderHandoff } from '@bluven/core';

/** The order as operations see it: what the page works out once and its sections share. */
export interface OpsOrder {
  ctx: Ctx;
  user: SessionUser;
  header: OrderHeader;
  order: OrderHeader['order'];
  /** The submission the page is about: the last one that was not taken back. */
  latest: Awaited<ReturnType<typeof getOrderHandoff>>['packages'][number];
  snap: HandoffSnapshot;
  /** The job. Null until operations has accepted the order for the first time. */
  view: OperationsView | null;
  settings: OperationsSettings;
  /** The order's invoices. Null until operations has accepted the order for the first time. */
  invoices: OrderInvoices | null;
  /** Not cancelled or set aside. */
  active: boolean;
  /** Waiting to be accepted. */
  pending: boolean;
  /** Not accepted yet, or refused: the first section shows what the decision is made by. */
  deciding: boolean;
  /** Accepted and being arranged. */
  arranging: boolean;
  /** Installed, and waiting for the balance. */
  installed: boolean;
  /** From the push until the job is closed operations add to the folder themselves, and write to the customer. */
  canAddFiles: boolean;
  today: string;
}
