/**
 * Order reads of the account area and the panel (FC 028 F1, T2.6): lists and one order with its
 * lines and payment events. Read-only: nothing here writes, and the routes that use it refuse
 * every write with 405 (routes/orders.ts). Static parameterized SQL only (ADR 0003).
 *
 * The data domain is decided by the caller's scope (T1.2 D, T2.6b): a buyer's list is always
 * filtered by the session's `user_id`; the panel's list is global and may filter by status.
 * The detail returns its owner so the route can refuse another buyer's order.
 *
 * @module
 */
import { splitStatus } from '../../../../lib/checkout/checkoutTypes';
import type {
  OrderDetail,
  OrderSummary,
} from '../../../../lib/account/orderTypes';
import { scanPage } from '../lib/encryptedScan';
import { pageOf, pageOfScan } from '../lib/keyset';
import { fold, judgeSearch } from '../lib/likePattern';
import { codesShowing, methodLabels } from '../lib/searchLabels';
import { decryptPii, emailHmac } from './checkoutCrypto';
import type { Db } from './db';

/** Columns of an order row, as the summary reads them. */
interface OrderRow {
  id: number;
  order_number: string;
  status: string;
  method: string;
  items_total_mxn_cents: number | string;
  shipping_total_mxn_cents: number | string;
  total_mxn_cents: number | string;
  created_at: Date;
  expires_at: Date;
  paid_at: Date | null;
  is_test: number;
  /** The store of the order; only the panel reads it (FC 127 O4). */
  location_id?: number;
}

/**
 * Who is listing: one buyer (their own orders), or the panel (every order, maybe one status). The
 * panel does not see the blocked orders of deleted accounts unless it asks for them (FC 095 T1.2).
 */
type OrderScope = { userId: string } | PanelScope;

/** What the panel lists: the stores its reader may see, one status or all, blocked orders or not. */
interface PanelScope {
  locationIds: readonly number[];
  status: string | null;
  includeBlocked: boolean;
}

/** The page of a list: its size and where the previous page ended. */
interface Paging {
  limit: number;
  cursor: { t: string; i: number } | null;
}

const iso = (date: Date) => new Date(date).toISOString();

function summary(row: OrderRow): OrderSummary {
  return {
    orderNumber: row.order_number,
    ...splitStatus(row.status),
    method: row.method as OrderSummary['method'],
    itemsTotalMxnCents: Number(row.items_total_mxn_cents),
    shippingTotalMxnCents: Number(row.shipping_total_mxn_cents),
    totalMxnCents: Number(row.total_mxn_cents),
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
    paidAt: row.paid_at === null ? null : iso(row.paid_at),
    isTest: Number(row.is_test) === 1,
    ...(row.location_id === undefined
      ? {}
      : { locationId: Number(row.location_id) }),
  };
}

/**
 * What a list of orders searches (FC 105 F2, T2.3): the words, their `LIKE` pattern, the codes of
 * the statuses and methods whose words hold them, and what finds the buyer of an order in the
 * panel (the hash of a whole e-mail, and the key that reads the name and e-mail kept encrypted).
 */
interface OrderSearch {
  /** The words, trimmed. */
  text: string;
  /** The words as a `LIKE` pattern. */
  pattern: string;
  /** The statuses that read as the words, or `['']`. */
  statuses: readonly string[];
  /** The payment methods that read as the words, or `['']`. */
  methods: readonly string[];
  /** The lookup hash of the words when they are a whole e-mail, else null. */
  emailHmac: Buffer | null;
  /** The key of the buyer's data, or null where the store takes no orders. */
  piiKey: Buffer | null;
}

/** A whole e-mail, which the panel may find by its lookup hash without decrypting a row. */
const WHOLE_EMAIL = /^[^\s@]+@[^\s@]+$/;

/**
 * Reads the search of a list of orders (FC 105 T1.1): nothing to filter by without words; with
 * them, their pattern, the statuses and methods whose words hold them in the language of the
 * screen (or both), and, for the panel, what finds the buyer.
 *
 * @param q - `q` of the query, already bounded by its schema.
 * @param lang - `lang` of the query.
 * @param secrets - The key and pepper of the buyer's data (the panel), or null (a buyer's own list).
 * @returns The search, or null to list every order.
 */
export function orderSearchOf(
  q: string | undefined,
  lang: 'es-MX' | 'en' | undefined,
  secrets: { piiKey: Buffer; emailPepper: string } | null
): OrderSearch | null {
  const verdict = judgeSearch(q);
  if (verdict.code !== 'QUERY_FILTERED_KEYSET') return null;
  const { text, pattern } = verdict;
  return {
    text,
    pattern,
    statuses: codesShowing(text, lang, (words) => words.account.statuses),
    methods: codesShowing(text, lang, methodLabels),
    emailHmac:
      secrets !== null && WHOLE_EMAIL.test(text)
        ? emailHmac(secrets.emailPepper, text)
        : null,
    piiKey: secrets?.piiKey ?? null,
  };
}

/** An order row of the panel's search: its summary, whether SQL found it, and what it keeps encrypted. */
interface SearchRow extends OrderRow {
  sql_hit: number;
  customer_name_enc: Buffer;
  customer_email_enc: Buffer;
}

/** The sort key of an order row. */
const keyOf = (row: OrderRow) => ({
  t: iso(row.created_at),
  i: Number(row.id),
});

/**
 * Whether the buyer an order names holds the words: its name or e-mail, decrypted in memory and
 * never kept (T1.4). A value that does not decrypt holds nothing. The returns board reads the
 * buyer of a request's order the same way (FC 105 F2).
 *
 * @param row - The order's number and its encrypted name and e-mail.
 * @param search - The words and the key.
 * @returns True when the name or e-mail holds the words.
 */
export function buyerHolds(
  row: Pick<
    SearchRow,
    'order_number' | 'customer_name_enc' | 'customer_email_enc'
  >,
  search: Pick<OrderSearch, 'text' | 'piiKey'>
): boolean {
  const key = search.piiKey;
  if (key === null) return false;
  const wanted = fold(search.text);
  try {
    return [
      decryptPii(key, row.order_number, 'customer_name', row.customer_name_enc),
      decryptPii(
        key,
        row.order_number,
        'customer_email',
        row.customer_email_enc
      ),
    ].some((value) => fold(value).includes(wanted));
  } catch {
    return false;
  }
}

/**
 * One page of the panel's orders that hold the words (T1.4): what SQL reads (number, tracking,
 * status, method, date, the SKU of a line, the account's e-mail and name, a whole e-mail by its
 * hash) and, batch by batch under the cap, the buyer's name and e-mail it keeps encrypted.
 *
 * @param db - Database port.
 * @param scope - The stores, the status asked and whether blocked orders show.
 * @param paging - The page size and where the previous page ended.
 * @param search - What to look for.
 * @returns The orders found, the cursor that goes on, and whether the cap cut the search.
 */
async function searchPanelOrders(
  db: Db,
  scope: PanelScope,
  paging: Paging,
  search: OrderSearch
) {
  const scan = await scanPage<SearchRow, { t: string; i: number }>(
    {
      read: (after, size) => {
        const at = after === null ? null : new Date(after.t);
        return db.query<SearchRow>(
          String.raw`SELECT o.id, o.order_number, s.code AS status, m.code AS method, o.items_total_mxn_cents, o.shipping_total_mxn_cents, o.total_mxn_cents, o.created_at, o.expires_at, o.paid_at, o.is_test, o.location_id, o.customer_name_enc, o.customer_email_enc, (CONVERT(o.order_number USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '\\' OR s.code IN (?) OR m.code IN (?) OR CONCAT_WS(' ', DATE_FORMAT(CONVERT_TZ(o.created_at, '+00:00', '-06:00'), '%d/%m/%Y'), DATE_FORMAT(CONVERT_TZ(o.created_at, '+00:00', '-06:00'), '%e %b %Y', 'es_MX'), DATE_FORMAT(CONVERT_TZ(o.created_at, '+00:00', '-06:00'), '%b %e, %Y', 'en_US')) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.sku LIKE ? ESCAPE '\\') OR o.tracking_number LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\' OR o.customer_email_hmac = ?) AS sql_hit FROM orders o JOIN order_statuses s ON s.id = o.status_id JOIN payment_methods m ON m.id = o.payment_method_id LEFT JOIN users u ON u.id = o.user_id WHERE o.location_id IN (?) AND (? IS NULL OR s.code = ?) AND (? = 1 OR o.blocked_at IS NULL) AND (? IS NULL OR o.created_at < ? OR (o.created_at = ? AND o.id < ?)) ORDER BY o.created_at DESC, o.id DESC LIMIT ?`,
          [
            search.pattern,
            search.statuses,
            search.methods,
            search.pattern,
            search.pattern,
            search.pattern,
            search.pattern,
            search.pattern,
            search.emailHmac,
            scope.locationIds,
            scope.status,
            scope.status,
            scope.includeBlocked ? 1 : 0,
            at,
            at,
            at,
            after?.i ?? null,
            size,
          ]
        );
      },
      keyOf,
      matches: (row) => Number(row.sql_hit) === 1 || buyerHolds(row, search),
    },
    paging.cursor,
    paging.limit
  );
  const { rows, ...rest } = pageOfScan(scan, paging.limit, keyOf);
  return { items: rows.map(summary), ...rest };
}

/**
 * One page of orders, newest first, continued by cursor; with words, only the orders that hold
 * them (FC 105 F2).
 *
 * @param db - Database port.
 * @param scope - A buyer (filtered by `user_id`) or the panel (optionally one status).
 * @param paging - The page size and where the previous page ended.
 * @param search - What to look for, or null for every order.
 * @returns The orders of the page and the cursor of the next one.
 */
export async function listOrders(
  db: Db,
  scope: OrderScope,
  paging: Paging,
  search: OrderSearch | null = null
) {
  if (search !== null && !('userId' in scope)) {
    return searchPanelOrders(db, scope, paging, search);
  }
  const at = paging.cursor === null ? null : new Date(paging.cursor.t);
  const id = paging.cursor?.i ?? null;
  const pattern = search?.pattern ?? null;
  const rows =
    'userId' in scope
      ? await db.query<OrderRow>(
          String.raw`SELECT o.id, o.order_number, s.code AS status, m.code AS method, o.items_total_mxn_cents, o.shipping_total_mxn_cents, o.total_mxn_cents, o.created_at, o.expires_at, o.paid_at, o.is_test FROM orders o JOIN order_statuses s ON s.id = o.status_id JOIN payment_methods m ON m.id = o.payment_method_id WHERE o.user_id = ? AND (? IS NULL OR CONVERT(o.order_number USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '\\' OR s.code IN (?) OR m.code IN (?) OR CONCAT_WS(' ', DATE_FORMAT(CONVERT_TZ(o.created_at, '+00:00', '-06:00'), '%d/%m/%Y'), DATE_FORMAT(CONVERT_TZ(o.created_at, '+00:00', '-06:00'), '%e %b %Y', 'es_MX'), DATE_FORMAT(CONVERT_TZ(o.created_at, '+00:00', '-06:00'), '%b %e, %Y', 'en_US')) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.sku LIKE ? ESCAPE '\\')) AND (? IS NULL OR o.created_at < ? OR (o.created_at = ? AND o.id < ?)) ORDER BY o.created_at DESC, o.id DESC LIMIT ?`,
          [
            scope.userId,
            pattern,
            pattern,
            search?.statuses ?? [''],
            search?.methods ?? [''],
            pattern,
            pattern,
            at,
            at,
            at,
            id,
            paging.limit + 1,
          ]
        )
      : await db.query<OrderRow>(
          'SELECT o.id, o.order_number, s.code AS status, m.code AS method, o.items_total_mxn_cents, o.shipping_total_mxn_cents, o.total_mxn_cents, o.created_at, o.expires_at, o.paid_at, o.is_test, o.location_id FROM orders o JOIN order_statuses s ON s.id = o.status_id JOIN payment_methods m ON m.id = o.payment_method_id WHERE o.location_id IN (?) AND (? IS NULL OR s.code = ?) AND (? = 1 OR o.blocked_at IS NULL) AND (? IS NULL OR o.created_at < ? OR (o.created_at = ? AND o.id < ?)) ORDER BY o.created_at DESC, o.id DESC LIMIT ?',
          [
            scope.locationIds,
            scope.status,
            scope.status,
            scope.includeBlocked ? 1 : 0,
            at,
            at,
            at,
            id,
            paging.limit + 1,
          ]
        );
  const { rows: page, ...rest } = pageOf(rows, paging.limit, keyOf);
  return { items: page.map(summary), ...rest };
}

/**
 * One order with its lines and payment events, and the account that owns it.
 *
 * @param db - Database port.
 * @param orderNumber - Public order number.
 * @returns The order, its owner (null for a guest purchase) and whether it is blocked (its buyer's
 * account was deleted, FC 095), or null when it does not exist.
 */
export async function findOrder(
  db: Db,
  orderNumber: string
): Promise<{
  ownerId: string | null;
  blocked: boolean;
  order: OrderDetail;
} | null> {
  const [row] = await db.query<
    OrderRow & {
      id: number;
      user_id: string | null;
      discount_mxn_cents: number | string;
      coupon_code: string | null;
      channel: 'online' | 'pos';
      blocked_at: Date | null;
      carrier: string | null;
      tracking_number: string | null;
      tracking_url: string | null;
      shipped_at: Date | null;
      delivered_at: Date | null;
    }
  >(
    'SELECT o.id, o.user_id, o.order_number, s.code AS status, m.code AS method, o.items_total_mxn_cents, o.discount_mxn_cents, o.coupon_code, o.shipping_total_mxn_cents, o.total_mxn_cents, o.created_at, o.expires_at, o.paid_at, o.is_test, o.carrier, o.tracking_number, o.tracking_url, o.shipped_at, o.delivered_at, o.channel, o.blocked_at FROM orders o JOIN order_statuses s ON s.id = o.status_id JOIN payment_methods m ON m.id = o.payment_method_id WHERE o.order_number = ?',
    [orderNumber]
  );
  if (row === undefined) return null;
  const [lines, events] = await Promise.all([
    db.query<{
      sku: string;
      name_es: string;
      name_en: string;
      quantity: number;
      unit_price_mxn_cents: number | string;
      line_total_mxn_cents: number | string;
      allows_return: number;
      returned: number | string;
    }>(
      'SELECT i.sku, p.name_es, p.name_en, i.quantity, i.unit_price_mxn_cents, i.line_total_mxn_cents, i.allows_return, COALESCE(SUM(ri.quantity), 0) AS returned FROM order_items i JOIN products p ON p.id = i.product_id LEFT JOIN order_return_items ri ON ri.order_item_id = i.id WHERE i.order_id = ? GROUP BY i.id, i.sku, p.name_es, p.name_en, i.quantity, i.unit_price_mxn_cents, i.line_total_mxn_cents, i.allows_return ORDER BY i.id',
      [row.id]
    ),
    db.query<{
      processor: string;
      event_type: string;
      processor_status: string | null;
      amount_mxn_cents: number | string | null;
      resulting_status: string | null;
      is_alert: number;
      received_at: Date;
    }>(
      'SELECT p.code AS processor, e.event_type, e.processor_status, e.amount_mxn_cents, r.code AS resulting_status, e.is_alert, e.received_at FROM payment_events e JOIN payment_processors p ON p.id = e.processor_id LEFT JOIN order_statuses r ON r.id = e.resulting_status_id WHERE e.order_id = ? ORDER BY e.received_at, e.id',
      [row.id]
    ),
  ]);
  type Event = OrderDetail['paymentEvents'][number];
  return {
    ownerId: row.user_id,
    blocked: row.blocked_at !== null,
    order: {
      ...summary(row),
      discountMxnCents: Number(row.discount_mxn_cents),
      couponCode: row.coupon_code,
      carrier: row.carrier,
      trackingNumber: row.tracking_number,
      trackingUrl: row.tracking_url,
      shippedAt: row.shipped_at === null ? null : iso(row.shipped_at),
      deliveredAt: row.delivered_at === null ? null : iso(row.delivered_at),
      channel: row.channel,
      lines: lines.map((line) => ({
        sku: line.sku,
        nameEs: line.name_es,
        nameEn: line.name_en,
        quantity: Number(line.quantity),
        unitPriceMxnCents: Number(line.unit_price_mxn_cents),
        lineTotalMxnCents: Number(line.line_total_mxn_cents),
        allowsReturn: Number(line.allows_return) === 1,
        returnedQuantity: Number(line.returned),
      })),
      paymentEvents: events.map((event) => ({
        processor: event.processor as Event['processor'],
        eventType: event.event_type,
        processorStatus: event.processor_status,
        amountMxnCents:
          event.amount_mxn_cents === null
            ? null
            : Number(event.amount_mxn_cents),
        resultingStatus: event.resulting_status as Event['resultingStatus'],
        isAlert: Number(event.is_alert) === 1,
        receivedAt: iso(event.received_at),
      })),
    },
  };
}
