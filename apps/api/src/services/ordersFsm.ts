/**
 * The fulfillment of a paid order (FC 068 F1, K-48): the three steps an operator takes after the
 * payment, each one a transition of the order's status that commits together with its notice.
 *
 * - `prepare`: PAID (2) → PREPARING (7), and the buyer is told it is being prepared;
 * - `ship`: PAID (2) or PREPARING (7) → SHIPPED (8), with the carrier, the tracking number and
 *   the time it left (and an optional link), and the buyer is told it is on its way;
 * - `deliver`: SHIPPED (8) → DELIVERED (9), with the time it arrived.
 *
 * The machine only moves forward (T2.1): no other origin is admitted, so a pending, expired or
 * cancelled order is never fulfilled and a paid one never jumps to DELIVERED. The order row is
 * locked while its status is read and changed, so two operators cannot both win, and the notice
 * is queued in the same transaction (T2.2): it exists if and only if the transition does, and a
 * repeated request finds the order already moved and queues nothing.
 *
 * FC 086 (K-48 closed) adds the two exits the fulfillment lacked:
 *
 * - the buyer cancels a pending order (T1.1a, T1.1b): {@link closeBuyerPayment} closes the charge
 *   at the processor first, outside any transaction, and only then {@link cancelBuyerOrder}
 *   cancels it under lock, if it is still pending;
 * - an operator settles a late payment in review (T1.2a, T1.2b) with {@link resolveOrderReview}:
 *   approve it as paid, or prepare its refund for a second operator to confirm.
 *
 * @module
 */
import type {
  FulfillmentResult,
  OrderCancelResult,
  ResolveReviewRequest,
  ResolveReviewResult,
  ShipRequest,
} from '../../../../lib/account/fulfillmentTypes';
import { recordAudit } from './audit';
import { cancelPendingOrder, type ProcessorCode } from './checkout';
import type { Db, TxQuery } from './db';
import { lockOrderStock, recordSale } from './inventoryLedger';
import { enqueueMail } from './outbox';
import type { CancelOutcome, PaymentProcessorPort } from './paymentPort';
import { recommitCoupon } from './pricing';

/** The three steps. */
export type FulfillmentStep = 'prepare' | 'ship' | 'deliver';

/** Why a transition changed nothing; the route answers with it as the problem's detail. */
export type FulfillmentRefusal = 'ORDER_NOT_FOUND' | 'ORDER_STATUS_CONFLICT';

/** The statuses of `order_statuses` the fulfillment moves between. */
const PENDING_PAYMENT = 1;
const PAID = 2;
const NEEDS_REVIEW = 6;
const PREPARING = 7;
const SHIPPED = 8;
const DELIVERED = 9;

/** The statuses each step admits, and where it leads (T2.1). */
const STEPS: Readonly<
  Record<
    FulfillmentStep,
    { from: readonly number[]; to: number; label: string }
  >
> = {
  prepare: { from: [PAID], to: PREPARING, label: 'ORDER_PREPARED' },
  ship: { from: [PAID, PREPARING], to: SHIPPED, label: 'ORDER_SHIPPED' },
  deliver: { from: [SHIPPED], to: DELIVERED, label: 'ORDER_DELIVERED' },
};

/** Who acts, for the audit entry. */
interface Actor {
  /** The operator's user id. */
  userId: string;
  /** Client address. */
  ip: string | null;
}

/** The order as the transition reads it back. */
interface ParcelRow {
  status: string;
  carrier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  shipped_at: Date | null;
  delivered_at: Date | null;
}

const iso = (date: Date | null) =>
  date === null ? null : new Date(date).toISOString();

/**
 * Moves an order one step forward in its fulfillment.
 *
 * @param tx - The caller's transaction.
 * @param step - `prepare`, `ship` or `deliver`.
 * @param orderNumber - Public order number.
 * @param parcel - The shipment, for `ship`; ignored by the other steps.
 * @param actor - Who acts.
 * @param now - Current time, stored as the moment it left or arrived.
 * @returns The order after the change, or why nothing changed.
 */
export async function transitionOrder(
  tx: TxQuery,
  step: FulfillmentStep,
  orderNumber: string,
  parcel: ShipRequest | null,
  actor: Actor,
  now: Date
): Promise<FulfillmentResult | FulfillmentRefusal> {
  const [order] = await tx.query<{ id: number; status_id: number }>(
    'SELECT id, status_id FROM orders WHERE order_number = ? FOR UPDATE',
    [orderNumber]
  );
  if (order === undefined) return 'ORDER_NOT_FOUND';
  const rule = STEPS[step];
  const before = Number(order.status_id);
  if (!rule.from.includes(before)) return 'ORDER_STATUS_CONFLICT';
  if (step === 'ship') {
    const shipment = parcel as ShipRequest;
    await tx.query(
      'UPDATE orders SET status_id = ?, carrier = ?, tracking_number = ?, tracking_url = ?, shipped_at = ? WHERE id = ?',
      [
        rule.to,
        shipment.carrier,
        shipment.trackingNumber,
        shipment.trackingUrl ?? null,
        now,
        order.id,
      ]
    );
  } else if (step === 'deliver') {
    await tx.query(
      'UPDATE orders SET status_id = ?, delivered_at = ? WHERE id = ?',
      [rule.to, now, order.id]
    );
  } else {
    await tx.query('UPDATE orders SET status_id = ? WHERE id = ?', [
      rule.to,
      order.id,
    ]);
  }
  if (step === 'prepare') {
    await enqueueMail(tx, { type: 'ORDER_PREPARED', orderId: order.id });
  } else if (step === 'ship') {
    await enqueueMail(tx, { type: 'ORDER_SHIPPED', orderId: order.id });
  }
  const [after] = await tx.query<ParcelRow>(
    'SELECT s.code AS status, o.carrier, o.tracking_number, o.tracking_url, o.shipped_at, o.delivered_at FROM orders o JOIN order_statuses s ON s.id = o.status_id WHERE o.id = ?',
    [order.id]
  );
  const result: FulfillmentResult = {
    orderNumber,
    fulfillment: after.status as FulfillmentResult['fulfillment'],
    carrier: after.carrier,
    trackingNumber: after.tracking_number,
    trackingUrl: after.tracking_url,
    shippedAt: iso(after.shipped_at),
    deliveredAt: iso(after.delivered_at),
  };
  await recordAudit(tx, {
    userId: actor.userId,
    action: rule.label,
    entityType: 'orders',
    entityId: orderNumber,
    before: { statusId: before },
    after: { fulfillment: result.fulfillment, carrier: result.carrier },
    ip: actor.ip,
  });
  return result;
}

/** Why the buyer's cancellation changed nothing (FC 086 T1.1a, T1.1b). */
type BuyerCancelRefusal =
  | 'ORDER_NOT_FOUND'
  | 'DATA_DOMAIN_FORBIDDEN'
  | 'ORDER_STATUS_CONFLICT'
  | 'PROCESSOR_UNAVAILABLE'
  | 'ORDER_PAYMENT_ALREADY_SETTLED'
  | 'ORDER_PROCESSOR_CANCEL_REFUSED';

/** Why a resolution of a review changed nothing (FC 086 T1.2a, T1.2b). */
type ReviewRefusal =
  | 'ORDER_NOT_FOUND'
  | 'ORDER_STATUS_CONFLICT'
  | 'REVIEW_REFUND_ALREADY_PREPARED'
  | 'INSUFFICIENT_STOCK';

/** Status and title of every refusal of FC 086; the route answers with them and the code. */
export const ORDER_EXIT_REFUSALS: Readonly<
  Record<BuyerCancelRefusal | ReviewRefusal, readonly [number, string]>
> = {
  ORDER_NOT_FOUND: [404, 'Not found'],
  DATA_DOMAIN_FORBIDDEN: [403, 'Not your order'],
  ORDER_STATUS_CONFLICT: [409, 'The order is not in a status that allows it'],
  PROCESSOR_UNAVAILABLE: [503, 'The processor cannot close the payment now'],
  ORDER_PAYMENT_ALREADY_SETTLED: [409, 'The payment was already taken'],
  ORDER_PROCESSOR_CANCEL_REFUSED: [
    409,
    'The processor did not close the payment',
  ],
  REVIEW_REFUND_ALREADY_PREPARED: [
    409,
    'A refund of this order is already prepared',
  ],
  INSUFFICIENT_STOCK: [409, 'There are not enough units to sell it'],
};

/** T1.1b U and K: what each answer of the processor means for the order (null: go on). */
const CLOSED_AT_PROCESSOR: Readonly<
  Record<CancelOutcome, BuyerCancelRefusal | null>
> = {
  CANCELLED: null,
  ALREADY_PAID: 'ORDER_PAYMENT_ALREADY_SETTLED',
  CANNOT_CANCEL: 'ORDER_PROCESSOR_CANCEL_REFUSED',
};

/**
 * T1.1a and the processor's half of T1.1b, outside any transaction (no lock is held while the
 * processor answers): the order exists (E) and is the buyer's (O); if it is pending, its charge is
 * closed at the processor that holds it (R, U, K). An order no longer pending goes on without
 * calling anyone: the transaction refuses it, or replays the answer of the same key.
 *
 * @param deps - Database and the configured processors.
 * @param orderNumber - Public order number.
 * @param userId - The signed-in buyer.
 * @returns Null when the cancellation may go on, or why it may not.
 */
export async function closeBuyerPayment(
  deps: {
    db: Db;
    processors: Partial<Record<ProcessorCode, PaymentProcessorPort>>;
  },
  orderNumber: string,
  userId: string
): Promise<BuyerCancelRefusal | null> {
  const [order] = await deps.db.query<{
    user_id: string | null;
    status_id: number;
    processor_reference: string | null;
    processor_code: string;
  }>(
    'SELECT o.user_id, o.status_id, o.processor_reference, p.code AS processor_code FROM orders o JOIN payment_methods m ON m.id = o.payment_method_id JOIN payment_processors p ON p.id = m.processor_id WHERE o.order_number = ?',
    [orderNumber]
  );
  if (order === undefined) return 'ORDER_NOT_FOUND';
  // A guest purchase has no owner: no account may cancel it (A01).
  if (order.user_id !== userId) return 'DATA_DOMAIN_FORBIDDEN';
  if (Number(order.status_id) !== PENDING_PAYMENT) return null;
  const processor =
    deps.processors[order.processor_code as ProcessorCode]?.cancelSession;
  if (processor === undefined) return 'PROCESSOR_UNAVAILABLE';
  // Without a session yet there is nothing known to close: never cancel blind.
  if (order.processor_reference === null) {
    return 'ORDER_PROCESSOR_CANCEL_REFUSED';
  }
  try {
    const outcome = await processor(order.processor_reference, orderNumber);
    return CLOSED_AT_PROCESSOR[outcome];
  } catch {
    // No answer, or a server error: nothing is known to be closed.
    return 'PROCESSOR_UNAVAILABLE';
  }
}

/**
 * The transaction of T1.1b L, after the processor closed the charge: under the order's lock it must
 * still be pending, and then it is cancelled with its reservation and coupon released, its notice
 * queued and the audit entry written, all at once (T2.1).
 *
 * @param tx - The request's transaction.
 * @param orderNumber - Public order number, already admitted by {@link closeBuyerPayment}.
 * @param actor - The buyer.
 * @returns The cancelled order, or `ORDER_STATUS_CONFLICT` when it changed meanwhile.
 */
export async function cancelBuyerOrder(
  tx: TxQuery,
  orderNumber: string,
  actor: Actor
): Promise<OrderCancelResult | 'ORDER_STATUS_CONFLICT'> {
  const [order] = await tx.query<{ id: number; status_id: number }>(
    'SELECT id, status_id FROM orders WHERE order_number = ? FOR UPDATE',
    [orderNumber]
  );
  if (Number(order.status_id) !== PENDING_PAYMENT) {
    return 'ORDER_STATUS_CONFLICT';
  }
  await cancelPendingOrder(tx, order.id);
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'ORDER_CANCELLED_BY_BUYER',
    entityType: 'orders',
    entityId: orderNumber,
    before: { statusId: PENDING_PAYMENT },
    after: { status: 'CANCELLED' },
    ip: actor.ip,
  });
  return { orderNumber, status: 'CANCELLED', fulfillment: null };
}

/** The order of a review, as the resolution reads it under lock. */
interface ReviewedOrder {
  id: number;
  total_mxn_cents: number;
}

/** T1.2a S then the approval: the units leave the stock, the order is PAID and the buyer is told. */
async function approvePaid(
  tx: TxQuery,
  orderNumber: string,
  order: ReviewedOrder,
  note: string,
  actor: Actor,
  now: Date
): Promise<ResolveReviewResult | ReviewRefusal> {
  await lockOrderStock(tx, [order.id]);
  // Free units, without a subtraction of unsigned columns: stock must cover the reserved and this.
  const [short] = await tx.query<{ n: number | string }>(
    'SELECT COUNT(*) AS n FROM orders o JOIN order_items i ON i.order_id = o.id LEFT JOIN location_stock ls ON ls.location_id = o.location_id AND ls.product_id = i.product_id WHERE o.id = ? AND COALESCE(ls.stock, 0) < COALESCE(ls.reserved_stock, 0) + i.quantity LOCK IN SHARE MODE',
    [order.id]
  );
  if (Number(short.n) > 0) return 'INSUFFICIENT_STOCK';
  await tx.query(
    'UPDATE location_stock ls JOIN order_items i ON i.product_id = ls.product_id JOIN orders o ON o.id = i.order_id AND o.location_id = ls.location_id SET ls.stock = ls.stock - i.quantity WHERE o.id = ?',
    [order.id]
  );
  await recordSale(tx, {
    orderId: order.id,
    type: 'ONLINE_SALE',
    actorId: actor.userId,
  });
  await tx.query(
    'UPDATE orders SET status_id = ?, paid_at = COALESCE(paid_at, ?) WHERE id = ?',
    [PAID, now, order.id]
  );
  const coupon = await recommitCoupon(tx, order.id);
  await enqueueMail(tx, { type: 'ORDER_CONFIRMED', orderId: order.id });
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'ORDER_REVIEW_APPROVED_PAID',
    entityType: 'orders',
    entityId: orderNumber,
    before: { statusId: NEEDS_REVIEW },
    after: { status: 'PAID', note, ...coupon },
    ip: actor.ip,
  });
  return { orderNumber, status: 'PAID', fulfillment: null };
}

/** T1.2b: the refund of the whole payment, PREPARED for a second operator to confirm. */
async function prepareLateRefund(
  tx: TxQuery,
  orderNumber: string,
  order: ReviewedOrder,
  note: string,
  actor: Actor,
  now: Date
): Promise<ResolveReviewResult> {
  const refundMxnCents = Number(order.total_mxn_cents);
  const inserted = await tx.query(
    "INSERT INTO order_returns (order_id, location_id, status, reason, comment, requested_by, prepared_by, refund_mxn_cents, restock, prepared_at) SELECT o.id, o.location_id, 'PREPARED', 'LATE_PAYMENT', ?, NULL, ?, ?, 0, ? FROM orders o WHERE o.id = ?",
    [note, actor.userId, refundMxnCents, now, order.id]
  );
  const returnId = (inserted as unknown as { insertId: number }).insertId;
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'ORDER_REVIEW_REFUND_PREPARED',
    entityType: 'orders',
    entityId: orderNumber,
    before: { statusId: NEEDS_REVIEW },
    after: { returnId, refundMxnCents, note },
    ip: actor.ip,
  });
  return { orderNumber, status: 'NEEDS_REVIEW', returnId, refundMxnCents };
}

/**
 * Settles an order in review (T1.2a, T1.2b, T2.2, T2.3). Under the order's lock it must be in
 * NEEDS_REVIEW (R) and have no request in `order_returns` (N): that row is what makes the two
 * resolutions exclusive, since a prepared refund blocks an approval and an approval leaves the
 * order PAID, out of review. The caller checked the payload (V) and, for a refund, `returns:prepare`.
 *
 * @param tx - The request's transaction.
 * @param orderNumber - Public order number.
 * @param input - The resolution and the operator's note.
 * @param actor - The operator.
 * @param now - Clock.
 * @returns The order after the resolution, or why nothing changed.
 */
export async function resolveOrderReview(
  tx: TxQuery,
  orderNumber: string,
  input: ResolveReviewRequest,
  actor: Actor,
  now: Date
): Promise<ResolveReviewResult | ReviewRefusal> {
  const [order] = await tx.query<ReviewedOrder & { status_id: number }>(
    'SELECT id, status_id, total_mxn_cents FROM orders WHERE order_number = ? FOR UPDATE',
    [orderNumber]
  );
  if (order === undefined) return 'ORDER_NOT_FOUND';
  if (Number(order.status_id) !== NEEDS_REVIEW) return 'ORDER_STATUS_CONFLICT';
  const [returns] = await tx.query<{ n: number | string }>(
    'SELECT COUNT(*) AS n FROM order_returns WHERE order_id = ? LOCK IN SHARE MODE',
    [order.id]
  );
  if (Number(returns.n) > 0) return 'REVIEW_REFUND_ALREADY_PREPARED';
  const resolve =
    input.resolution === 'approve_paid' ? approvePaid : prepareLateRefund;
  return resolve(tx, orderNumber, order, input.note, actor, now);
}
