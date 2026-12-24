/**
 * The wishlist and the back-in-stock alerts of an account (FC 093, K-39 part A) on the database.
 *
 * Both are the account's own: a row is `(user_id, product_id)` and goes with the account when it
 * is cancelled. An alert waits (`notified_at IS NULL`) until the product goes from 0 to above 0;
 * then one mail is queued and `notified_at` is set in the same transaction, so each alert is
 * answered at most once (T1.1). The price and the stock a person sees come from the live catalog,
 * never from here.
 *
 * @module
 */
import {
  evaluateEngagementWrite,
  evaluateStockAlertDispatch,
  type EngagementWriteInput,
} from '../lib/engagementGates';
import type { Db, TxQuery } from './db';
import { enqueueMail } from './outbox';

/** One saved product, as the account reads it. */
interface EngagementItem {
  /** The slug of the product, which never changes (the live catalog resolves the rest). */
  slug: string;
  /** When it was saved, ISO 8601. */
  addedAt: string;
}

/** Why a write changed nothing: the gate's refusals, and a product that is not there. */
export type EngagementRefusal =
  | 'PRODUCT_NOT_FOUND'
  | 'ENGAGEMENT_PRODUCT_INELIGIBLE'
  | 'ENGAGEMENT_CAP_REACHED';

/** A change of what the online store can sell of a product, in the web warehouse. */
interface StockTransition {
  /** `products.id`. */
  productId: number;
  /** Units available before. */
  previousStock: number;
  /** Units available after. */
  nextStock: number;
}

interface ListedRow {
  slug: string;
  created_at: Date;
}

const itemOf = (row: ListedRow): EngagementItem => ({
  slug: row.slug,
  addedAt: row.created_at.toISOString(),
});

/**
 * The products the account saved, newest first; one that was retired from the store is left out.
 *
 * @param db - Database port.
 * @param userId - The account.
 * @returns Its wishlist.
 */
export async function listWishlist(
  db: Db,
  userId: string
): Promise<EngagementItem[]> {
  const rows = await db.query<ListedRow>(
    'SELECT p.slug, w.created_at FROM wishlist_items w JOIN products p ON p.id = w.product_id WHERE w.user_id = ? AND p.is_active = 1 ORDER BY w.created_at DESC, w.product_id DESC',
    [userId]
  );
  return rows.map(itemOf);
}

/**
 * The alerts of the account that still wait for their product.
 *
 * @param db - Database port.
 * @param userId - The account.
 * @returns Its pending alerts, newest first.
 */
export async function listStockAlerts(
  db: Db,
  userId: string
): Promise<EngagementItem[]> {
  const rows = await db.query<ListedRow>(
    'SELECT p.slug, a.created_at FROM stock_alerts a JOIN products p ON p.id = a.product_id WHERE a.user_id = ? AND a.notified_at IS NULL AND p.is_active = 1 ORDER BY a.created_at DESC, a.product_id DESC',
    [userId]
  );
  return rows.map(itemOf);
}

/**
 * Judges and keeps an addition (T1.2). The account row is locked first, so two requests of the
 * same account cannot both slip under a cap. Asking again for the same pair changes nothing and
 * is not an error; an alert whose product ran out again is made to wait again.
 */
async function addTo(
  tx: TxQuery,
  userId: string,
  slug: string,
  kind: EngagementWriteInput['resourceKind']
): Promise<'ENGAGEMENT_WRITE_ALLOWED' | EngagementRefusal> {
  await tx.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
  const [product] = await tx.query<{ id: number; stock: number }>(
    'SELECT p.id, COALESCE(ls.stock - ls.reserved_stock, 0) AS stock FROM products p LEFT JOIN location_stock ls ON ls.product_id = p.id AND ls.location_id = (SELECT id FROM store_locations WHERE is_web_fulfillment = 1 AND is_active = 1) WHERE p.slug = ? AND p.is_active = 1',
    [slug]
  );
  if (!product) return 'PRODUCT_NOT_FOUND';
  const [counts] = await tx.query<{
    wishlist: number;
    alerts: number;
    present: number;
  }>(
    'SELECT (SELECT COUNT(*) FROM wishlist_items WHERE user_id = ?) AS wishlist, (SELECT COUNT(*) FROM stock_alerts WHERE user_id = ? AND notified_at IS NULL) AS alerts, (SELECT COUNT(*) FROM wishlist_items WHERE user_id = ? AND product_id = ? AND ? = 0) + (SELECT COUNT(*) FROM stock_alerts WHERE user_id = ? AND product_id = ? AND notified_at IS NULL AND ? = 1) AS present',
    [
      userId,
      userId,
      userId,
      product.id,
      kind === 'wishlist' ? 0 : 1,
      userId,
      product.id,
      kind === 'wishlist' ? 0 : 1,
    ]
  );
  const verdict = evaluateEngagementWrite({
    authenticated: true,
    productEligible: kind === 'wishlist' || Number(product.stock) === 0,
    resourceKind: kind,
    wishlistCount: Number(counts.wishlist),
    stockAlertsCount: Number(counts.alerts),
    alreadyPresent: Number(counts.present) > 0,
  });
  if (!verdict.allowed) {
    return verdict.code === 'ENGAGEMENT_CAP_REACHED'
      ? 'ENGAGEMENT_CAP_REACHED'
      : 'ENGAGEMENT_PRODUCT_INELIGIBLE';
  }
  if (kind === 'wishlist') {
    await tx.query(
      'INSERT IGNORE INTO wishlist_items (user_id, product_id) VALUES (?, ?)',
      [userId, product.id]
    );
  } else {
    await tx.query(
      'INSERT INTO stock_alerts (user_id, product_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE notified_at = NULL',
      [userId, product.id]
    );
  }
  return 'ENGAGEMENT_WRITE_ALLOWED';
}

/**
 * Saves a product to the wishlist.
 *
 * @param tx - Transaction of the request.
 * @param userId - The account.
 * @param slug - The product.
 * @returns `ENGAGEMENT_WRITE_ALLOWED`, or why nothing changed.
 */
export function addWishlistItem(tx: TxQuery, userId: string, slug: string) {
  return addTo(tx, userId, slug, 'wishlist');
}

/**
 * Asks to be told when a product that is out of stock comes back.
 *
 * @param tx - Transaction of the request.
 * @param userId - The account.
 * @param slug - The product.
 * @returns `ENGAGEMENT_WRITE_ALLOWED`, or why nothing changed.
 */
export function addStockAlert(tx: TxQuery, userId: string, slug: string) {
  return addTo(tx, userId, slug, 'stock-alert');
}

/**
 * Takes a product out of the wishlist; one that was not there is not an error.
 *
 * @param tx - Transaction of the request.
 * @param userId - The account.
 * @param slug - The product.
 */
export async function removeWishlistItem(
  tx: TxQuery,
  userId: string,
  slug: string
): Promise<void> {
  await tx.query(
    'DELETE w FROM wishlist_items w JOIN products p ON p.id = w.product_id WHERE w.user_id = ? AND p.slug = ?',
    [userId, slug]
  );
}

/**
 * Takes one alert away; one that was not there is not an error.
 *
 * @param tx - Transaction of the request.
 * @param userId - The account.
 * @param slug - The product.
 */
export async function removeStockAlert(
  tx: TxQuery,
  userId: string,
  slug: string
): Promise<void> {
  await tx.query(
    'DELETE a FROM stock_alerts a JOIN products p ON p.id = a.product_id WHERE a.user_id = ? AND p.slug = ?',
    [userId, slug]
  );
}

/**
 * Takes away every alert of an account (the one-click unsubscribe of the mail, RFC 8058).
 *
 * @param tx - Transaction.
 * @param userId - The account the signed token names.
 */
export async function removeAllStockAlerts(
  tx: TxQuery,
  userId: string
): Promise<void> {
  await tx.query('DELETE FROM stock_alerts WHERE user_id = ?', [userId]);
}

/**
 * Answers the alerts of the products that went from 0 to above 0 (T1.1, T2.2): for each product,
 * one mail per active account that waits, and `notified_at` set in the same transaction. The
 * caller has the products locked, so two movements cannot answer the same alert twice.
 *
 * @param tx - The transaction that changed the stock.
 * @param transitions - What changed.
 * @returns How many mails were queued.
 */
export async function notifyStockAlertsIfRestocked(
  tx: TxQuery,
  transitions: readonly StockTransition[]
): Promise<number> {
  // Only a product that was out of stock can send; the others never touch the alerts. The
  // statements go down one connection, so they run in the order they are issued.
  const answered = await Promise.all(
    transitions
      .filter((change) => change.previousStock === 0)
      .map((change) => answerAlerts(tx, change))
  );
  return answered.reduce((total, queued) => total + queued, 0);
}

/** The alerts of one product that was out of stock: marks and queues one mail per account. */
async function answerAlerts(
  tx: TxQuery,
  change: StockTransition
): Promise<number> {
  const waiting = await tx.query<{ user_id: string }>(
    'SELECT a.user_id FROM stock_alerts a JOIN users u ON u.id = a.user_id WHERE a.product_id = ? AND a.notified_at IS NULL AND u.is_active = 1 FOR UPDATE',
    [change.productId]
  );
  const verdict = evaluateStockAlertDispatch({
    previousStock: change.previousStock,
    nextStock: change.nextStock,
    hasPendingAlert: waiting.length > 0,
  });
  if (!verdict.dispatch) return 0;
  await Promise.all(
    waiting.map(async ({ user_id: userId }) => {
      await tx.query(
        'UPDATE stock_alerts SET notified_at = UTC_TIMESTAMP() WHERE user_id = ? AND product_id = ? AND notified_at IS NULL',
        [userId, change.productId]
      );
      await enqueueMail(tx, {
        type: 'STOCK_BACK_IN_STOCK',
        userId,
        productId: change.productId,
      });
    })
  );
  return waiting.length;
}

/** The units that came back to a product, and what the web warehouse can sell of it after. */
interface RestoredRow {
  product_id: number;
  available: number | string;
  units: number | string;
}

/**
 * The alerts answered by units that can be sold online again: a refund or a return that puts them
 * back on the shelf, or an order that ends unpaid and gives its reservation back. Only the web
 * warehouse counts (FC 127 T2.3): what another store gets back is never announced online.
 *
 * @param tx - The transaction that gave the units back, with their stock still locked.
 * @param reference - The orders whose every unit came back, or the confirmed return.
 * @returns How many mails were queued.
 */
export async function notifyStockAlertsAfterRestock(
  tx: TxQuery,
  reference: { orderIds: readonly number[] } | { returnId: number }
): Promise<number> {
  const restored =
    'orderIds' in reference
      ? await tx.query<RestoredRow>(
          'SELECT i.product_id, ls.stock - ls.reserved_stock AS available, SUM(i.quantity) AS units FROM orders o JOIN order_items i ON i.order_id = o.id JOIN location_stock ls ON ls.location_id = o.location_id AND ls.product_id = i.product_id JOIN store_locations l ON l.id = ls.location_id AND l.is_web_fulfillment = 1 WHERE o.id IN (?) GROUP BY i.product_id, ls.stock, ls.reserved_stock LOCK IN SHARE MODE',
          [reference.orderIds]
        )
      : await tx.query<RestoredRow>(
          'SELECT i.product_id, ls.stock - ls.reserved_stock AS available, SUM(ri.quantity) AS units FROM order_returns r JOIN order_return_items ri ON ri.return_id = r.id JOIN order_items i ON i.id = ri.order_item_id JOIN location_stock ls ON ls.location_id = r.location_id AND ls.product_id = i.product_id JOIN store_locations l ON l.id = ls.location_id AND l.is_web_fulfillment = 1 WHERE r.id = ? GROUP BY i.product_id, ls.stock, ls.reserved_stock LOCK IN SHARE MODE',
          [reference.returnId]
        );
  return notifyStockAlertsIfRestocked(
    tx,
    restored.map((row) => ({
      productId: Number(row.product_id),
      previousStock: Number(row.available) - Number(row.units),
      nextStock: Number(row.available),
    }))
  );
}
