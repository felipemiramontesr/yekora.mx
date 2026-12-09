/**
 * Purge of the sandbox orders before going live (FC 027 T2.1, ADR 0012 context: Ω tests in
 * production with Mercado Pago sandbox, 241_AN §4).
 *
 * The batch is all or nothing. It is locked (`FOR UPDATE`) and judged as a whole before any
 * DELETE runs: one order with `is_test = 0`, one live payment event, one unknown order number or
 * one order whose stock is not settled aborts it with zero deletes. Only then are the rows
 * deleted, children first (return lines → returns → invoices → invoice requests → payment events
 * → order lines → queued mail → `orders`), because every foreign key to `orders` that is not
 * `SET NULL` or `CASCADE` is `ON DELETE RESTRICT` (FC 097 F0: a rehearsal with a return, a refund
 * or an invoice must be cleanable).
 *
 * Stock is reported, never rewritten. A pending order still holds `reserved_stock` and an order
 * under review has not settled it, so both abort. A paid (or later refunded) test order already
 * took its units out of `stock` (services/webhooks.ts); the purge returns that count, net of the
 * units a refunded return put back, so Ω can correct the inventory on purpose instead of having
 * it silently restored or restored twice.
 *
 * @module
 */
import type { Transactional, TxQuery } from '../../apps/api/src/services/db';

/** Statuses whose stock is settled, so the order can go without leaving a reservation behind. */
export const PURGEABLE_STATUSES = [
  'PAID',
  'PREPARING',
  'SHIPPED',
  'DELIVERED',
  'EXPIRED',
  'CANCELLED',
  'REFUNDED',
] as const;

/** Statuses whose units already left `stock` when the payment settled. */
const SOLD_STATUSES = ['PAID', 'PREPARING', 'SHIPPED', 'DELIVERED', 'REFUNDED'];

/** Which orders a purge takes. */
export type PurgeSelection =
  /** Every order marked `is_test = 1`. */
  | { kind: 'all-test' }
  /** Exactly these order numbers; every one must exist and be a test order. */
  | { kind: 'orders'; orderNumbers: readonly string[] };

/** One locked candidate, as the guard reads it. */
export interface PurgeCandidate {
  /** Primary key of the order. */
  id: number;
  /** Public order number (YEK-YYYY-XXXXXXXX). */
  order_number: string;
  /** Code of the order status. */
  status: string;
  /** Sandbox marker of the order (0 or 1). */
  is_test: number;
  /** Payment events of the order with `is_test = 0`. */
  live_events: number;
}

/** Why a batch was refused; nothing was deleted. */
export type PurgeAbortCode =
  | 'NOTHING_TO_PURGE'
  | 'UNKNOWN_ORDER'
  | 'LIVE_ORDER_IN_BATCH'
  | 'LIVE_EVENT_IN_BATCH'
  | 'UNSETTLED_ORDER_IN_BATCH';

/** Verdict of the guard on a whole batch. */
export type BatchVerdict =
  | { ok: true; orderIds: number[] }
  | { ok: false; code: PurgeAbortCode; orderNumbers: string[] };

/** What a purge did, or would do in a dry run. */
export type PurgeOutcome =
  | {
      ok: true;
      /** True when nothing was deleted on purpose. */
      dryRun: boolean;
      /** Orders deleted (or to delete). */
      orders: number;
      /** Order lines deleted (or to delete). */
      items: number;
      /** Payment events deleted (or to delete). */
      events: number;
      /** Return lines deleted (or to delete). */
      returnItems: number;
      /** Returns deleted (or to delete). */
      returns: number;
      /** Invoice requests deleted (or to delete). */
      invoiceRequests: number;
      /** Invoices (XML and PDF) deleted (or to delete). */
      invoices: number;
      /** Mail still queued for these orders, deleted (or to delete). */
      outboxEvents: number;
      /** Units that refunded returns with restock already put back into `stock`. */
      restockedUnits: number;
      /** Units that sold test orders took out of `stock`, net of `restockedUnits`; never put back. */
      soldUnits: number;
    }
  | {
      ok: false;
      dryRun: boolean;
      code: PurgeAbortCode;
      orderNumbers: string[];
    };

/**
 * Judges a locked batch as a whole (T2.1): the purge may go only if every order is a settled
 * test order with no live payment event, and every requested order number was found.
 *
 * @param candidates - The locked orders of the batch.
 * @param requested - The order numbers asked for, or null when the batch is every test order.
 * @returns The ids to delete, or the first reason to abort and the orders that caused it.
 */
export function judgeBatch(
  candidates: readonly PurgeCandidate[],
  requested: readonly string[] | null
): BatchVerdict {
  const found = new Set(candidates.map((row) => row.order_number));
  const missing = (requested ?? []).filter((number) => !found.has(number));
  if (missing.length > 0)
    return { ok: false, code: 'UNKNOWN_ORDER', orderNumbers: missing };
  if (candidates.length === 0)
    return { ok: false, code: 'NOTHING_TO_PURGE', orderNumbers: [] };
  const offenders = (
    code: PurgeAbortCode,
    test: (row: PurgeCandidate) => boolean
  ): BatchVerdict | null => {
    const rows = candidates.filter(test);
    return rows.length > 0
      ? { ok: false, code, orderNumbers: rows.map((row) => row.order_number) }
      : null;
  };
  const settled: readonly string[] = PURGEABLE_STATUSES;
  return (
    offenders('LIVE_ORDER_IN_BATCH', (row) => Number(row.is_test) !== 1) ??
    offenders('LIVE_EVENT_IN_BATCH', (row) => Number(row.live_events) > 0) ??
    offenders(
      'UNSETTLED_ORDER_IN_BATCH',
      (row) => !settled.includes(row.status)
    ) ?? { ok: true, orderIds: candidates.map((row) => row.id) }
  );
}

/** Locks the batch the selection names (static SQL, ADR 0003). */
function lockCandidates(
  tx: TxQuery,
  selection: PurgeSelection
): Promise<PurgeCandidate[]> {
  if (selection.kind === 'all-test') {
    return tx.query<PurgeCandidate>(
      'SELECT o.id, o.order_number, s.code AS status, o.is_test, (SELECT COUNT(*) FROM payment_events e WHERE e.order_id = o.id AND e.is_test = 0) AS live_events FROM orders o JOIN order_statuses s ON s.id = o.status_id WHERE o.is_test = 1 FOR UPDATE'
    );
  }
  if (selection.orderNumbers.length === 0) return Promise.resolve([]);
  return tx.query<PurgeCandidate>(
    'SELECT o.id, o.order_number, s.code AS status, o.is_test, (SELECT COUNT(*) FROM payment_events e WHERE e.order_id = o.id AND e.is_test = 0) AS live_events FROM orders o JOIN order_statuses s ON s.id = o.status_id WHERE o.order_number IN (?) FOR UPDATE',
    [selection.orderNumbers]
  );
}

/**
 * Purges a batch of sandbox orders in one transaction (T2.1). The guard runs on the locked rows
 * before any DELETE; a refused batch deletes nothing.
 *
 * @param db - Database with transactions.
 * @param selection - Every test order, or an explicit list of order numbers.
 * @param options - `dryRun` counts what would go and deletes nothing.
 * @returns Counts of what was (or would be) deleted, or why the batch was refused.
 */
export function purgeSandboxOrders(
  db: Transactional,
  selection: PurgeSelection,
  options: { dryRun: boolean }
): Promise<PurgeOutcome> {
  const { dryRun } = options;
  return db.transaction(async (tx) => {
    const candidates = await lockCandidates(tx, selection);
    const verdict = judgeBatch(
      candidates,
      selection.kind === 'orders' ? selection.orderNumbers : null
    );
    if (!verdict.ok) return { ...verdict, dryRun };
    const ids = verdict.orderIds;
    const [lines] = await tx.query<{ items: number; sold_units: number }>(
      'SELECT COUNT(*) AS items, COALESCE(SUM(CASE WHEN s.code IN (?) THEN i.quantity ELSE 0 END), 0) AS sold_units FROM order_items i JOIN orders o ON o.id = i.order_id JOIN order_statuses s ON s.id = o.status_id WHERE i.order_id IN (?)',
      [SOLD_STATUSES, ids]
    );
    const [events] = await tx.query<{ events: number }>(
      'SELECT COUNT(*) AS events FROM payment_events WHERE order_id IN (?)',
      [ids]
    );
    const [children] = await tx.query<{
      returns: number;
      return_items: number;
      invoice_requests: number;
      invoices: number;
      outbox_events: number;
      restocked_units: number;
    }>(
      "SELECT (SELECT COUNT(*) FROM order_returns WHERE order_id IN (?)) AS returns, (SELECT COUNT(*) FROM order_return_items i JOIN order_returns r ON r.id = i.return_id WHERE r.order_id IN (?)) AS return_items, (SELECT COUNT(*) FROM invoice_requests WHERE order_id IN (?)) AS invoice_requests, (SELECT COUNT(*) FROM order_invoices WHERE order_id IN (?)) AS invoices, (SELECT COUNT(*) FROM outbox_events WHERE status = 'PENDING' AND CAST(JSON_VALUE(payload, '$.orderId') AS UNSIGNED) IN (?)) AS outbox_events, (SELECT COALESCE(SUM(i.quantity), 0) FROM order_return_items i JOIN order_returns r ON r.id = i.return_id WHERE r.order_id IN (?) AND r.status = 'REFUNDED' AND r.restock = 1) AS restocked_units",
      [ids, ids, ids, ids, ids, ids]
    );
    if (!dryRun) {
      // Children first, in the order of the keys: a return line needs its return, an invoice its
      // request, and every one of them its order (RESTRICT).
      await tx.query(
        'DELETE i FROM order_return_items i JOIN order_returns r ON r.id = i.return_id WHERE r.order_id IN (?)',
        [ids]
      );
      await tx.query('DELETE FROM order_returns WHERE order_id IN (?)', [ids]);
      await tx.query('DELETE FROM order_invoices WHERE order_id IN (?)', [ids]);
      await tx.query('DELETE FROM invoice_requests WHERE order_id IN (?)', [
        ids,
      ]);
      await tx.query('DELETE FROM payment_events WHERE order_id IN (?)', [ids]);
      await tx.query('DELETE FROM order_items WHERE order_id IN (?)', [ids]);
      // Mail still waiting for an order that is about to go would fail at every retry.
      await tx.query(
        "DELETE FROM outbox_events WHERE status = 'PENDING' AND CAST(JSON_VALUE(payload, '$.orderId') AS UNSIGNED) IN (?)",
        [ids]
      );
      // FC 085 T2.3: the uses of a coupon by these orders go with them (cascade), so each coupon
      // gets them back first; otherwise its limit would stay spent by orders that never existed.
      await tx.query(
        "UPDATE coupons c JOIN (SELECT coupon_id, COUNT(*) AS n FROM coupon_redemptions WHERE order_id IN (?) AND status IN ('RESERVED', 'COMMITTED') GROUP BY coupon_id) r ON r.coupon_id = c.id SET c.used_count = GREATEST(0, CAST(c.used_count AS SIGNED) - r.n)",
        [ids]
      );
      await tx.query('DELETE FROM orders WHERE id IN (?) AND is_test = 1', [
        ids,
      ]);
    }
    const restockedUnits = Number(children.restocked_units);
    return {
      ok: true,
      dryRun,
      orders: ids.length,
      items: Number(lines.items),
      events: Number(events.events),
      returnItems: Number(children.return_items),
      returns: Number(children.returns),
      invoiceRequests: Number(children.invoice_requests),
      invoices: Number(children.invoices),
      outboxEvents: Number(children.outbox_events),
      restockedUnits,
      soldUnits: Math.max(0, Number(lines.sold_units) - restockedUnits),
    };
  });
}
