import 'server-only';
import { notFound } from 'next/navigation';
import {
  NotFoundError,
  can,
  canAddToFolder,
  getOperationsSettings,
  getOperationsView,
  getOrderHandoff,
  getOrderHeader,
  getOrderInvoices,
  opsFolderBlockReason,
  opsMailBlockReason,
  type Ctx,
  type HandoffSnapshot,
  type OperationsSettings,
  type OperationsView,
  type OrderHeader,
  type OrderInvoices,
  type SessionUser,
} from '@bluven/core';
import { inputDate } from '@/lib/fmt';

type Submission = Awaited<ReturnType<typeof getOrderHandoff>>['packages'][number];

/** The order as operations and after-sales see it: what the page works out once and its sections share. */
export interface OpsOrder {
  ctx: Ctx;
  user: SessionUser;
  header: OrderHeader;
  order: OrderHeader['order'];
  /** The submission the page is about: the last one that was not taken back. */
  latest: Submission;
  /** Every submission, the last first. */
  packages: Submission[];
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
  /**
   * Operations add to the folder themselves from the push on, also once the job is closed;
   * after-sales on every order that has been pushed.
   */
  canAddFiles: boolean;
  /** Whether they write to the customer from here: operations until the job is closed. */
  canWrite: boolean;
  /** Whether the reader arranges the job. After-sales only reads what operations did. */
  arranges: boolean;
  today: string;
}

/** Gathers an order for its page. Not found for somebody who cannot see it, and for one that was never pushed. */
export async function loadOpsOrder(ctx: Ctx, user: SessionUser, id: string): Promise<OpsOrder> {
  let header: OrderHeader;
  try {
    header = await getOrderHeader(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { order } = header;
  const arranges = can(user, 'ops.handoffs');
  const [{ packages }, view, settings, invoices, canAddFiles] = await Promise.all([
    getOrderHandoff(ctx, id),
    getOperationsView(ctx, id),
    getOperationsSettings(ctx.db),
    getOrderInvoices(ctx, id),
    arranges ? opsFolderBlockReason(order) === null : canAddToFolder(ctx, id),
  ]);
  const latest = packages.find((p) => p.decision !== 'WITHDRAWN') ?? packages[0];
  if (!latest) notFound();
  const active = order.sideState === 'NONE';
  const pending = latest.decision === 'PENDING' && active;
  return {
    ctx,
    user,
    header,
    order,
    latest,
    packages,
    snap: latest.snapshot as unknown as HandoffSnapshot,
    view,
    settings,
    invoices,
    active,
    pending,
    deciding: pending || !view,
    // After acceptance: being arranged, then installed and waiting for the balance, then closed.
    arranging: active && order.stage === 'IN_PROGRESS',
    installed: active && order.stage === 'INSTALLED',
    canAddFiles,
    canWrite: canAddFiles && (!arranges || opsMailBlockReason(order) === null),
    arranges,
    today: inputDate(new Date()),
  };
}
