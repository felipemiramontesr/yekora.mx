/**
 * The inventory ledger (FC 084, T0.1): every change of `products.stock` writes, in the same
 * transaction, a row of `inventory_movements` with the balance before and after. The database
 * refuses a row that does not add up, and no code updates or deletes one.
 *
 * Order matters. A caller that moves the units of an order first locks its products by id
 * ({@link lockOrderProducts}), changes the stock, and only then records the movements: the rows
 * are still locked, so the balance it reads is the one it left.
 *
 * Reservations of a checkout move `reserved_stock` only and are not movements.
 *
 * @module
 */
import {
  LOW_STOCK_BELOW,
  MAX_STOCK,
  type MovementRecorded,
  type MovementRequest,
  type MovementRow,
  type MovementType,
  type StockRow,
} from '../../../../lib/account/inventoryTypes';
import { pageOf } from '../lib/keyset';
import { judgeSearch } from '../lib/likePattern';
import { codesShowing } from '../lib/searchLabels';
import { recordAudit } from './audit';
import type { Db, TxQuery } from './db';
import { notifyStockAlertsIfRestocked } from './engagement';

/** Why a manual movement changed nothing (T1.2), in the order it is judged. */
export type MovementRefusal =
  | 'INV_PRODUCT_NOT_FOUND'
  | 'INV_STOCK_NEGATIVE_REJECT'
  | 'INV_STOCK_BELOW_RESERVED'
  | 'INV_STOCK_CAP_EXCEEDED';

/** Who acts, for the movement and its audit entry. */
interface Actor {
  /** The staff account. */
  userId: string;
  /** Client address. */
  ip: string | null;
}

/**
 * The opening movement of a product created with units (T2.1).
 *
 * @param tx - The transaction that created it.
 * @param productId - The new product.
 * @param stock - Its units; none writes nothing.
 * @param userId - Who created it.
 */
export async function recordInitialStock(
  tx: TxQuery,
  productId: number,
  stock: number,
  userId: string
): Promise<void> {
  if (stock === 0) return;
  await tx.query(
    "INSERT INTO inventory_movements (product_id, movement_type, quantity_delta, stock_before, stock_after, reason, actor_user_id, created_at) VALUES (?, 'INITIAL_STOCK', ?, 0, ?, 'Alta de producto', ?, UTC_TIMESTAMP())",
    [productId, stock, stock, userId]
  );
}

/**
 * Locks the products of an order, always by ascending id, so two transactions that share
 * products wait for each other instead of deadlocking.
 *
 * @param tx - Transaction.
 * @param orderId - `orders.id`.
 */
export async function lockOrderProducts(
  tx: TxQuery,
  orderId: number
): Promise<void> {
  await tx.query(
    'SELECT p.id FROM products p JOIN order_items i ON i.product_id = p.id WHERE i.order_id = ? ORDER BY p.id FOR UPDATE',
    [orderId]
  );
}

/**
 * The movements of a sale, one per line, after its units left the stock.
 *
 * @param tx - The transaction that changed the stock.
 * @param sale - The order, whether it was online or at the counter, and the cashier if any.
 */
export async function recordSale(
  tx: TxQuery,
  sale: {
    orderId: number;
    type: Extract<MovementType, 'ONLINE_SALE' | 'POS_SALE'>;
    actorId: string | null;
  }
): Promise<void> {
  await tx.query(
    'INSERT INTO inventory_movements (product_id, movement_type, quantity_delta, stock_before, stock_after, reason, reference_order_id, actor_user_id, created_at) SELECT p.id, ?, -CAST(i.quantity AS SIGNED), p.stock + i.quantity, p.stock, ?, i.order_id, ?, UTC_TIMESTAMP() FROM products p JOIN order_items i ON i.product_id = p.id WHERE i.order_id = ?',
    [
      sale.type,
      sale.type === 'POS_SALE' ? 'Venta en mostrador' : 'Venta en línea',
      sale.actorId,
      sale.orderId,
    ]
  );
}

/**
 * The movements of an order refunded before it left the warehouse, after its units came back.
 *
 * @param tx - The transaction that changed the stock.
 * @param orderId - `orders.id`.
 */
export async function recordRefundRestock(
  tx: TxQuery,
  orderId: number
): Promise<void> {
  await tx.query(
    "INSERT INTO inventory_movements (product_id, movement_type, quantity_delta, stock_before, stock_after, reason, reference_order_id, created_at) SELECT p.id, 'ORDER_REFUND_RESTOCK', i.quantity, p.stock - i.quantity, p.stock, 'Reembolso antes del envío', i.order_id, UTC_TIMESTAMP() FROM products p JOIN order_items i ON i.product_id = p.id WHERE i.order_id = ?",
    [orderId]
  );
}

/**
 * The movements of a confirmed return that puts its units back on the shelf.
 *
 * @param tx - The transaction that changed the stock.
 * @param back - The return, its order and who confirmed it.
 */
export async function recordReturnRestock(
  tx: TxQuery,
  back: { returnId: number; orderId: number; actorId: string }
): Promise<void> {
  await tx.query(
    "INSERT INTO inventory_movements (product_id, movement_type, quantity_delta, stock_before, stock_after, reason, reference_order_id, reference_return_id, actor_user_id, created_at) SELECT p.id, 'RETURN_RESTOCK', ri.quantity, p.stock - ri.quantity, p.stock, 'Devolución confirmada', ?, ri.return_id, ?, UTC_TIMESTAMP() FROM products p JOIN order_items i ON i.product_id = p.id JOIN order_return_items ri ON ri.order_item_id = i.id WHERE ri.return_id = ?",
    [back.orderId, back.actorId, back.returnId]
  );
}

/** The first condition of T1.2 a new balance breaks, or null when it may be written. */
function balanceRefusal(
  after: number,
  reserved: number
): MovementRefusal | null {
  if (after < 0) return 'INV_STOCK_NEGATIVE_REJECT';
  if (after < reserved) return 'INV_STOCK_BELOW_RESERVED';
  if (after > MAX_STOCK) return 'INV_STOCK_CAP_EXCEEDED';
  return null;
}

/**
 * Records a movement by hand (T1.2, T2.3): the product is locked, the new balance judged, and
 * the stock, the movement and the audit entry are written together.
 *
 * @param tx - The transaction of the request.
 * @param request - Product, kind, signed units and reason, already validated.
 * @param actor - Who records it.
 * @returns What the movement left, or the first reason it changed nothing.
 */
export async function recordManualMovement(
  tx: TxQuery,
  request: MovementRequest,
  actor: Actor
): Promise<MovementRecorded | MovementRefusal> {
  const [product] = await tx.query<{ stock: number; reserved_stock: number }>(
    'SELECT stock, reserved_stock FROM products WHERE id = ? FOR UPDATE',
    [request.productId]
  );
  if (!product) return 'INV_PRODUCT_NOT_FOUND';
  const stockBefore = Number(product.stock);
  const stockAfter = stockBefore + request.quantityDelta;
  const refused = balanceRefusal(stockAfter, Number(product.reserved_stock));
  if (refused !== null) return refused;
  const reason = request.reason.trim();
  await tx.query('UPDATE products SET stock = ? WHERE id = ?', [
    stockAfter,
    request.productId,
  ]);
  const inserted = await tx.query(
    'INSERT INTO inventory_movements (product_id, movement_type, quantity_delta, stock_before, stock_after, reason, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())',
    [
      request.productId,
      request.movementType,
      request.quantityDelta,
      stockBefore,
      stockAfter,
      reason,
      actor.userId,
    ]
  );
  const { insertId } = inserted as unknown as { insertId: number };
  await notifyStockAlertsIfRestocked(tx, [
    {
      productId: request.productId,
      previousStock: stockBefore,
      nextStock: stockAfter,
    },
  ]);
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'INVENTORY_MOVEMENT',
    entityType: 'inventory',
    entityId: String(request.productId),
    before: { stock: stockBefore },
    after: { stock: stockAfter, type: request.movementType, reason },
    ip: actor.ip,
  });
  return {
    id: insertId,
    productId: request.productId,
    movementType: request.movementType,
    quantityDelta: request.quantityDelta,
    stockBefore,
    stockAfter,
  };
}

/**
 * Reads the search of a list of the inventory (FC 105 T1.1): its pattern and the codes of the
 * translated words a row shows (a state of the stock, a kind of movement) that hold it, or null
 * when there is nothing to look for, so a blank search reads the whole list.
 *
 * @param q - `q` of the query.
 * @param lang - `lang` of the query.
 * @param labelsOf - The words of the codes the list shows, in one dictionary.
 * @returns The pattern and the codes, or null.
 */
function inventorySearchOf(
  q: string | undefined,
  lang: SearchLang | undefined,
  labelsOf: Parameters<typeof codesShowing>[2]
): { pattern: string; codes: string[] } | null {
  const verdict = judgeSearch(q);
  if (verdict.code !== 'QUERY_FILTERED_KEYSET') return null;
  return {
    pattern: verdict.pattern,
    codes: codesShowing(verdict.text, lang, labelsOf),
  };
}

/** The language of a search. */
type SearchLang = 'es-MX' | 'en';

/**
 * One page of the stock of every product, active or retired, by Spanish name.
 *
 * @param db - Database port.
 * @param query - Filters, page size and where the previous page ended.
 * @returns The page.
 */
export async function listStock(
  db: Db,
  query: {
    q?: string;
    lang?: SearchLang;
    lowStockOnly: boolean;
    limit: number;
    cursor: { k: string; i: number } | null;
  }
) {
  // FC 105 F2: the state each row shows (retired, out of stock, low, available) is searched too.
  const found = inventorySearchOf(query.q, query.lang, (words) => ({
    RETIRED: words.account.inventory.summary.retired,
    OUT: words.account.inventory.summary.outOfStockBadge,
    LOW: words.account.inventory.summary.lowStockBadge,
    OK: words.account.inventory.summary.okBadge,
  }));
  const like = found?.pattern ?? null;
  const name = query.cursor?.k ?? null;
  const id = query.cursor?.i ?? null;
  const rows = await db.query<{
    id: number;
    sku: string;
    name_es: string;
    name_en: string;
    stock: number;
    reserved_stock: number;
    is_active: number;
  }>(
    String.raw`SELECT p.id, p.sku, p.name_es, p.name_en, p.stock, p.reserved_stock, p.is_active FROM products p WHERE (? IS NULL OR p.sku LIKE ? ESCAPE '\\' OR p.name_es LIKE ? ESCAPE '\\' OR p.name_en LIKE ? ESCAPE '\\' OR (CASE WHEN p.is_active = 0 THEN 'RETIRED' WHEN CAST(p.stock AS SIGNED) - CAST(p.reserved_stock AS SIGNED) <= 0 THEN 'OUT' WHEN CAST(p.stock AS SIGNED) - CAST(p.reserved_stock AS SIGNED) < ? THEN 'LOW' ELSE 'OK' END) IN (?)) AND (? = 0 OR CAST(p.stock AS SIGNED) - CAST(p.reserved_stock AS SIGNED) < ?) AND (? IS NULL OR p.name_es > ? OR (p.name_es = ? AND p.id > ?)) ORDER BY p.name_es ASC, p.id ASC LIMIT ?`,
    [
      like,
      like,
      like,
      like,
      LOW_STOCK_BELOW,
      found?.codes ?? [''],
      query.lowStockOnly ? 1 : 0,
      LOW_STOCK_BELOW,
      name,
      name,
      name,
      id,
      query.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, query.limit, (row) => ({
    k: row.name_es,
    i: Number(row.id),
  }));
  const items: StockRow[] = page.map((row) => ({
    productId: Number(row.id),
    sku: row.sku,
    nameEs: row.name_es,
    nameEn: row.name_en,
    stock: Number(row.stock),
    reservedStock: Number(row.reserved_stock),
    isActive: Number(row.is_active) === 1,
  }));
  return { items, ...rest };
}

/**
 * One page of the ledger, newest first.
 *
 * @param db - Database port.
 * @param query - Filters, page size and where the previous page ended.
 * @returns The page.
 */
export async function listMovements(
  db: Db,
  query: {
    productId?: number;
    sku?: string;
    movementType?: MovementType;
    q?: string;
    lang?: SearchLang;
    limit: number;
    cursor: { t: string; i: number } | null;
  }
) {
  const found = inventorySearchOf(
    query.q,
    query.lang,
    (words) => words.account.inventory.types
  );
  const like = found?.pattern ?? null;
  const productId = query.productId ?? null;
  const sku = query.sku ?? null;
  const type = query.movementType ?? null;
  const at = query.cursor === null ? null : new Date(query.cursor.t);
  const id = query.cursor?.i ?? null;
  const rows = await db.query<{
    id: number;
    created_at: Date;
    product_id: number;
    sku: string;
    name_es: string;
    name_en: string;
    movement_type: MovementType;
    quantity_delta: number;
    stock_before: number;
    stock_after: number;
    reason: string | null;
    order_number: string | null;
    reference_return_id: number | null;
  }>(
    String.raw`SELECT m.id, m.created_at, m.product_id, p.sku, p.name_es, p.name_en, m.movement_type, m.quantity_delta, m.stock_before, m.stock_after, m.reason, o.order_number, m.reference_return_id FROM inventory_movements m JOIN products p ON p.id = m.product_id LEFT JOIN orders o ON o.id = m.reference_order_id WHERE (? IS NULL OR p.sku LIKE ? ESCAPE '\\' OR p.name_es LIKE ? ESCAPE '\\' OR p.name_en LIKE ? ESCAPE '\\' OR m.reason LIKE ? ESCAPE '\\' OR o.order_number LIKE ? ESCAPE '\\' OR m.movement_type IN (?)) AND (? IS NULL OR m.product_id = ?) AND (? IS NULL OR p.sku = ?) AND (? IS NULL OR m.movement_type = ?) AND (? IS NULL OR m.created_at < ? OR (m.created_at = ? AND m.id < ?)) ORDER BY m.created_at DESC, m.id DESC LIMIT ?`,
    [
      like,
      like,
      like,
      like,
      like,
      like,
      found?.codes ?? [''],
      productId,
      productId,
      sku,
      sku,
      type,
      type,
      at,
      at,
      at,
      id,
      query.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, query.limit, (row) => ({
    t: new Date(row.created_at).toISOString(),
    i: Number(row.id),
  }));
  const items: MovementRow[] = page.map((row) => ({
    id: Number(row.id),
    createdAt: new Date(row.created_at).toISOString(),
    productId: Number(row.product_id),
    sku: row.sku,
    nameEs: row.name_es,
    nameEn: row.name_en,
    movementType: row.movement_type,
    quantityDelta: Number(row.quantity_delta),
    stockBefore: Number(row.stock_before),
    stockAfter: Number(row.stock_after),
    reason: row.reason,
    orderNumber: row.order_number,
    returnId:
      row.reference_return_id === null ? null : Number(row.reference_return_id),
  }));
  return { items, ...rest };
}
