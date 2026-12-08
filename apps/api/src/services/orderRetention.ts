/**
 * The legal retention of orders on the database (FC 095, K-96): which orders may be erased, the
 * legal hold that forbids it, and the erasure itself.
 *
 * An order is kept at least 10 years (CCom 38, 46, 49), then erased for real: the owner sees a
 * preview first, and only an owner who confirmed a backup runs the purge (the route asks for it).
 * What may go is decided by `retentionGates` (T1.1); this module reads the facts and deletes, in
 * the order the foreign keys demand, a few orders at a time. The cash shifts and the reviews that
 * hung on an erased order keep their rows: `031` turned those two keys into SET NULL. Nothing
 * personal enters the audit trail: it holds counts and dates, never a name or a reason.
 *
 * Every statement is static SQL with `?` placeholders (A03); the orders of a batch are walked one
 * statement at a time instead of building an `IN (…)`.
 *
 * @module
 */
import {
  computeRetentionDeadline,
  evaluateOrderPurgeEligibility,
  isTerminalOrderStatus,
  retentionCutoff,
  TERMINAL_ORDER_STATUS_IDS,
} from '../lib/retentionGates';
import { recordAudit } from './audit';
import type { Db, TxQuery } from './db';

/** The most orders one preview or purge touches, so no transaction grows without bound. */
const MAX_BATCH = 100;

/** The fewest characters a reason for a legal hold may have once trimmed. */
const MIN_HOLD_REASON_LENGTH = 5;

/** The most characters `orders.legal_hold_reason` holds. */
const MAX_HOLD_REASON_LENGTH = 240;

/** Who asks, as the audit trail records it. */
interface RetentionActor {
  /** The owner's account. */
  userId: string;
  /** Client address, technical telemetry the trail allows. */
  ip: string | null;
}

/** One order that may be erased. */
interface PurgeCandidate {
  /** `orders.id`. */
  id: number;
  /** The public number of the order. */
  orderNumber: string;
  /** When it was created. */
  createdAt: Date;
}

/** What the owner sees before an erasure: a batch, never the data of the orders. */
interface RetentionPreview {
  /** Orders created before this instant have finished their term. */
  cutoff: Date;
  /** How many orders the batch holds. */
  count: number;
  /** Creation of the oldest, or null when the batch is empty. */
  oldest: Date | null;
  /** Creation of the newest, or null when the batch is empty. */
  newest: Date | null;
  /** The numbers of the batch, oldest first. */
  orderNumbers: string[];
}

/** Why a change of the legal hold changed nothing. */
type LegalHoldRefusal = 'ORDER_NOT_FOUND' | 'LEGAL_HOLD_REASON_REQUIRED';

/** The size of a batch: between one and {@link MAX_BATCH}, whatever was asked. */
function batchSize(limit: number): number {
  return Number.isFinite(limit)
    ? Math.min(MAX_BATCH, Math.max(1, Math.floor(limit)))
    : MAX_BATCH;
}

/**
 * The orders of the batch that pass T1.1, oldest first. The database brings the orders whose term
 * is over, the ones that can go first, and the gate decides each: an order held, still moving or
 * with an open return or invoice request is left where it is.
 *
 * @param db - Database port, or the transaction of the purge.
 * @param now - The clock.
 * @param limit - How many orders at most.
 * @returns The orders that may be erased.
 */
async function eligibleOrders(
  db: TxQuery,
  now: Date,
  limit: number
): Promise<PurgeCandidate[]> {
  const rows = await db.query<{
    id: number;
    order_number: string;
    created_at: Date;
    status_id: number;
    legal_hold: number;
    open_exceptions: number;
  }>(
    "SELECT o.id, o.order_number, o.created_at, o.status_id, o.legal_hold, (EXISTS (SELECT 1 FROM order_returns r WHERE r.order_id = o.id AND r.status IN ('REQUESTED', 'PREPARED', 'REFUNDING')) OR EXISTS (SELECT 1 FROM invoice_requests q WHERE q.order_id = o.id AND q.status = 'PENDING')) AS open_exceptions FROM orders o WHERE o.created_at < ? ORDER BY (o.status_id IN (?, ?, ?, ?) AND o.legal_hold = 0 AND open_exceptions = 0) DESC, o.created_at, o.id LIMIT ?",
    [retentionCutoff(now), ...TERMINAL_ORDER_STATUS_IDS, batchSize(limit)]
  );
  return rows
    .filter(
      (row) =>
        evaluateOrderPurgeEligibility({
          retentionElapsed: now >= computeRetentionDeadline(row.created_at),
          terminalStatus: isTerminalOrderStatus(row.status_id),
          noLegalHold: Number(row.legal_hold) === 0,
          noOpenExceptions: Number(row.open_exceptions) === 0,
        }).eligible
    )
    .map((row) => ({
      id: row.id,
      orderNumber: row.order_number,
      createdAt: row.created_at,
    }));
}

/**
 * The preview of an erasure (FC 095 T1.1): how many orders are due, since when and which. It never
 * deletes and never changes a row.
 *
 * @param db - Database port.
 * @param now - The clock.
 * @param limit - How many orders at most, up to 100.
 * @returns The batch the next purge would take.
 */
export async function previewEligibleOrders(
  db: Db,
  now: Date,
  limit: number
): Promise<RetentionPreview> {
  const orders = await eligibleOrders(db, now, limit);
  return {
    cutoff: retentionCutoff(now),
    count: orders.length,
    oldest: orders[0]?.createdAt ?? null,
    newest: orders[orders.length - 1]?.createdAt ?? null,
    orderNumbers: orders.map((order) => order.orderNumber),
  };
}

/**
 * Puts a legal hold on an order, or lifts it (FC 095 T1.1 H): a held order is never erased, however
 * old. The hold needs a reason of a few words, kept on the order for the owner and never in the
 * audit trail, which records only that the hold changed.
 *
 * @param tx - Transaction.
 * @param orderNumber - The public number of the order.
 * @param hold - True to hold it, false to lift the hold.
 * @param reason - Why, required to hold; ignored when lifting.
 * @param actor - The owner.
 * @returns Null when the hold changed, or why it did not.
 */
export async function setOrderLegalHold(
  tx: TxQuery,
  orderNumber: string,
  hold: boolean,
  reason: string | undefined,
  actor: RetentionActor
): Promise<LegalHoldRefusal | null> {
  const text = (reason ?? '').trim();
  if (hold && text.length < MIN_HOLD_REASON_LENGTH) {
    return 'LEGAL_HOLD_REASON_REQUIRED';
  }
  const [order] = await tx.query<{ id: number; legal_hold: number }>(
    'SELECT id, legal_hold FROM orders WHERE order_number = ? FOR UPDATE',
    [orderNumber]
  );
  if (order === undefined) return 'ORDER_NOT_FOUND';
  await tx.query(
    'UPDATE orders SET legal_hold = ?, legal_hold_reason = ? WHERE id = ?',
    [
      hold ? 1 : 0,
      hold ? text.slice(0, MAX_HOLD_REASON_LENGTH) : null,
      order.id,
    ]
  );
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'ORDER_LEGAL_HOLD_UPDATED',
    entityType: 'orders',
    entityId: orderNumber,
    before: { legalHold: Number(order.legal_hold) === 1 },
    after: { legalHold: hold },
    ip: actor.ip,
  });
  return null;
}

/**
 * Erases for real the orders of one batch that pass T1.1 (FC 095 T2.2), in the order the foreign
 * keys demand: the items of its returns, the returns, the issued invoices, the invoice requests,
 * the payment events, the mail it queued, its lines and the order. The cash shifts, the stock
 * ledger and the reviews of the order keep their rows (SET NULL). Each order is locked and judged
 * again before it goes, so a hold put on it a moment ago still wins. When any went, one audit entry
 * records how many and the cutoff, and nothing else.
 *
 * @param tx - Transaction of the batch.
 * @param now - The clock.
 * @param limit - How many orders at most, up to 100.
 * @param actor - The owner.
 * @returns How many orders were erased.
 */
export async function purgeEligibleOrders(
  tx: TxQuery,
  now: Date,
  limit: number,
  actor: RetentionActor
): Promise<number> {
  const candidates = await eligibleOrders(tx, now, limit);
  // The lock and the second judgement: a hold taken meanwhile leaves no row here.
  const locked = (
    await Promise.all(
      candidates.map((order) =>
        tx.query<{ id: number }>(
          'SELECT id FROM orders WHERE id = ? AND legal_hold = 0 FOR UPDATE',
          [order.id]
        )
      )
    )
  ).flat();
  const ids = locked.map((row) => row.id);
  // One connection runs these in order; Promise.all only stops waiting between them.
  await Promise.all(
    ids.map((id) =>
      tx.query(
        'DELETE FROM order_return_items WHERE return_id IN (SELECT id FROM order_returns WHERE order_id = ?)',
        [id]
      )
    )
  );
  await Promise.all(
    ids.map((id) =>
      tx.query('DELETE FROM order_returns WHERE order_id = ?', [id])
    )
  );
  await Promise.all(
    ids.map((id) =>
      tx.query('DELETE FROM order_invoices WHERE order_id = ?', [id])
    )
  );
  await Promise.all(
    ids.map((id) =>
      tx.query('DELETE FROM invoice_requests WHERE order_id = ?', [id])
    )
  );
  await Promise.all(
    ids.map((id) =>
      tx.query('DELETE FROM payment_events WHERE order_id = ?', [id])
    )
  );
  // The mail of an order names it by id inside the payload; one still waiting stays for the sender.
  await Promise.all(
    ids.map((id) =>
      tx.query(
        "DELETE FROM outbox_events WHERE status IN ('SENT', 'FAILED') AND CAST(JSON_VALUE(payload, '$.orderId') AS UNSIGNED) = ?",
        [id]
      )
    )
  );
  await Promise.all(
    ids.map((id) =>
      tx.query('DELETE FROM order_items WHERE order_id = ?', [id])
    )
  );
  await Promise.all(
    ids.map((id) => tx.query('DELETE FROM orders WHERE id = ?', [id]))
  );
  if (ids.length === 0) return 0;
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'ORDERS_RETENTION_PURGED',
    entityType: 'orders',
    entityId: '*',
    before: null,
    after: { purged: ids.length, cutoff: retentionCutoff(now).toISOString() },
    ip: actor.ip,
  });
  return ids.length;
}
