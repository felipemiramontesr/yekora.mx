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
 * FC 098 F0 (the cleanup button): the same transaction refuses a store whose latest approval says
 * `live`, and can demand that the batch still be the one a dry run showed (its fingerprint).
 *
 * @module
 */
import { createHash } from 'node:crypto';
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
  | 'UNSETTLED_ORDER_IN_BATCH'
  /** The latest consumed payments approval is for `live`: the store takes real money. */
  | 'STORE_IS_LIVE'
  /** The batch is no longer the one whose fingerprint was approved. */
  | 'BATCH_CHANGED_SINCE_PREVIEW';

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
      /** Identifies this batch, so an execution can demand the one a dry run showed. */
      fingerprint: string;
    }
  | {
      ok: false;
      dryRun: boolean;
      code: PurgeAbortCode;
      orderNumbers: string[];
    };

/** The counts that identify a batch: all but the queued mail, which the dispatcher moves alone. */
export type FingerprintCounts = Pick<
  Extract<PurgeOutcome, { ok: true }>,
  | 'orders'
  | 'items'
  | 'events'
  | 'returns'
  | 'returnItems'
  | 'invoiceRequests'
  | 'invoices'
  | 'restockedUnits'
  | 'soldUnits'
>;

/**
 * The fingerprint of a batch (FC 098 T2.1): which orders it holds, in which state, and how many
 * rows hang from them. An order that arrives, leaves or changes state gives another one.
 *
 * @param candidates - The locked orders of the batch, in any order.
 * @param counts - The nine counts of the batch.
 * @returns The first 12 hexadecimal digits of a SHA-256.
 */
export function batchFingerprint(
  candidates: readonly Pick<PurgeCandidate, 'id' | 'status'>[],
  counts: FingerprintCounts
): string {
  const orders = [...candidates]
    .sort((a, b) => a.id - b.id)
    .map((row) => `${row.id}:${row.status}`);
  const totals = [
    counts.orders,
    counts.items,
    counts.events,
    counts.returns,
    counts.returnItems,
    counts.invoiceRequests,
    counts.invoices,
    counts.restockedUnits,
    counts.soldUnits,
  ];
  return createHash('sha256')
    .update(`${orders.join(',')}|${totals.join(',')}`)
    .digest('hex')
    .slice(0, 12);
}

/**
 * Whether the latest consumed payments approval is for `live`, the same question the API asks
 * before starting in that mode (services/paymentsModeGate.ts).
 *
 * @param tx - The purge's transaction.
 * @returns True when the store takes real money.
 */
async function storeIsLive(tx: TxQuery): Promise<boolean> {
  const [latest] = await tx.query<{ target_mode: string }>(
    "SELECT target_mode FROM payments_mode_tickets WHERE status = 'CONSUMED' ORDER BY consumed_at DESC, id DESC LIMIT 1"
  );
  return latest?.target_mode === 'live';
}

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
 * @param options - `dryRun` counts what would go and deletes nothing; `expectedFingerprint`
 *   refuses a batch other than the one that was approved.
 * @returns Counts of what was (or would be) deleted, or why the batch was refused.
 */
export function purgeSandboxOrders(
  db: Transactional,
  selection: PurgeSelection,
  options: { dryRun: boolean; expectedFingerprint?: string }
): Promise<PurgeOutcome> {
  const { dryRun, expectedFingerprint } = options;
  const refuse = (code: PurgeAbortCode): PurgeOutcome => ({
    ok: false,
    dryRun,
    code,
    orderNumbers: [],
  });
  return db.transaction(async (tx) => {
    if (await storeIsLive(tx)) return refuse('STORE_IS_LIVE');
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
    const restockedUnits = Number(children.restocked_units);
    const counts: FingerprintCounts = {
      orders: ids.length,
      items: Number(lines.items),
      events: Number(events.events),
      returnItems: Number(children.return_items),
      returns: Number(children.returns),
      invoiceRequests: Number(children.invoice_requests),
      invoices: Number(children.invoices),
      restockedUnits,
      soldUnits: Math.max(0, Number(lines.sold_units) - restockedUnits),
    };
    const fingerprint = batchFingerprint(candidates, counts);
    if (
      expectedFingerprint !== undefined &&
      expectedFingerprint !== fingerprint
    )
      return refuse('BATCH_CHANGED_SINCE_PREVIEW');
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
    return {
      ok: true,
      dryRun,
      ...counts,
      outboxEvents: Number(children.outbox_events),
      fingerprint,
    };
  });
}

/** The usage line of the CLI. */
export const PURGE_USAGE =
  'Usage: bun scripts/purgeSandboxOrders.ts --all-test | --orders YEK-…,YEK-… [--execute] [--expect-fingerprint <12 hex>] [--redact-order-numbers]';

/** A parsed command line. */
export interface PurgeArgs {
  /** Which orders the purge takes. */
  selection: PurgeSelection;
  /** True unless `--execute` was given. */
  dryRun: boolean;
  /** The fingerprint a dry run showed; the purge refuses another batch. */
  expectedFingerprint?: string;
  /** True to print how many orders caused a refusal instead of their numbers. */
  redact: boolean;
}

/**
 * Reads the command line of the purge.
 *
 * @param args - Arguments after the script name.
 * @returns The parsed arguments, or null when they are not a valid call.
 */
export function parsePurgeArgs(args: readonly string[]): PurgeArgs | null {
  const after = (flag: string): string | undefined =>
    args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  const listed = after('--orders');
  let selection: PurgeSelection | null = null;
  if (args.includes('--all-test')) selection = { kind: 'all-test' };
  else if (listed !== undefined)
    selection = { kind: 'orders', orderNumbers: listed.split(',') };
  const expected = after('--expect-fingerprint');
  const badFingerprint =
    args.includes('--expect-fingerprint') &&
    !/^[0-9a-f]{12}$/.test(expected ?? '');
  if (selection === null || badFingerprint) return null;
  return {
    selection,
    dryRun: !args.includes('--execute'),
    expectedFingerprint: expected,
    redact: args.includes('--redact-order-numbers'),
  };
}

/**
 * The line of a refused batch.
 *
 * @param outcome - The refusal.
 * @param redact - True to count the offending orders instead of naming them.
 * @returns One line.
 */
export function refusalLine(
  outcome: Extract<PurgeOutcome, { ok: false }>,
  redact: boolean
): string {
  const head = `[FAIL] purge refused (${outcome.code}), nothing deleted`;
  return redact
    ? `${head} (${outcome.orderNumbers.length} offending order(s))`
    : `${head}: ${outcome.orderNumbers.join(', ') || '—'}`;
}

/**
 * The evidence of a purge or of its dry run: when, in which mode and how much, never a secret or
 * personal data.
 *
 * @param outcome - What was, or would be, deleted.
 * @param at - Current time.
 * @param mode - `PAYMENTS_MODE` of the shell, when it has one.
 * @returns The counts, the stock to correct and the fingerprint of the batch.
 */
export function successLines(
  outcome: Extract<PurgeOutcome, { ok: true }>,
  at: Date,
  mode: string | undefined
): string[] {
  return [
    `[OK] ${outcome.dryRun ? 'dry run, would delete' : 'deleted'} at ${at.toISOString()} (PAYMENTS_MODE=${mode ?? 'unset'}): ${outcome.orders} orders, ${outcome.items} lines, ${outcome.events} payment events, ${outcome.returns} returns (${outcome.returnItems} lines), ${outcome.invoiceRequests} invoice requests, ${outcome.invoices} invoices, ${outcome.outboxEvents} queued mails`,
    `[STOCK] ${outcome.soldUnits} units left stock through sold test orders (net of ${outcome.restockedUnits} put back by refunded returns); the purge does not touch stock: correct it with a Kardex movement`,
    `[FINGERPRINT] ${outcome.fingerprint}`,
  ];
}
