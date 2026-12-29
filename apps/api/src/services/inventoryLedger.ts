/**
 * The inventory ledger (FC 084, T0.1; by store since FC 127): every change of
 * `location_stock.stock` writes, in the same transaction, a row of `inventory_movements` with its
 * store and the balance before and after. The database refuses a row that does not add up, and no
 * code updates or deletes one.
 *
 * Order matters, and it is the same everywhere (FC 127 T2.6): the order, the till shift, the
 * products by id, and last the stock by store and product. A caller that moves the units of an
 * order locks its stock ({@link lockOrderStock}), changes it, and only then records the movements:
 * the rows are still locked, so the balance it reads is the one it left.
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
import { labelledSearchOf } from '../lib/searchLabels';
import { recordAudit } from './audit';
import type { Db, TxQuery } from './db';
import { notifyStockAlertsIfRestocked } from './engagement';
import { webWarehouseId } from './locations';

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
 * The opening stock of a product created with units (T2.1): it goes to the web warehouse, with
 * its movement (FC 127 P3).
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
  const locationId = await webWarehouseId(tx);
  await tx.query(
    'INSERT INTO location_stock (location_id, product_id, stock) VALUES (?, ?, ?)',
    [locationId, productId, stock]
  );
  await tx.query(
    "INSERT INTO inventory_movements (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reason, actor_user_id, created_at) VALUES (?, ?, 'INITIAL_STOCK', ?, 0, ?, 'Alta de producto', ?, UTC_TIMESTAMP())",
    [locationId, productId, stock, stock, userId]
  );
}

/**
 * Locks the stock of some orders in the store of each one, always by store and product, so two
 * transactions that share products wait for each other instead of deadlocking. The products are
 * locked first, shared, because the movements written later refer to them: without it a sale at
 * the counter, which locks them before the stock, could wait for this one while this one waits
 * for it.
 *
 * @param tx - Transaction.
 * @param orderIds - `orders.id` of each one, already locked.
 */
export async function lockOrderStock(
  tx: TxQuery,
  orderIds: readonly number[]
): Promise<void> {
  const held = await tx.query<{ location_id: number; product_id: number }>(
    'SELECT DISTINCT o.location_id, i.product_id FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.id IN (?) LOCK IN SHARE MODE',
    [orderIds]
  );
  if (held.length === 0) return;
  const products = [...new Set(held.map((row) => row.product_id))];
  await tx.query(
    'SELECT id FROM products WHERE id IN (?) ORDER BY id LOCK IN SHARE MODE',
    [products]
  );
  await tx.query(
    'SELECT product_id FROM location_stock WHERE location_id IN (?) AND product_id IN (?) ORDER BY location_id, product_id FOR UPDATE',
    [[...new Set(held.map((row) => row.location_id))], products]
  );
}

/** What a store has of a product: its units, and how many of them an order holds. */
interface HeldStock {
  stock: number;
  reserved: number;
}

/**
 * Locks the stock of some products in one store, the products first and always by id, like
 * {@link lockOrderStock}. With `opening`, a product that never was in that store gets its row at
 * zero, so any store can receive any product (FC 131 F07).
 *
 * @param tx - Transaction.
 * @param locationId - The store.
 * @param productIds - The products, each one once.
 * @param opening - Whether to open the rows that are missing, for units about to enter.
 * @returns What the store has of each one; a product it never had is absent.
 */
export async function lockStoreStock(
  tx: TxQuery,
  locationId: number,
  productIds: readonly number[],
  opening = false
): Promise<ReadonlyMap<number, HeldStock>> {
  const products = [...productIds].sort((a, b) => a - b);
  await tx.query(
    'SELECT id FROM products WHERE id IN (?) ORDER BY id LOCK IN SHARE MODE',
    [products]
  );
  if (opening) {
    await tx.query(
      'INSERT INTO location_stock (location_id, product_id) VALUES ? ON DUPLICATE KEY UPDATE product_id = product_id',
      [products.map((productId) => [locationId, productId])]
    );
  }
  const rows = await tx.query<{
    product_id: number;
    stock: number;
    reserved_stock: number;
  }>(
    'SELECT product_id, stock, reserved_stock FROM location_stock WHERE location_id = ? AND product_id IN (?) ORDER BY product_id FOR UPDATE',
    [locationId, products]
  );
  return new Map(
    rows.map((row) => [
      Number(row.product_id),
      { stock: Number(row.stock), reserved: Number(row.reserved_stock) },
    ])
  );
}

/**
 * Locks the stock a confirmed return is about to add to, in the store that received it, which may
 * never have had those products (FC 131 T2.6).
 *
 * @param tx - Transaction.
 * @param returnId - `order_returns.id`, already locked.
 */
export async function lockReturnRestockStock(
  tx: TxQuery,
  returnId: number
): Promise<void> {
  const back = await tx.query<{ location_id: number; product_id: number }>(
    'SELECT DISTINCT r.location_id, i.product_id FROM order_returns r JOIN order_return_items ri ON ri.return_id = r.id JOIN order_items i ON i.id = ri.order_item_id WHERE r.id = ? LOCK IN SHARE MODE',
    [returnId]
  );
  // The refund of a late payment has no products (FC 086).
  if (back.length === 0) return;
  await lockStoreStock(
    tx,
    Number(back[0].location_id),
    back.map((row) => Number(row.product_id)),
    true
  );
}

/**
 * The movements of a transfer between stores, one per product, after its units left the origin or
 * entered the destination (FC 131). A product of which nothing arrived enters nowhere.
 *
 * @param tx - The transaction that changed the stock.
 * @param transfer - The transfer, which end of it moved and who moved it.
 */
export async function recordTransfer(
  tx: TxQuery,
  transfer: {
    transferId: number;
    type: Extract<MovementType, 'TRANSFER_OUT' | 'TRANSFER_IN'>;
    actorId: string;
  }
): Promise<void> {
  const params = [
    `Traspaso #${transfer.transferId}`,
    transfer.actorId,
    transfer.transferId,
  ];
  if (transfer.type === 'TRANSFER_OUT') {
    await tx.query(
      "INSERT INTO inventory_movements (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reason, reference_transfer_id, actor_user_id, created_at) SELECT ls.location_id, ls.product_id, 'TRANSFER_OUT', -CAST(i.quantity_requested AS SIGNED), ls.stock + i.quantity_requested, ls.stock, ?, t.id, ?, UTC_TIMESTAMP() FROM stock_transfers t JOIN stock_transfer_items i ON i.transfer_id = t.id JOIN location_stock ls ON ls.location_id = t.from_location_id AND ls.product_id = i.product_id WHERE t.id = ?",
      params
    );
    return;
  }
  await tx.query(
    "INSERT INTO inventory_movements (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reason, reference_transfer_id, actor_user_id, created_at) SELECT ls.location_id, ls.product_id, 'TRANSFER_IN', i.quantity_received, ls.stock - i.quantity_received, ls.stock, ?, t.id, ?, UTC_TIMESTAMP() FROM stock_transfers t JOIN stock_transfer_items i ON i.transfer_id = t.id JOIN location_stock ls ON ls.location_id = t.to_location_id AND ls.product_id = i.product_id WHERE t.id = ? AND i.quantity_received > 0",
    params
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
    'INSERT INTO inventory_movements (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reason, reference_order_id, actor_user_id, created_at) SELECT ls.location_id, ls.product_id, ?, -CAST(i.quantity AS SIGNED), ls.stock + i.quantity, ls.stock, ?, i.order_id, ?, UTC_TIMESTAMP() FROM orders o JOIN order_items i ON i.order_id = o.id JOIN location_stock ls ON ls.location_id = o.location_id AND ls.product_id = i.product_id WHERE o.id = ?',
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
    "INSERT INTO inventory_movements (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reason, reference_order_id, created_at) SELECT ls.location_id, ls.product_id, 'ORDER_REFUND_RESTOCK', i.quantity, ls.stock - i.quantity, ls.stock, 'Reembolso antes del envío', i.order_id, UTC_TIMESTAMP() FROM orders o JOIN order_items i ON i.order_id = o.id JOIN location_stock ls ON ls.location_id = o.location_id AND ls.product_id = i.product_id WHERE o.id = ?",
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
    "INSERT INTO inventory_movements (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reason, reference_order_id, reference_return_id, actor_user_id, created_at) SELECT ls.location_id, ls.product_id, 'RETURN_RESTOCK', ri.quantity, ls.stock - ri.quantity, ls.stock, 'Devolución confirmada', ?, ri.return_id, ?, UTC_TIMESTAMP() FROM order_returns r JOIN order_return_items ri ON ri.return_id = r.id JOIN order_items i ON i.id = ri.order_item_id JOIN location_stock ls ON ls.location_id = r.location_id AND ls.product_id = i.product_id WHERE r.id = ?",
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
 * The stock of a product in a store, locked. A product that never was in that store gets its row
 * at zero first, so a new store needs no preparation. `ON DUPLICATE KEY UPDATE` and not `INSERT
 * IGNORE`: over an existing row the second takes a shared lock that then has to grow, and two
 * writers doing it at once deadlock; this one takes the exclusive lock from the start.
 */
async function lockStock(
  tx: TxQuery,
  locationId: number,
  productId: number
): Promise<{ stock: number; reserved: number }> {
  await tx.query(
    'INSERT INTO location_stock (location_id, product_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE product_id = product_id',
    [locationId, productId]
  );
  const [row] = await tx.query<{ stock: number; reserved_stock: number }>(
    'SELECT stock, reserved_stock FROM location_stock WHERE location_id = ? AND product_id = ? FOR UPDATE',
    [locationId, productId]
  );
  return { stock: Number(row.stock), reserved: Number(row.reserved_stock) };
}

/**
 * Records a movement by hand (T1.2, T2.3): the product and its stock in the store are locked, the
 * new balance judged, and the stock, the movement and the audit entry are written together. Only
 * the web warehouse answers the back-in-stock alerts, which announce the online store (FC 127).
 *
 * @param tx - The transaction of the request.
 * @param locationId - The store, already chosen for the actor (T1.4).
 * @param request - Product, kind, signed units and reason, already validated.
 * @param actor - Who records it.
 * @returns What the movement left, or the first reason it changed nothing.
 */
export async function recordManualMovement(
  tx: TxQuery,
  locationId: number,
  request: Omit<MovementRequest, 'locationId'>,
  actor: Actor
): Promise<MovementRecorded | MovementRefusal> {
  const [product] = await tx.query<{ id: number }>(
    'SELECT id FROM products WHERE id = ? FOR UPDATE',
    [request.productId]
  );
  if (!product) return 'INV_PRODUCT_NOT_FOUND';
  const held = await lockStock(tx, locationId, request.productId);
  const stockBefore = held.stock;
  const stockAfter = stockBefore + request.quantityDelta;
  const refused = balanceRefusal(stockAfter, held.reserved);
  if (refused !== null) return refused;
  const reason = request.reason.trim();
  await tx.query(
    'UPDATE location_stock SET stock = ? WHERE location_id = ? AND product_id = ?',
    [stockAfter, locationId, request.productId]
  );
  const inserted = await tx.query(
    'INSERT INTO inventory_movements (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reason, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())',
    [
      locationId,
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
  if (locationId === (await webWarehouseId(tx))) {
    await notifyStockAlertsIfRestocked(tx, [
      {
        productId: request.productId,
        previousStock: stockBefore - held.reserved,
        nextStock: stockAfter - held.reserved,
      },
    ]);
  }
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'INVENTORY_MOVEMENT',
    entityType: 'inventory',
    entityId: String(request.productId),
    before: { stock: stockBefore },
    after: {
      stock: stockAfter,
      type: request.movementType,
      reason,
      locationId,
    },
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

/** The language of a search. */
type SearchLang = 'es-MX' | 'en';

/**
 * One page of the stock of every product, active or retired, by Spanish name: one row per product
 * and store (FC 127 O4). A product a store never had shows at zero there.
 *
 * @param db - Database port.
 * @param query - The stores, already chosen for the actor, filters, page size and where the previous page ended.
 * @returns The page.
 */
export async function listStock(
  db: Db,
  query: {
    locationIds: readonly number[];
    q?: string;
    lang?: SearchLang;
    lowStockOnly: boolean;
    limit: number;
    cursor: { k: string; i: number; l: number } | null;
  }
) {
  // FC 105 F2: the state each row shows (retired, out of stock, low, available) is searched too.
  const found = labelledSearchOf(query.q, query.lang, (words) => ({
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
    location_id: number;
  }>(
    String.raw`SELECT p.id, p.sku, p.name_es, p.name_en, COALESCE(ls.stock, 0) AS stock, COALESCE(ls.reserved_stock, 0) AS reserved_stock, p.is_active, l.id AS location_id FROM products p JOIN store_locations l ON l.id IN (?) LEFT JOIN location_stock ls ON ls.location_id = l.id AND ls.product_id = p.id WHERE (? IS NULL OR p.sku LIKE ? ESCAPE '\\' OR p.name_es LIKE ? ESCAPE '\\' OR p.name_en LIKE ? ESCAPE '\\' OR (CASE WHEN p.is_active = 0 THEN 'RETIRED' WHEN COALESCE(ls.stock - ls.reserved_stock, 0) <= 0 THEN 'OUT' WHEN COALESCE(ls.stock - ls.reserved_stock, 0) < ? THEN 'LOW' ELSE 'OK' END) IN (?)) AND (? = 0 OR COALESCE(ls.stock - ls.reserved_stock, 0) < ?) AND (? IS NULL OR p.name_es > ? OR (p.name_es = ? AND (p.id > ? OR (p.id = ? AND l.id > ?)))) ORDER BY p.name_es ASC, p.id ASC, l.id ASC LIMIT ?`,
    [
      query.locationIds,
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
      id,
      query.cursor?.l ?? null,
      query.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, query.limit, (row) => ({
    k: row.name_es,
    i: Number(row.id),
    l: Number(row.location_id),
  }));
  const items: StockRow[] = page.map((row) => ({
    productId: Number(row.id),
    sku: row.sku,
    nameEs: row.name_es,
    nameEn: row.name_en,
    stock: Number(row.stock),
    reservedStock: Number(row.reserved_stock),
    isActive: Number(row.is_active) === 1,
    locationId: Number(row.location_id),
  }));
  return { items, ...rest };
}

/**
 * One page of the ledger of some stores, newest first. The reason of a transfer is stored in
 * Spanish («Traspaso #12»), so its English name is searched from its number (FC 139 T1.2).
 *
 * @param db - Database port.
 * @param query - The stores, already chosen for the actor, filters, page size and where the previous page ended.
 * @returns The page.
 */
export async function listMovements(
  db: Db,
  query: {
    locationIds: readonly number[];
    productId?: number;
    sku?: string;
    movementType?: MovementType;
    q?: string;
    lang?: SearchLang;
    limit: number;
    cursor: { t: string; i: number } | null;
  }
) {
  const found = labelledSearchOf(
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
    reference_transfer_id: number | null;
    location_id: number;
  }>(
    String.raw`SELECT m.id, m.created_at, m.product_id, p.sku, p.name_es, p.name_en, m.movement_type, m.quantity_delta, m.stock_before, m.stock_after, m.reason, o.order_number, m.reference_return_id, m.reference_transfer_id, m.location_id FROM inventory_movements m JOIN products p ON p.id = m.product_id LEFT JOIN orders o ON o.id = m.reference_order_id WHERE m.location_id IN (?) AND (? IS NULL OR p.sku LIKE ? ESCAPE '\\' OR p.name_es LIKE ? ESCAPE '\\' OR p.name_en LIKE ? ESCAPE '\\' OR m.reason LIKE ? ESCAPE '\\' OR CONVERT(o.order_number USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '\\' OR (m.reference_transfer_id IS NOT NULL AND CONCAT('Transfer #', m.reference_transfer_id) LIKE ? ESCAPE '\\') OR m.movement_type IN (?)) AND (? IS NULL OR m.product_id = ?) AND (? IS NULL OR p.sku = ?) AND (? IS NULL OR m.movement_type = ?) AND (? IS NULL OR m.created_at < ? OR (m.created_at = ? AND m.id < ?)) ORDER BY m.created_at DESC, m.id DESC LIMIT ?`,
    [
      query.locationIds,
      like,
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
    transferId:
      row.reference_transfer_id === null
        ? null
        : Number(row.reference_transfer_id),
    locationId: Number(row.location_id),
  }));
  return { items, ...rest };
}
