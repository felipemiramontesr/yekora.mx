/**
 * Returns and refunds (FC 071, K-80): the buyer asks, one operator prepares the refund, another
 * confirms it and the money goes back through the processor that took it.
 *
 * - {@link requestReturn}: the buyer's request, every line through the eligibility gate (T1.1).
 * - {@link prepareReturn}: an operator with `returns:prepare` sets the amount and whether the units
 *   go back to the shelf.
 * - {@link confirmReturn}: an operator with `returns:confirm` who is not the preparer (T1.2, T2.1)
 *   executes it. The order is always intent → call → close (T2.4): the first transaction records
 *   that the refund is being made, the processor is asked once with an idempotency key derived from
 *   the request, and the second transaction closes it. If the process dies in between, the request
 *   stays REFUNDING and confirming again finds the same refund at the processor.
 * - {@link isReturnRefund}: tells the webhook of FC 069 that a refund at the processor is ours.
 *
 * FC 086 adds the reason `LATE_PAYMENT`: an operator prepares, without lines and without restock,
 * the refund of a payment that arrived after its order closed (ordersFsm.ts), and the same
 * confirmation by a second operator executes it and leaves the order REFUNDED.
 *
 * FC 126 ties the refund to how the order was paid: cash goes back in cash, a charge of the terminal
 * goes back on the terminal and only whole, and an online payment through its processor. Cash for a
 * cancelled card is the one exception, switched off until the bank authorizes it.
 *
 * FC 131 lets any active store take a return, whichever store sold the order: the merchandise and
 * the cash go through the store that receives it, and a charge of a terminal still goes back only
 * in the store that made it (T1.4). A return the buyer already asked for moves to the store they
 * brought it to ({@link reassignReturn}).
 *
 * FC 145 lets the counter look an order up before asking ({@link readCounterOrder}), so nobody types
 * the SKU of a product.
 *
 * FC 134 lets the buyer read their own requests ({@link listBuyerReturns}), without what the staff
 * writes or has not settled yet.
 *
 * Nothing here keeps personal data: the audit entries carry ids, amounts and codes.
 *
 * @module
 */
import {
  isLineReturnable,
  withinRevocationWindow,
} from '../../../../lib/account/returnRules';
import type {
  BuyerReturnView,
  CounterReturnOrder,
  ProcessorErrorBody,
  ReturnChannel,
  ReturnRequest,
  ReturnView,
} from '../../../../lib/account/returnTypes';
import { problem } from '../lib/problem';
import { recordAudit } from './audit';
import type { ProcessorCode } from './checkout';
import type { Db, Transactional, TxQuery } from './db';
import { scanPage } from '../lib/encryptedScan';
import { pageOf, pageOfScan } from '../lib/keyset';
import { codesShowing } from '../lib/searchLabels';
import { buyerHolds, type orderSearchOf } from './orderReads';
import { notifyStockAlertsAfterRestock } from './engagement';
import { lockReturnRestockStock, recordReturnRestock } from './inventoryLedger';
import { enqueueMail } from './outbox';
import {
  NO_ANSWER_TYPE,
  PaymentProcessorError,
  type PaymentProcessorPort,
} from './paymentPort';
import {
  classifyRefundProcessorFailure,
  type RefundFailureCode,
} from './refundErrorGate';
import {
  type CancelledCardProof,
  type ConfirmationCode,
  counterMethodOf,
  decideCancelledCard,
  decideConfirmation,
  decideCounterRefund,
  decideReturnLine,
  type EligibilityCode,
  isProofComplete,
  isTerminalSale,
  type RefundMethod,
  withinReturnWindow,
} from './returnsEligibility';
import { drawerCash, writeMovement } from './posShifts';
import { decideCrossStoreConfirmation } from './locationGates';
import {
  activeLocations,
  refuseStoreOf,
  type StoreActor,
  type StoreRefusal,
} from './locations';

/** Why a request changed nothing: the rows of both gates and the cases of the routes. */
export type ReturnRefusal =
  | Exclude<EligibilityCode, 'RETURN_ELIGIBLE_OK'>
  | Exclude<ConfirmationCode, 'REFUND_CONFIRMED_EXECUTE'>
  | 'ORDER_NOT_FOUND'
  | 'LOCATION_NOT_FOUND'
  | 'RETURN_PAYLOAD_INVALID'
  | 'RETURN_NOT_FOUND'
  | 'RETURN_STATUS_CONFLICT'
  | 'MANUAL_REFERENCE_REQUIRED'
  | RefundFailureCode
  | 'REFUND_METHOD_REQUIRED'
  | 'REFUND_METHOD_MISMATCH'
  | 'TERMINAL_PARTIAL_RETURN_FORBIDDEN'
  | 'FINAL_SALE_RESTOCK_FORBIDDEN'
  | 'TERMINAL_EXCEPTION_DISABLED'
  | 'EXCEPTION_PERMISSION_FORBIDDEN'
  | 'EXCEPTION_PROOF_REQUIRED'
  | 'POS_SHIFT_CLOSED_REJECT'
  | 'INSUFFICIENT_DRAWER_CASH_REJECT';

/** Status and title of each refusal; the route answers with them and the code as the detail. */
export const RETURN_REFUSALS: Readonly<
  Record<ReturnRefusal, readonly [number, string]>
> = {
  DATA_DOMAIN_FORBIDDEN: [403, 'This order is not yours'],
  ORDER_NOT_FOUND: [404, 'Not found'],
  RETURN_NOT_FOUND: [404, 'Not found'],
  LOCATION_NOT_FOUND: [404, 'Unknown or inactive store'],
  ORDER_NOT_DELIVERED_REJECT: [409, 'The order has not been delivered'],
  WINDOW_EXPIRED_REJECT: [409, 'The window of 30 days to return is over'],
  PRODUCT_NON_RETURNABLE_REJECT: [
    409,
    'A product of the request cannot be returned',
  ],
  INVALID_QUANTITY_REJECT: [400, 'The units asked cannot be returned'],
  RETURN_PAYLOAD_INVALID: [
    400,
    'The request names a line twice or one the order lacks',
  ],
  RETURN_STATUS_CONFLICT: [409, 'The request is not in a stage that allows it'],
  FINAL_SALE_RESTOCK_FORBIDDEN: [
    409,
    'A final sale cannot go back to the stock by itself',
  ],
  RETURN_NOT_PREPARED_REJECT: [409, 'The refund has not been prepared'],
  UNAUTHORIZED_CONFIRMER_REJECT: [403, 'You cannot confirm refunds'],
  DUAL_CONTROL_VIOLATION_REJECT: [
    403,
    'Another person has to confirm what you prepared',
  ],
  INVALID_REFUND_AMOUNT_REJECT: [409, 'The amount exceeds what the order paid'],
  REFUND_METHOD_REQUIRED: [
    400,
    'A counter refund is paid back in cash or on the terminal',
  ],
  REFUND_METHOD_MISMATCH: [
    409,
    'The refund goes back the way the order was paid',
  ],
  TERMINAL_PARTIAL_RETURN_FORBIDDEN: [
    409,
    'A sale charged on the terminal is only returned whole',
  ],
  TERMINAL_EXCEPTION_DISABLED: [
    403,
    'Cash for a cancelled card is not available',
  ],
  EXCEPTION_PERMISSION_FORBIDDEN: [
    403,
    'You cannot authorize cash for a cancelled card',
  ],
  EXCEPTION_PROOF_REQUIRED: [
    400,
    'The refusal of the terminal, the reason and the signed receipt are required',
  ],
  POS_SHIFT_CLOSED_REJECT: [409, 'Open a shift before giving cash back'],
  INSUFFICIENT_DRAWER_CASH_REJECT: [400, 'The drawer does not hold it'],
  MANUAL_REFERENCE_REQUIRED: [
    400,
    'The reference of the refund made by hand is required',
  ],
  REFUND_PROCESSOR_UNAVAILABLE: [503, 'The processor cannot refund now'],
  REFUND_PROCESSOR_ERROR: [502, 'The processor did not accept the refund'],
  REFUND_PROCESSOR_PERMISSION_DENIED: [
    502,
    'The payment processor refused the request for missing permissions',
  ],
};

/** Who acts, for the audit entry. */
interface Actor {
  /** The operator's user id. */
  userId: string;
  /** Client address. */
  ip: string | null;
}

/**
 * The statuses of `order_statuses` a refund moves between. NEEDS_REVIEW (6) is a late payment whose
 * refund an operator prepared (FC 086 T2.3): once confirmed, it settles the order as REFUNDED too.
 */
const REFUNDED_ORDER = 5;
const SETTLED_BY_REFUND: ReadonlySet<number> = new Set([2, 6, 7, 8, 9]);

const iso = (date: Date | null) =>
  date === null ? null : new Date(date).toISOString();

/** A request as MariaDB returns it with its order number. */
interface ReturnRow {
  id: number;
  order_number: string;
  status: ReturnView['status'];
  reason: ReturnView['reason'];
  comment: string | null;
  refund_mxn_cents: number | null;
  restock: number | null;
  created_at: Date;
  prepared_at: Date | null;
  confirmed_at: Date | null;
  /** `orders.channel`: 'pos' for a counter sale (FC 076). */
  channel?: string;
  /** What the order's items came to after its coupon, and the coupon's discount (FC 085). */
  items_total_mxn_cents?: number;
  discount_mxn_cents?: number;
  /** `payment_processors.code` of the order's method (FC 109 T1.2); null without one. */
  processor_code?: OrderProcessor | null;
  /** `payment_methods.code` of the order (FC 126); null without one. */
  method_code?: string | null;
  /** What the order paid in all. */
  total_mxn_cents?: number | string;
  /** The store that received the return, and the one that sold the order (FC 131). */
  location_id?: number;
  order_location_id?: number;
}

/** A line of a request, with what its sale kept for the refund (FC 113 T2.4). */
interface ReturnedLine {
  return_id: number;
  sku: string;
  /** Units this request gives back. */
  quantity: number;
  unit_price_mxn_cents: number;
  /** Units of the line that were sold. */
  sold_quantity: number;
  /** The discount the line took, or null for an order placed before the copy existed. */
  item_discount_mxn_cents: number | null;
  /** Units of the same line in earlier requests that were not rejected. */
  prior_quantity: number;
  /** 0 when the line was sold as a final sale (FC 142 T1.2). */
  allows_return: number;
}

/**
 * The share of a line's discount that some of its units carry (FC 113 T2.4): the difference
 * between the share up to these units and the share up to the earlier ones. The differences of
 * any number of partial returns add up to the discount exactly; rounding each part on its own
 * would lose or repeat cents.
 */
function discountOf(line: ReturnedLine, lineDiscount: number): number {
  const sold = Number(line.sold_quantity);
  const prior = Number(line.prior_quantity);
  const upTo = (units: number) => Math.round((lineDiscount * units) / sold);
  return upTo(prior + Number(line.quantity)) - upTo(prior);
}

/**
 * What the units of a request cost the buyer (FC 085 T2.8, FC 113 T2.4): their price minus the
 * discount each line took when it was sold, so a coupon that covered one product is given back
 * only for that product. An order from before that copy is prorated over the whole order, as it
 * always was. It is a suggestion: a person decides the amount.
 *
 * @returns The cents, or null without a coupon or without lines.
 */
function suggestedNet(
  row: ReturnRow,
  lines: readonly ReturnedLine[]
): number | null {
  const discount = Number(row.discount_mxn_cents ?? 0);
  // A late payment's refund has no lines (FC 086): it gives back the whole payment.
  if (discount === 0 || lines.length === 0) return null;
  let gross = 0;
  let taken = 0;
  let copied = true;
  for (const line of lines) {
    gross += Number(line.unit_price_mxn_cents) * Number(line.quantity);
    if (line.item_discount_mxn_cents === null) copied = false;
    else taken += discountOf(line, Number(line.item_discount_mxn_cents));
  }
  if (copied) return gross - taken;
  const paid = Number(row.items_total_mxn_cents);
  return Math.round((gross * paid) / (paid + discount));
}

/**
 * What the board needs to pay an order back the way it was paid (FC 126 D9, D10): the derived way,
 * whether only the whole sale goes back, and its total.
 */
function refundWayOf(row: ReturnRow): Partial<ReturnView> {
  if (!row.method_code || !row.processor_code) return {};
  const online = row.processor_code === 'LOCAL' ? null : row.processor_code;
  const way = online ?? counterMethodOf(row.method_code);
  return {
    ...(way === null ? {} : { expectedRefundMethod: way }),
    fullOrderOnly: isTerminalSale(row.method_code),
    orderTotalMxnCents: Number(row.total_mxn_cents),
  };
}

/** The requests of `rows` with their lines, as the contract names them. */
async function withLines(
  db: TxQuery,
  rows: readonly ReturnRow[]
): Promise<ReturnView[]> {
  if (rows.length === 0) return [];
  const lines = await db.query<ReturnedLine>(
    "SELECT ri.return_id, i.sku, ri.quantity, i.unit_price_mxn_cents, i.quantity AS sold_quantity, i.discount_mxn_cents AS item_discount_mxn_cents, (SELECT COALESCE(SUM(x.quantity), 0) FROM order_return_items x JOIN order_returns rp ON rp.id = x.return_id WHERE x.order_item_id = ri.order_item_id AND x.return_id < ri.return_id AND rp.status <> 'REJECTED') AS prior_quantity, i.allows_return FROM order_return_items ri JOIN order_items i ON i.id = ri.order_item_id WHERE ri.return_id IN (?) ORDER BY ri.id",
    [rows.map((row) => row.id)]
  );
  return rows.map((row) => {
    const own = lines.filter((line) => line.return_id === row.id);
    return {
      id: row.id,
      orderNumber: row.order_number,
      status: row.status,
      reason: row.reason,
      comment: row.comment,
      items: own.map((line) => ({
        sku: line.sku,
        quantity: Number(line.quantity),
      })),
      suggestedNetMxnCents: suggestedNet(row, own),
      refundMxnCents:
        row.refund_mxn_cents === null ? null : Number(row.refund_mxn_cents),
      restock: row.restock === null ? null : Number(row.restock) === 1,
      ...(own.some((line) => Number(line.allows_return) === 0)
        ? { restockForbidden: true }
        : {}),
      createdAt: iso(row.created_at) as string,
      preparedAt: iso(row.prepared_at),
      confirmedAt: iso(row.confirmed_at),
      counter: row.channel === 'pos',
      ...(row.processor_code ? { processor: row.processor_code } : {}),
      ...refundWayOf(row),
      ...(row.location_id === undefined
        ? {}
        : {
            locationId: Number(row.location_id),
            orderLocationId: Number(row.order_location_id),
          }),
    };
  });
}

/** One request by id, as the contract names it. */
async function viewOf(db: TxQuery, id: number): Promise<ReturnView> {
  const rows = await db.query<ReturnRow>(
    'SELECT r.id, o.order_number, r.status, r.reason, r.comment, r.refund_mxn_cents, r.restock, r.created_at, r.prepared_at, r.confirmed_at, o.channel, o.items_total_mxn_cents, o.discount_mxn_cents, o.total_mxn_cents, m.code AS method_code, p.code AS processor_code, r.location_id, o.location_id AS order_location_id FROM order_returns r JOIN orders o ON o.id = r.order_id LEFT JOIN payment_methods m ON m.id = o.payment_method_id LEFT JOIN payment_processors p ON p.id = m.processor_id WHERE r.id = ?',
    [id]
  );
  return (await withLines(db, rows))[0];
}

/** A line of the order as the request reads it. */
interface SoldLine {
  id: number;
  sku: string;
  quantity: number;
  allows_return: number;
  returned: number | string;
}

/**
 * The lines a request gives back, each through T1.1: a final sale by its reason and channel (FC 142
 * T1.1). A sale charged on the terminal only goes back
 * whole (FC 126 T1.1 F, T1.4): every line and every unit, with no earlier return.
 *
 * @param lines - Every line of the order.
 * @param request - What was asked.
 * @param order - The conditions of T1.1 the whole order shares: bought online (O), inside the five
 * business days (V), and whether it is a terminal sale.
 * @returns The rows to write, or why the request is refused.
 */
function chooseLines(
  lines: readonly SoldLine[],
  request: ReturnRequest,
  order: {
    owner: boolean;
    delivered: boolean;
    withinWindow: boolean;
    onlineChannel: boolean;
    withinRevocation: boolean;
    terminal: boolean;
  }
): { id: number; quantity: number }[] | ReturnRefusal {
  const { terminal, onlineChannel, withinRevocation, ...shared } = order;
  const chosen: { id: number; quantity: number }[] = [];
  for (const asked of request.items) {
    const line = lines.find((candidate) => candidate.sku === asked.sku);
    if (line === undefined) {
      return order.owner ? 'RETURN_PAYLOAD_INVALID' : 'DATA_DOMAIN_FORBIDDEN';
    }
    const verdict = decideReturnLine({
      ...shared,
      allowsReturn: isLineReturnable({
        allowsReturn: Number(line.allows_return) === 1,
        reason: request.reason,
        onlineChannel,
        withinRevocation,
      }),
      // The units of a terminal sale are judged below, over the whole sale.
      validQuantity:
        terminal ||
        asked.quantity <= Number(line.quantity) - Number(line.returned),
    });
    if (verdict !== 'RETURN_ELIGIBLE_OK') return verdict;
    chosen.push({ id: line.id, quantity: asked.quantity });
  }
  const whole = lines.every(
    (line) =>
      Number(line.returned) === 0 &&
      chosen.some(
        (own) => own.id === line.id && own.quantity === Number(line.quantity)
      )
  );
  return terminal && !whole ? 'TERMINAL_PARTIAL_RETURN_FORBIDDEN' : chosen;
}

/**
 * The buyer asks for a return. Every line goes through T1.1 in the order of the request and the
 * first one that fails refuses the whole request, so nothing is half accepted.
 *
 * @param tx - The caller's transaction.
 * @param input - Order number, the buyer's account, the lines, the reason and the clock.
 * @param actor - Who acts, for the audit entry.
 * @returns The request created, or why nothing was created.
 */
export async function requestReturn(
  tx: TxQuery,
  input: {
    orderNumber: string;
    userId: string;
    request: ReturnRequest;
    now: Date;
    /**
     * The store whose staff receives the merchandise at the counter, of a sale of any store or of
     * the online one (FC 076 F3, FC 131); absent when the buyer asks.
     */
    counterLocationId?: number;
  },
  actor: Actor
): Promise<ReturnView | ReturnRefusal> {
  const [order] = await tx.query<{
    id: number;
    location_id: number;
    user_id: string | null;
    status_id: number;
    delivered_at: Date | null;
    method_code: string | null;
    channel: string;
  }>(
    'SELECT id, location_id, user_id, status_id, delivered_at, (SELECT m.code FROM payment_methods m WHERE m.id = orders.payment_method_id) AS method_code, channel FROM orders WHERE order_number = ? FOR UPDATE',
    [input.orderNumber]
  );
  if (order === undefined) return 'ORDER_NOT_FOUND';
  // The staff may ask for any order; the buyer only for their own.
  const counter = input.counterLocationId !== undefined;
  const receiver = input.counterLocationId ?? Number(order.location_id);
  // The store may have been switched off since the person chose it (FC 131 C2).
  if (counter && (await activeLocations(tx, [receiver])).length === 0) {
    return 'LOCATION_NOT_FOUND';
  }
  const skus = input.request.items.map((line) => line.sku);
  if (new Set(skus).size !== skus.length) return 'RETURN_PAYLOAD_INVALID';
  const lines = await tx.query<SoldLine>(
    'SELECT i.id, i.sku, i.quantity, i.allows_return, COALESCE(SUM(ri.quantity), 0) AS returned FROM order_items i LEFT JOIN order_return_items ri ON ri.order_item_id = i.id WHERE i.order_id = ? GROUP BY i.id, i.sku, i.quantity, i.allows_return',
    [order.id]
  );
  const chosen = chooseLines(lines, input.request, {
    owner: counter || order.user_id === input.userId,
    delivered: Number(order.status_id) === DELIVERED,
    withinWindow: withinReturnWindow(order.delivered_at, input.now),
    onlineChannel: order.channel === 'online',
    withinRevocation: withinRevocationWindow(
      iso(order.delivered_at),
      input.now
    ),
    terminal: isTerminalSale(order.method_code),
  });
  if (typeof chosen === 'string') return chosen;
  const comment = input.request.comment ?? null;
  const inserted = await tx.query(
    'INSERT INTO order_returns (order_id, location_id, reason, comment, requested_by) VALUES (?, ?, ?, ?, ?)',
    [
      order.id,
      receiver,
      input.request.reason,
      comment === '' ? null : comment,
      input.userId,
    ]
  );
  const insertId = (inserted as unknown as { insertId: number }).insertId;
  await tx.query(
    'INSERT INTO order_return_items (return_id, order_item_id, quantity) VALUES ?',
    [chosen.map((line) => [insertId, line.id, line.quantity])]
  );
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'RETURN_REQUESTED',
    entityType: 'order_returns',
    entityId: String(insertId),
    before: null,
    after: { order: input.orderNumber, lines: chosen.length },
    ip: actor.ip,
  });
  return viewOf(tx, insertId);
}

/** `order_statuses.id` of a delivered order. */
const DELIVERED = 9;

/** The requests of an order nobody prepared yet, each with its lines. */
async function openRequestsOf(
  db: TxQuery,
  orderId: number
): Promise<CounterReturnOrder['openRequests']> {
  const rows = await db.query<{
    id: number;
    location_id: number;
    reason: CounterReturnOrder['openRequests'][number]['reason'];
    sku: string;
    quantity: number;
  }>(
    "SELECT r.id, r.location_id, r.reason, i.sku, ri.quantity FROM order_returns r JOIN order_return_items ri ON ri.return_id = r.id JOIN order_items i ON i.id = ri.order_item_id WHERE r.order_id = ? AND r.status = 'REQUESTED' ORDER BY r.id, ri.id",
    [orderId]
  );
  const requests = new Map<
    number,
    CounterReturnOrder['openRequests'][number]
  >();
  for (const row of rows) {
    const id = Number(row.id);
    const known = requests.get(id) ?? {
      id,
      locationId: Number(row.location_id),
      reason: row.reason,
      items: [],
    };
    known.items.push({ sku: row.sku, quantity: Number(row.quantity) });
    requests.set(id, known);
  }
  return [...requests.values()];
}

/**
 * An order as the counter looks it up to receive its return (FC 145 T1.1), of any store or of the
 * online one. It reads no column of the buyer, and a blocked order answers like one that does not
 * exist, so the number of an order tells nothing about who bought it.
 *
 * @param db - Database port.
 * @param orderNumber - Public number of the order, already well formed.
 * @param now - Current time, for the two windows.
 * @returns The order with what may still come back, or null when there is none to show.
 */
export async function readCounterOrder(
  db: TxQuery,
  orderNumber: string,
  now: Date
): Promise<CounterReturnOrder | null> {
  const [order] = await db.query<{
    id: number;
    location_id: number | null;
    status_id: number;
    delivered_at: Date | null;
    method_code: string | null;
    channel: ReturnChannel;
  }>(
    'SELECT id, location_id, status_id, delivered_at, channel, (SELECT m.code FROM payment_methods m WHERE m.id = orders.payment_method_id) AS method_code FROM orders WHERE order_number = ? AND blocked_at IS NULL',
    [orderNumber]
  );
  if (order === undefined) return null;
  const [lines, openRequests] = await Promise.all([
    db.query<{
      sku: string;
      name_es: string;
      name_en: string;
      quantity: number;
      unit_price_mxn_cents: number | string;
      allows_return: number;
      returned: number | string;
    }>(
      'SELECT i.sku, p.name_es, p.name_en, i.quantity, i.unit_price_mxn_cents, i.allows_return, COALESCE(SUM(ri.quantity), 0) AS returned FROM order_items i JOIN products p ON p.id = i.product_id LEFT JOIN order_return_items ri ON ri.order_item_id = i.id WHERE i.order_id = ? GROUP BY i.id, i.sku, p.name_es, p.name_en, i.quantity, i.unit_price_mxn_cents, i.allows_return ORDER BY i.id',
      [order.id]
    ),
    openRequestsOf(db, order.id),
  ]);
  const deliveredAt = iso(order.delivered_at);
  return {
    orderNumber,
    channel: order.channel,
    delivered: Number(order.status_id) === DELIVERED,
    deliveredAt,
    withinWindow: withinReturnWindow(order.delivered_at, now),
    withinRevocation: withinRevocationWindow(deliveredAt, now),
    fullOrderOnly: isTerminalSale(order.method_code),
    expectedRefundMethod: counterMethodOf(order.method_code),
    orderLocationId:
      order.location_id === null ? null : Number(order.location_id),
    lines: lines.map((line) => {
      const quantity = Number(line.quantity);
      const returnedQuantity = Number(line.returned);
      return {
        sku: line.sku,
        nameEs: line.name_es,
        nameEn: line.name_en,
        quantity,
        returnedQuantity,
        remainingQuantity: Math.max(0, quantity - returnedQuantity),
        allowsReturn: Number(line.allows_return) === 1,
        unitPriceMxnCents: Number(line.unit_price_mxn_cents),
      };
    }),
    openRequests,
  };
}

/**
 * The return still in REQUESTED that asks for exactly these units of an order and waits in another
 * store (FC 131 P1): the buyer asked for it from their account and brought the merchandise here.
 * It is read before the transaction, so the request is locked before its order, as everywhere.
 *
 * @param db - Database port.
 * @param asked - The order, the lines and the store that has the merchandise.
 * @returns `order_returns.id`, or null when a new request is to be made.
 */
export async function findReturnToMove(
  db: TxQuery,
  asked: {
    orderNumber: string;
    items: ReturnRequest['items'];
    locationId: number;
  }
): Promise<number | null> {
  const lines = await db.query<{
    return_id: number;
    sku: string;
    quantity: number;
  }>(
    "SELECT ri.return_id, i.sku, ri.quantity FROM orders o JOIN order_returns r ON r.order_id = o.id JOIN order_return_items ri ON ri.return_id = r.id JOIN order_items i ON i.id = ri.order_item_id WHERE o.order_number = ? AND r.status = 'REQUESTED' AND r.location_id <> ? ORDER BY ri.return_id",
    [asked.orderNumber, asked.locationId]
  );
  const wanted = new Map(asked.items.map((item) => [item.sku, item.quantity]));
  const same = [...new Set(lines.map((line) => line.return_id))].find((id) => {
    const own = lines.filter((line) => line.return_id === id);
    return (
      own.length === asked.items.length &&
      own.every((line) => wanted.get(line.sku) === Number(line.quantity))
    );
  });
  return same === undefined ? null : Number(same);
}

/**
 * Moves a return nobody has prepared to the store that has its merchandise (FC 131 P1): that store
 * inspects it, puts it on its shelf and pays its cash.
 *
 * @param tx - Transaction of the request.
 * @param id - `order_returns.id`, from {@link findReturnToMove}.
 * @param locationId - The store that has the merchandise, already chosen for the person.
 * @param actor - Who receives it, for the audit entry.
 * @returns The request in its new store, or why it did not move.
 */
export async function reassignReturn(
  tx: TxQuery,
  id: number,
  locationId: number,
  actor: Actor
): Promise<ReturnView | ReturnRefusal> {
  const [row] = await tx.query<{ status: string; location_id: number }>(
    'SELECT status, location_id FROM order_returns WHERE id = ? FOR UPDATE',
    [id]
  );
  // Someone prepared it since it was found: the store that did keeps it.
  if (row?.status !== 'REQUESTED') return 'RETURN_STATUS_CONFLICT';
  if ((await activeLocations(tx, [locationId])).length === 0) {
    return 'LOCATION_NOT_FOUND';
  }
  await tx.query('UPDATE order_returns SET location_id = ? WHERE id = ?', [
    locationId,
    id,
  ]);
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'RETURN_REASSIGNED_LOCATION',
    entityType: 'order_returns',
    entityId: String(id),
    before: { locationId: Number(row.location_id) },
    after: { locationId },
    ip: actor.ip,
  });
  return viewOf(tx, id);
}

/** The filter of the board: one stage or all, blocked orders or not, and the page. */
interface ReturnFilter {
  /** The stores the reader may see, already chosen (FC 127 O4). */
  locationIds: readonly number[];
  status: ReturnView['status'] | null;
  /** The channel of the order, or null for both (FC 105 F3b). */
  channel: ReturnChannel | null;
  /** Staff holding `orders:retention` who asked for blocked orders too (FC 096). */
  includeBlocked: boolean;
  limit: number;
  cursor: { t: string; i: number } | null;
}

/** What the board searches: the order's search (words, pattern, e-mail hash, key) and the language. */
type ReturnSearch = NonNullable<ReturnType<typeof orderSearchOf>> & {
  lang: 'es-MX' | 'en' | undefined;
};

/** A request of the board's search: its row, whether SQL found it, and its order's buyer, encrypted. */
interface ReturnSearchRow extends ReturnRow {
  sql_hit: number;
  customer_name_enc: Buffer;
  customer_email_enc: Buffer;
}

/** The sort key of a request. */
const returnKeyOf = (row: Pick<ReturnRow, 'id' | 'created_at'>) => ({
  t: new Date(row.created_at).toISOString(),
  i: Number(row.id),
});

/**
 * One page of the board's requests that hold the words (FC 105 F2, T1.4): what SQL reads (the
 * order's number, the stage, the reason and the channel in words, the comment, the SKU of a line, the account's
 * e-mail and name, a whole e-mail by its hash) and, batch by batch under the cap, the buyer's name
 * and e-mail its order keeps encrypted.
 *
 * @param db - Database port.
 * @param filter - The stage, the channel, the blocked orders and the page.
 * @param search - What to look for.
 * @returns The requests found, the cursor that goes on, and whether the cap cut the search.
 */
async function searchReturns(
  db: Db,
  filter: ReturnFilter,
  search: ReturnSearch
) {
  const stages = codesShowing(
    search.text,
    search.lang,
    (words) => words.account.returns.stages
  );
  const reasons = codesShowing(
    search.text,
    search.lang,
    (words) => words.account.returns.reasons
  );
  const channels = codesShowing(
    search.text,
    search.lang,
    (words) => words.account.returns.channels
  );
  const scan = await scanPage<ReturnSearchRow, { t: string; i: number }>(
    {
      read: (after, size) => {
        const at = after === null ? null : new Date(after.t);
        return db.query<ReturnSearchRow>(
          String.raw`SELECT r.id, o.order_number, r.status, r.reason, r.comment, r.refund_mxn_cents, r.restock, r.created_at, r.prepared_at, r.confirmed_at, o.channel, o.items_total_mxn_cents, o.discount_mxn_cents, o.total_mxn_cents, m.code AS method_code, p.code AS processor_code, r.location_id, o.location_id AS order_location_id, o.customer_name_enc, o.customer_email_enc, (CONVERT(o.order_number USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '\\' OR r.status IN (?) OR r.reason IN (?) OR r.comment LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM order_return_items ri JOIN order_items i ON i.id = ri.order_item_id WHERE ri.return_id = r.id AND i.sku LIKE ? ESCAPE '\\') OR u.email LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\' OR o.customer_email_hmac = ? OR o.channel IN (?)) AS sql_hit FROM order_returns r JOIN orders o ON o.id = r.order_id LEFT JOIN payment_methods m ON m.id = o.payment_method_id LEFT JOIN payment_processors p ON p.id = m.processor_id LEFT JOIN users u ON u.id = o.user_id WHERE (r.location_id IN (?) OR o.location_id IN (?)) AND (? IS NULL OR r.status = ?) AND (? IS NULL OR o.channel = ?) AND (? = 1 OR o.blocked_at IS NULL) AND (? IS NULL OR r.created_at < ? OR (r.created_at = ? AND r.id < ?)) ORDER BY r.created_at DESC, r.id DESC LIMIT ?`,
          [
            search.pattern,
            stages,
            reasons,
            search.pattern,
            search.pattern,
            search.pattern,
            search.pattern,
            search.emailHmac,
            channels,
            filter.locationIds,
            filter.locationIds,
            filter.status,
            filter.status,
            filter.channel,
            filter.channel,
            filter.includeBlocked ? 1 : 0,
            at,
            at,
            at,
            after?.i ?? null,
            size,
          ]
        );
      },
      keyOf: returnKeyOf,
      matches: (row) => Number(row.sql_hit) === 1 || buyerHolds(row, search),
    },
    filter.cursor,
    filter.limit
  );
  const { rows, ...rest } = pageOfScan(scan, filter.limit, returnKeyOf);
  return { items: await withLines(db, rows), ...rest };
}

/**
 * The board: every request, newest first, optionally of one stage and one channel (FC 105 F3b),
 * one page at a time; with words, only the requests that hold them (FC 105 F2).
 *
 * @param db - Database port.
 * @param filter - The stage and the channel (null for all), the page size and where the previous
 *   page ended.
 * @param search - What to look for, or null for every request.
 * @returns The requests of the page and the cursor of the next one.
 */
export async function listReturns(
  db: Db,
  filter: ReturnFilter,
  search: ReturnSearch | null = null
) {
  if (search !== null) return searchReturns(db, filter, search);
  const at = filter.cursor === null ? null : new Date(filter.cursor.t);
  const id = filter.cursor?.i ?? null;
  const rows = await db.query<ReturnRow>(
    'SELECT r.id, o.order_number, r.status, r.reason, r.comment, r.refund_mxn_cents, r.restock, r.created_at, r.prepared_at, r.confirmed_at, o.channel, o.items_total_mxn_cents, o.discount_mxn_cents, o.total_mxn_cents, m.code AS method_code, p.code AS processor_code, r.location_id, o.location_id AS order_location_id FROM order_returns r JOIN orders o ON o.id = r.order_id LEFT JOIN payment_methods m ON m.id = o.payment_method_id LEFT JOIN payment_processors p ON p.id = m.processor_id WHERE (r.location_id IN (?) OR o.location_id IN (?)) AND (? IS NULL OR r.status = ?) AND (? IS NULL OR o.channel = ?) AND (? = 1 OR o.blocked_at IS NULL) AND (? IS NULL OR r.created_at < ? OR (r.created_at = ? AND r.id < ?)) ORDER BY r.created_at DESC, r.id DESC LIMIT ?',
    [
      filter.locationIds,
      filter.locationIds,
      filter.status,
      filter.status,
      filter.channel,
      filter.channel,
      filter.includeBlocked ? 1 : 0,
      at,
      at,
      at,
      id,
      filter.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, filter.limit, returnKeyOf);
  return { items: await withLines(db, page), ...rest };
}

/** A request as the buyer's list reads it: only the columns the buyer may see. */
type BuyerReturnRow = Pick<
  ReturnRow,
  | 'id'
  | 'order_number'
  | 'status'
  | 'reason'
  | 'comment'
  | 'refund_mxn_cents'
  | 'created_at'
  | 'confirmed_at'
>;

/**
 * The buyer's own requests, newest first (FC 134 T1.1). Another account's requests and those of a
 * blocked order are simply not there, with no hint that they exist. SQL itself withholds what the
 * buyer must not read: a comment someone else wrote (a counter return, a late payment) and an
 * amount that a second person has not confirmed yet.
 *
 * @param db - Database port.
 * @param filter - The buyer, one stage or null for all, and the page.
 * @returns The requests of the page and the cursor of the next one.
 */
export async function listBuyerReturns(
  db: Db,
  filter: { userId: string } & Pick<ReturnFilter, 'status' | 'limit' | 'cursor'>
) {
  const at = filter.cursor === null ? null : new Date(filter.cursor.t);
  const id = filter.cursor?.i ?? null;
  const rows = await db.query<BuyerReturnRow>(
    "SELECT r.id, o.order_number, r.status, r.reason, CASE WHEN r.requested_by = o.user_id THEN r.comment ELSE NULL END AS comment, CASE WHEN r.status IN ('REFUNDING', 'REFUNDED') THEN r.refund_mxn_cents ELSE NULL END AS refund_mxn_cents, r.created_at, r.confirmed_at FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE o.user_id = ? AND o.blocked_at IS NULL AND (? IS NULL OR r.status = ?) AND (? IS NULL OR r.created_at < ? OR (r.created_at = ? AND r.id < ?)) ORDER BY r.created_at DESC, r.id DESC LIMIT ?",
    [
      filter.userId,
      filter.status,
      filter.status,
      at,
      at,
      at,
      id,
      filter.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, filter.limit, returnKeyOf);
  const lines =
    page.length === 0
      ? []
      : await db.query<Pick<ReturnedLine, 'return_id' | 'sku' | 'quantity'>>(
          'SELECT ri.return_id, i.sku, ri.quantity FROM order_return_items ri JOIN order_items i ON i.id = ri.order_item_id WHERE ri.return_id IN (?) ORDER BY ri.id',
          [page.map((row) => row.id)]
        );
  const items = page.map((row): BuyerReturnView => ({
    id: row.id,
    orderNumber: row.order_number,
    status: row.status,
    reason: row.reason,
    comment: row.comment,
    items: lines
      .filter((line) => line.return_id === row.id)
      .map(({ sku, quantity }) => ({ sku, quantity: Number(quantity) })),
    refundMxnCents:
      row.refund_mxn_cents === null ? null : Number(row.refund_mxn_cents),
    createdAt: iso(row.created_at) as string,
    confirmedAt: iso(row.confirmed_at),
  }));
  return { items, ...rest };
}

/** A refund call that failed (FC 109): the code of T1.1 and what the processor said, sanitized. */
interface RefundFailure {
  /** How T1.1 classifies the failure. */
  code: RefundFailureCode;
  /** The processor's status, type, code and parameter, and the step of the refund that failed. */
  processorError: ProcessorErrorBody;
}

/**
 * A processor error as the board is told about it: classified by T1.1, with only the sanitized
 * tokens the adapter kept (T2.1).
 *
 * @param error - The failure of the processor call.
 * @param step - Which call of the refund failed.
 * @returns The failure.
 */
function refundFailureOf(
  error: PaymentProcessorError,
  step: ProcessorErrorBody['step']
): RefundFailure {
  const detail = error.detail;
  return {
    code: classifyRefundProcessorFailure(
      detail,
      detail?.type === NO_ANSWER_TYPE
    ),
    processorError: {
      httpStatus: detail?.httpStatus ?? null,
      type: detail?.type ?? null,
      code: detail?.code ?? null,
      param: detail?.param ?? null,
      step,
    },
  };
}

/**
 * Answers a failed refund call: the audit entry `RETURN_REFUND_FAILED` with the step, the code and
 * the processor's sanitized tokens (no message, key, card or buyer data; FC 109 T0.1), and the
 * problem body that carries the same tokens to the board.
 *
 * @param db - Database port.
 * @param id - `order_returns.id`.
 * @param failure - What failed.
 * @param actor - Who tried, for the audit entry.
 * @returns The answer of the route.
 */
export async function answerRefundFailure(
  db: TxQuery,
  id: number,
  failure: RefundFailure,
  actor: Actor
): Promise<Answer> {
  const { processorError } = failure;
  await recordAudit(db, {
    userId: actor.userId,
    action: 'RETURN_REFUND_FAILED',
    entityType: 'order_returns',
    entityId: String(id),
    before: null,
    // No key holds «code»: the trail redacts any such key as personal data (audit.ts PII_KEY).
    after: {
      step: processorError.step,
      refusal: failure.code,
      httpStatus: processorError.httpStatus,
      stripeType: processorError.type,
      stripeError: processorError.code,
      stripeParam: processorError.param,
    },
    ip: actor.ip,
  });
  const [status, title] = RETURN_REFUSALS[failure.code];
  return {
    status,
    body: problem(status, title, failure.code, processorError),
  };
}

/** What the orders already committed to refund, MXN cents, apart from the request `id`. */
async function committedCents(
  tx: TxQuery,
  orderId: number,
  id: number
): Promise<number> {
  const [row] = await tx.query<{ n: number | string }>(
    "SELECT COALESCE(SUM(refund_mxn_cents), 0) AS n FROM order_returns WHERE order_id = ? AND id <> ? AND status IN ('REFUNDING', 'REFUNDED')",
    [orderId, id]
  );
  return Number(row.n);
}

/**
 * What the processor refunded that no request of ours accounts for: its total refunded minus the
 * requests already REFUNDED here (T2.2, a refund made in the processor's dashboard counts).
 */
async function outsideRefundedCents(
  tx: TxQuery,
  orderId: number,
  processorRefundedCents: number
): Promise<number> {
  const [row] = await tx.query<{ n: number | string }>(
    "SELECT COALESCE(SUM(refund_mxn_cents), 0) AS n FROM order_returns WHERE order_id = ? AND status = 'REFUNDED'",
    [orderId]
  );
  return Math.max(0, processorRefundedCents - Number(row.n));
}

/**
 * Reads from the processor how much of the payment of a request's order is already refunded,
 * whoever refunded it, so the cap of T2.2 counts it. A processor that cannot say, or an order
 * with no payment to read, counts as nothing; a processor that fails to answer refuses, since the
 * cap could not be checked.
 *
 * @param deps - Database and the configured processors.
 * @param id - `order_returns.id`.
 * @returns MXN cents refunded so far, or why the processor could not say (FC 109 T1.1).
 */
export async function readProcessorRefunded(
  deps: {
    db: Db;
    processors: Partial<Record<ProcessorCode, PaymentProcessorPort>>;
  },
  id: number
): Promise<number | RefundFailure> {
  const [row] = await deps.db.query<{
    processor_code: OrderProcessor;
    payment_resource_id: string | null;
  }>(
    'SELECT p.code AS processor_code, o.payment_resource_id FROM order_returns r JOIN orders o ON o.id = r.order_id JOIN payment_methods m ON m.id = o.payment_method_id JOIN payment_processors p ON p.id = m.processor_id WHERE r.id = ?',
    [id]
  );
  const processor =
    row?.processor_code === 'STRIPE' ? deps.processors.STRIPE : undefined;
  if (
    processor?.fetchRefundedTotal === undefined ||
    row.payment_resource_id === null
  ) {
    return 0;
  }
  try {
    return await processor.fetchRefundedTotal(row.payment_resource_id);
  } catch (error) {
    if (!(error instanceof PaymentProcessorError)) throw error;
    return refundFailureOf(error, 'fetch_refunded_total');
  }
}

/**
 * Whether a prepared request gives a terminal sale back whole (FC 126 T1.1 F): the whole amount,
 * every line with all its units, and no other request of the order that was not rejected.
 */
async function coversWholeSale(
  tx: TxQuery,
  row: { order_id: number; total_mxn_cents: number },
  id: number,
  refundMxnCents: number
): Promise<boolean> {
  if (refundMxnCents !== Number(row.total_mxn_cents)) return false;
  const [gaps] = await tx.query<{
    missing: number | string;
    others: number | string;
  }>(
    "SELECT (SELECT COUNT(*) FROM order_items i LEFT JOIN order_return_items ri ON ri.order_item_id = i.id AND ri.return_id = ? WHERE i.order_id = ? AND (ri.quantity IS NULL OR ri.quantity <> i.quantity)) AS missing, (SELECT COUNT(*) FROM order_returns x WHERE x.order_id = ? AND x.id <> ? AND x.status <> 'REJECTED') AS others",
    [id, row.order_id, row.order_id, id]
  );
  return Number(gaps.missing) + Number(gaps.others) === 0;
}

/**
 * Whether the staff may prepare a request: only in the store that received it, which has the
 * merchandise to inspect (FC 127 T1.3, FC 131).
 *
 * @param db - Database port.
 * @param actor - The session.
 * @param id - `order_returns.id`.
 * @returns Null when they may, or the request does not exist; otherwise the refusal.
 */
export async function refuseReturnStore(
  db: TxQuery,
  actor: StoreActor,
  id: number
): Promise<StoreRefusal | null> {
  const [row] = await db.query<{ location_id: number }>(
    'SELECT location_id FROM order_returns WHERE id = ?',
    [id]
  );
  return refuseStoreOf(db, actor, row);
}

/**
 * Whether a person may confirm a request (FC 131 T1.4): on the terminal, only in the store whose
 * terminal charged the sale; any other way, in the store that received it. And never who prepared
 * it. Once prepared, a request no longer changes store, so this is read before the transaction.
 *
 * @param db - Database port.
 * @param actor - The session.
 * @param id - `order_returns.id`.
 * @param inCash - Whether the exception of a cancelled card is asked for: paid from a drawer, it is
 *   of the store that received the return.
 * @returns Null when they may, or the request does not exist; otherwise the refusal.
 */
export async function refuseReturnConfirmation(
  db: TxQuery,
  actor: StoreActor,
  id: number,
  inCash: boolean
): Promise<StoreRefusal | 'DUAL_CONTROL_VIOLATION_REJECT' | null> {
  const [row] = await db.query<{
    location_id: number;
    order_location_id: number;
    prepared_by: string | null;
    method_code: string | null;
  }>(
    'SELECT r.location_id, o.location_id AS order_location_id, r.prepared_by, (SELECT m.code FROM payment_methods m WHERE m.id = o.payment_method_id) AS method_code FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE r.id = ?',
    [id]
  );
  if (row === undefined) return null;
  const terminal = isTerminalSale(row.method_code) && !inCash;
  const [origin, receiver] = await Promise.all([
    refuseStoreOf(db, actor, { location_id: row.order_location_id }),
    refuseStoreOf(db, actor, row),
  ]);
  const verdict = decideCrossStoreConfirmation({
    terminal,
    reachesOrigin: origin === null,
    reachesReceiver: receiver === null,
    anotherPerson: row.prepared_by !== actor.userId,
  });
  if (verdict === 'CROSS_RETURN_CONFIRM_OK') return null;
  if (verdict !== 'LOCATION_ACCESS_FORBIDDEN') return verdict;
  // The refusal of the store says whether it is off or only out of reach.
  return terminal ? origin : receiver;
}

/** FC 142 T1.2 N: whether a request gives back a product sold as a final sale. */
async function holdsFinalSale(tx: TxQuery, id: number): Promise<boolean> {
  const [row] = await tx.query<{ found: number }>(
    'SELECT EXISTS(SELECT 1 FROM order_return_items ri JOIN order_items i ON i.id = ri.order_item_id WHERE ri.return_id = ? AND i.allows_return = 0) AS found',
    [id]
  );
  return Number(row.found) === 1;
}

/**
 * An operator prepares the refund of a request: the amount and whether the units go back to the
 * shelf. The amount cannot exceed what the order paid minus what is already refunded or being
 * refunded, here or at the processor (T2.2). A final sale is never put back on the shelf by the
 * refund itself (FC 142 T1.2): nobody can see whether a harness took a fall, so a person inspects it
 * and enters it by hand. The refund goes on either way.
 *
 * @param tx - The caller's transaction.
 * @param id - `order_returns.id`.
 * @param input - Amount and restock decision.
 * @param actor - Who prepares.
 * @param now - Clock.
 * @returns The request after the change, or why nothing changed.
 */
export async function prepareReturn(
  tx: TxQuery,
  id: number,
  input: {
    refundMxnCents: number;
    restock: boolean;
    processorRefundedCents: number;
  },
  actor: Actor,
  now: Date
): Promise<ReturnView | ReturnRefusal> {
  const [row] = await tx.query<{
    order_id: number;
    status: string;
    total_mxn_cents: number;
    method_code: string | null;
  }>(
    'SELECT r.order_id, r.status, o.total_mxn_cents, (SELECT m.code FROM payment_methods m WHERE m.id = o.payment_method_id) AS method_code FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE r.id = ? FOR UPDATE',
    [id]
  );
  if (row === undefined) return 'RETURN_NOT_FOUND';
  if (row.status !== 'REQUESTED') return 'RETURN_STATUS_CONFLICT';
  const committed =
    (await committedCents(tx, row.order_id, id)) +
    (await outsideRefundedCents(
      tx,
      row.order_id,
      input.processorRefundedCents
    ));
  if (committed + input.refundMxnCents > Number(row.total_mxn_cents)) {
    return 'INVALID_REFUND_AMOUNT_REJECT';
  }
  if (
    isTerminalSale(row.method_code) &&
    !(await coversWholeSale(tx, row, id, input.refundMxnCents))
  ) {
    return 'TERMINAL_PARTIAL_RETURN_FORBIDDEN';
  }
  if (input.restock && (await holdsFinalSale(tx, id))) {
    return 'FINAL_SALE_RESTOCK_FORBIDDEN';
  }
  await tx.query(
    "UPDATE order_returns SET status = 'PREPARED', refund_mxn_cents = ?, restock = ?, prepared_by = ?, prepared_at = ? WHERE id = ?",
    [input.refundMxnCents, input.restock ? 1 : 0, actor.userId, now, id]
  );
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'RETURN_PREPARED',
    entityType: 'order_returns',
    entityId: String(id),
    before: { status: 'REQUESTED' },
    after: {
      status: 'PREPARED',
      refundCents: input.refundMxnCents,
      restock: input.restock,
    },
    ip: actor.ip,
  });
  return viewOf(tx, id);
}

/** Who took the money: a processor, or LOCAL for the counter (FC 076). */
type OrderProcessor = ProcessorCode | 'LOCAL';

/** What the processor call needs, read when the intent is recorded. */
interface RefundIntent {
  returnId: number;
  orderId: number;
  /** The store that received the merchandise: its till pays the cash back (FC 131). */
  locationId: number;
  orderNumber: string;
  processor: OrderProcessor;
  paymentResourceId: string | null;
  refundMxnCents: number;
}

/** Who asks for cash because the card was cancelled, and with what proof (FC 126 T1.3). */
interface CancelledCardRequest extends CancelledCardProof {
  /** `TERMINAL_CANCELLED_CARD_CASH_ENABLED`. */
  enabled: boolean;
  /**
   * Whether the session holds `returns:override_cancelled_card`. The second factor was already
   * checked: the guard of app.ts asks for it on every route of the panel.
   */
  authorized: boolean;
}

/** What a confirmation reads of its request, its order and how the order was paid. */
interface ConfirmationRow {
  order_id: number;
  location_id: number;
  order_number: string;
  status: string;
  prepared_by: string | null;
  refund_mxn_cents: number | null;
  total_mxn_cents: number;
  payment_resource_id: string | null;
  method_code: string;
  processor_code: OrderProcessor;
}

/** Who confirms, as the first transaction judges it. */
interface Confirmer {
  userId: string;
  canConfirm: boolean;
  hasManualReference: boolean;
  refundMethod: RefundMethod | null;
  exception: CancelledCardRequest | null;
}

/** Why the exception of a cancelled card is refused (FC 126 T1.3), or null when it may go on. */
function refusedException(
  row: ConfirmationRow,
  id: number,
  confirmer: Confirmer
): ReturnRefusal | null {
  const { exception } = confirmer;
  if (exception === null) return null;
  const verdict = decideCancelledCard({
    enabled: exception.enabled,
    authorized: exception.authorized,
    samePerson: row.prepared_by === confirmer.userId,
    proven: isProofComplete(exception, row.order_number, id),
  });
  return verdict === 'CANCELLED_CARD_CASH_ALLOWED' ? null : verdict;
}

/**
 * Why the way of paying back is refused (FC 126 T1.1), or null when it is the one the order was
 * paid with. An allowed exception swaps the terminal for cash, and only on a terminal sale.
 */
function refusedMethod(
  row: ConfirmationRow,
  confirmer: Confirmer
): ReturnRefusal | null {
  const { refundMethod, exception } = confirmer;
  if (row.processor_code === 'LOCAL' && refundMethod === null) {
    return 'REFUND_METHOD_REQUIRED';
  }
  const terminal = isTerminalSale(row.method_code);
  const verdict = decideCounterRefund({
    methodMatches:
      exception === null
        ? refundMethod === counterMethodOf(row.method_code)
        : terminal && refundMethod === 'CASH',
    fullSale:
      !terminal || Number(row.refund_mxn_cents) === Number(row.total_mxn_cents),
  });
  if (verdict !== 'COUNTER_REFUND_METHOD_ALLOWED') return verdict;
  const byHand =
    row.processor_code === 'MERCADO_PAGO' || refundMethod === 'TERMINAL';
  return byHand && !confirmer.hasManualReference
    ? 'MANUAL_REFERENCE_REQUIRED'
    : null;
}

/**
 * First transaction of a confirmation: the gate of T1.2 and, when it passes, the intent (the
 * request is REFUNDING with its confirmer). A request already REFUNDED answers as it is.
 */
async function beginRefund(
  tx: TxQuery,
  id: number,
  confirmer: Confirmer,
  now: Date,
  ip: string | null,
  processorRefundedCents: number
): Promise<
  | { kind: 'refusal'; code: ReturnRefusal }
  | { kind: 'done' }
  | { kind: 'go'; intent: RefundIntent }
> {
  const [row] = await tx.query<ConfirmationRow>(
    'SELECT r.order_id, r.location_id, o.order_number, r.status, r.prepared_by, r.refund_mxn_cents, o.total_mxn_cents, o.payment_resource_id, m.code AS method_code, p.code AS processor_code FROM order_returns r JOIN orders o ON o.id = r.order_id JOIN payment_methods m ON m.id = o.payment_method_id JOIN payment_processors p ON p.id = m.processor_id WHERE r.id = ? FOR UPDATE',
    [id]
  );
  if (row === undefined) return { kind: 'refusal', code: 'RETURN_NOT_FOUND' };
  if (row.status === 'REFUNDED') return { kind: 'done' };
  const exceptional = refusedException(row, id, confirmer);
  if (exceptional !== null) return { kind: 'refusal', code: exceptional };
  const refundCents = Number(row.refund_mxn_cents ?? 0);
  // What the processor refunded outside the store counts only the first time: a retry of a
  // request that stayed REFUNDING finds its own refund there already.
  const outside =
    row.status === 'PREPARED'
      ? await outsideRefundedCents(tx, row.order_id, processorRefundedCents)
      : 0;
  const committed = (await committedCents(tx, row.order_id, id)) + outside;
  const verdict = decideConfirmation({
    prepared: row.status === 'PREPARED' || row.status === 'REFUNDING',
    authorized: confirmer.canConfirm,
    samePerson: row.prepared_by === confirmer.userId,
    amountOk:
      refundCents > 0 && committed + refundCents <= Number(row.total_mxn_cents),
  });
  if (verdict !== 'REFUND_CONFIRMED_EXECUTE') {
    return { kind: 'refusal', code: verdict };
  }
  const way = refusedMethod(row, confirmer);
  if (way !== null) return { kind: 'refusal', code: way };
  await tx.query(
    "UPDATE order_returns SET status = 'REFUNDING', confirmed_by = ?, confirmed_at = ? WHERE id = ?",
    [confirmer.userId, now, id]
  );
  await recordAudit(tx, {
    userId: confirmer.userId,
    action: 'RETURN_REFUND_INTENT',
    entityType: 'order_returns',
    entityId: String(id),
    before: { status: row.status },
    after: { status: 'REFUNDING', refundCents },
    ip,
  });
  return {
    kind: 'go',
    intent: {
      returnId: id,
      orderId: row.order_id,
      locationId: row.location_id,
      orderNumber: row.order_number,
      processor: row.processor_code,
      paymentResourceId: row.payment_resource_id,
      refundMxnCents: refundCents,
    },
  };
}

/** The open shift of the till of a store, as its drawer is counted. */
interface OpenDrawer {
  id: number;
  opening_cash_mxn_cents: number | string;
}

/** Takes the cash of a counter return from the open drawer of its store, or says why it cannot. */
async function payFromDrawer(
  tx: TxQuery,
  open: OpenDrawer,
  intent: RefundIntent,
  userId: string
): Promise<'INSUFFICIENT_DRAWER_CASH_REJECT' | null> {
  if (intent.refundMxnCents > (await drawerCash(tx, open))) {
    return 'INSUFFICIENT_DRAWER_CASH_REJECT';
  }
  await writeMovement(
    tx,
    {
      shiftId: Number(open.id),
      type: 'OUT',
      amountMxnCents: intent.refundMxnCents,
      reason: `Devolución mostrador #${intent.returnId}`,
      returnId: intent.returnId,
    },
    userId
  );
  return null;
}

/**
 * Keeps the proof of cash given for a cancelled card (FC 126 T2.5) in the transaction that closes
 * the return: its columns, whose CHECK refuses a half-kept proof, and its own audit entry. The
 * reason stays in its column only, so the trail holds no free text.
 */
async function keepException(
  tx: TxQuery,
  intent: RefundIntent,
  proof: CancelledCardProof,
  confirmer: Actor
): Promise<void> {
  await tx.query(
    'UPDATE order_returns SET cancelled_card_exception = 1, terminal_rejection_ref = ?, exception_reason = ?, signed_receipt_folio = ? WHERE id = ?',
    [
      proof.terminalRejectionRef,
      proof.exceptionReason,
      proof.signedReceiptFolio,
      intent.returnId,
    ]
  );
  await recordAudit(tx, {
    userId: confirmer.userId,
    action: 'RETURN_CANCELLED_CARD_EXCEPTION',
    entityType: 'order_returns',
    entityId: String(intent.returnId),
    before: null,
    after: {
      order: intent.orderNumber,
      refundCents: intent.refundMxnCents,
      terminalRejection: proof.terminalRejectionRef,
      signedReceiptFolio: proof.signedReceiptFolio,
    },
    ip: confirmer.ip,
  });
}

/**
 * Second transaction of a confirmation: the request is REFUNDED, the units go back to the shelf if
 * the operator said so (T2.3), the order becomes REFUNDED when the refunds add up to its total
 * (T2.2) and the buyer is told. A request that is not REFUNDING any more was closed already.
 */
async function finishRefund(
  tx: TxQuery,
  intent: RefundIntent,
  reference: {
    refundId: string | null;
    manualReference: string | null;
    refundMethod: RefundMethod | null;
    exception: CancelledCardProof | null;
  },
  confirmer: Actor,
  processorRefundedCents: number
): Promise<ReturnView | ReturnRefusal> {
  const [row] = await tx.query<{ status: string; restock: number }>(
    'SELECT status, restock FROM order_returns WHERE id = ? FOR UPDATE',
    [intent.returnId]
  );
  if (row.status !== 'REFUNDING') return viewOf(tx, intent.returnId);
  // The order before the till and the stock, as every other writer locks them (FC 127 T2.6).
  const [order] = await tx.query<{
    status_id: number;
    total_mxn_cents: number;
  }>('SELECT status_id, total_mxn_cents FROM orders WHERE id = ? FOR UPDATE', [
    intent.orderId,
  ]);
  const counter = intent.processor === 'LOCAL';
  // The cash leaves the drawer in the same transaction that closes the return (FC 076 T2.6).
  const inCash = counter && reference.refundMethod === 'CASH';
  const [drawer] = inCash
    ? await tx.query<OpenDrawer>(
        "SELECT id, opening_cash_mxn_cents FROM pos_shifts WHERE location_id = ? AND status = 'OPEN' FOR UPDATE",
        [intent.locationId]
      )
    : [];
  if (inCash && drawer === undefined) return 'POS_SHIFT_CLOSED_REJECT';
  const restocks = Number(row.restock) === 1;
  // Every lock before the first plain read (the cash counted below): MariaDB 11.8 refuses to lock
  // a row that changed after the transaction read anything.
  if (restocks) await lockReturnRestockStock(tx, intent.returnId);
  if (drawer !== undefined) {
    const refused = await payFromDrawer(tx, drawer, intent, confirmer.userId);
    if (refused !== null) return refused;
  }
  await tx.query(
    "UPDATE order_returns SET status = 'REFUNDED', processor_refund_id = ?, manual_reference = ?, refund_method = ? WHERE id = ?",
    [
      reference.refundId,
      reference.manualReference,
      counter ? reference.refundMethod : null,
      intent.returnId,
    ]
  );
  if (reference.exception !== null) {
    await keepException(tx, intent, reference.exception, confirmer);
  }
  if (restocks) {
    await tx.query(
      'UPDATE location_stock ls JOIN order_items i ON i.product_id = ls.product_id JOIN order_return_items ri ON ri.order_item_id = i.id JOIN order_returns r ON r.id = ri.return_id AND r.location_id = ls.location_id SET ls.stock = ls.stock + ri.quantity WHERE r.id = ?',
      [intent.returnId]
    );
    await recordReturnRestock(tx, {
      returnId: intent.returnId,
      orderId: intent.orderId,
      actorId: confirmer.userId,
    });
    await notifyStockAlertsAfterRestock(tx, { returnId: intent.returnId });
  }
  // The order is settled when everything it paid has gone back: the requests of the store add up
  // to it, or the processor says so, which also counts a refund made outside the store (T2.2).
  const refunded = Math.max(
    (await committedCents(tx, intent.orderId, intent.returnId)) +
      intent.refundMxnCents,
    processorRefundedCents
  );
  const total = refunded >= Number(order.total_mxn_cents);
  const settles = total && SETTLED_BY_REFUND.has(Number(order.status_id));
  if (settles) {
    await tx.query('UPDATE orders SET status_id = ? WHERE id = ?', [
      REFUNDED_ORDER,
      intent.orderId,
    ]);
  }
  // A counter sale has no account to write to.
  if (!counter) {
    await enqueueMail(tx, {
      type: 'RETURN_REFUNDED',
      orderId: intent.orderId,
      refundMxnCents: intent.refundMxnCents,
    });
  }
  await recordAudit(tx, {
    userId: confirmer.userId,
    action: 'RETURN_REFUNDED',
    entityType: 'order_returns',
    entityId: String(intent.returnId),
    before: { status: 'REFUNDING' },
    after: {
      status: 'REFUNDED',
      refundCents: intent.refundMxnCents,
      restocked: restocks,
      orderRefunded: settles,
    },
    ip: confirmer.ip,
  });
  return viewOf(tx, intent.returnId);
}

/** The answer of a route: status and JSON body. */
interface Answer {
  status: number;
  body: unknown;
}

const refusalAnswer = (code: ReturnRefusal): Answer => {
  const [status, title] = RETURN_REFUSALS[code];
  return { status, body: problem(status, title, code) };
};

/**
 * A confirmer executes the refund: gate and intent, the processor, close (T1.2, T2.4).
 *
 * @param deps - Database, the configured processors and the clock.
 * @param id - `order_returns.id`.
 * @param confirmer - Who confirms, whether the session holds `returns:confirm`, the reference of a
 *   refund made by hand, how a counter sale is paid back, and the exception of a cancelled card.
 * @param ip - Client address, for the audit entries.
 * @returns The answer of the route.
 */
export async function confirmReturn(
  deps: {
    db: Db & Transactional;
    processors: Partial<Record<ProcessorCode, PaymentProcessorPort>>;
    now: () => Date;
  },
  id: number,
  confirmer: {
    userId: string;
    canConfirm: boolean;
    manualReference: string | null;
    /** How a counter sale is paid back (FC 076 F3). */
    refundMethod?: RefundMethod | null;
    /** Cash because the card of a terminal sale was cancelled (FC 126 T1.3). */
    exception?: CancelledCardRequest | null;
  },
  ip: string | null
): Promise<Answer> {
  const exception = confirmer.exception ?? null;
  const refundMethod = confirmer.refundMethod ?? null;
  const tried = { userId: confirmer.userId, ip };
  const processorRefunded = await readProcessorRefunded(deps, id);
  if (typeof processorRefunded !== 'number') {
    return answerRefundFailure(deps.db, id, processorRefunded, tried);
  }
  const begun = await deps.db.transaction((tx) =>
    beginRefund(
      tx,
      id,
      {
        userId: confirmer.userId,
        canConfirm: confirmer.canConfirm,
        hasManualReference: confirmer.manualReference !== null,
        refundMethod,
        exception,
      },
      deps.now(),
      ip,
      processorRefunded
    )
  );
  if (begun.kind === 'refusal') return refusalAnswer(begun.code);
  if (begun.kind === 'done') {
    return { status: 200, body: await viewOf(deps.db, id) };
  }
  const { intent } = begun;
  let refundId: string | null = null;
  if (intent.processor === 'STRIPE') {
    const processor = deps.processors.STRIPE;
    if (
      processor?.createRefund === undefined ||
      intent.paymentResourceId === null
    ) {
      return refusalAnswer('REFUND_PROCESSOR_UNAVAILABLE');
    }
    try {
      refundId = (
        await processor.createRefund({
          paymentResourceId: intent.paymentResourceId,
          amountMxnCents: intent.refundMxnCents,
          idempotencyKey: `yekora-return-${intent.returnId}`,
        })
      ).refundId;
    } catch (error) {
      if (!(error instanceof PaymentProcessorError)) throw error;
      return answerRefundFailure(
        deps.db,
        id,
        refundFailureOf(error, 'create_refund'),
        tried
      );
    }
  }
  // The money has moved: ask the processor again, since what it holds now includes this refund
  // and any made outside the store. If it cannot answer, the closing goes on with our requests.
  const settled = await readProcessorRefunded(deps, id);
  const view = await deps.db.transaction((tx) =>
    finishRefund(
      tx,
      intent,
      {
        refundId,
        manualReference: confirmer.manualReference,
        refundMethod,
        exception,
      },
      tried,
      typeof settled === 'number' ? settled : 0
    )
  );
  return typeof view === 'string'
    ? refusalAnswer(view)
    : { status: 200, body: view };
}

/**
 * Whether the refunds a processor reports for a charge are the ones this store made through a
 * request (FC 069 link, T2.2): every refund id is recorded in a request, or the ones not recorded
 * yet are covered by requests still REFUNDING (the webhook can arrive before the close).
 *
 * @param db - Database port.
 * @param orderId - `orders.id`.
 * @param refundIds - The ids of the refunds of the charge, as the processor lists them.
 * @returns True when the webhook announces our own refund and the request governs the effects.
 */
export async function isReturnRefund(
  db: TxQuery,
  orderId: number,
  refundIds: readonly string[]
): Promise<boolean> {
  if (refundIds.length === 0) return false;
  const [[known], [inFlight]] = await Promise.all([
    db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM order_returns WHERE order_id = ? AND processor_refund_id IN (?)',
      [orderId, [...refundIds]]
    ),
    db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM order_returns WHERE order_id = ? AND status = 'REFUNDING'",
      [orderId]
    ),
  ]);
  return refundIds.length - Number(known.n) <= Number(inFlight.n);
}
