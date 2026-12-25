/**
 * The transfers of merchandise between any two stores (FC 131, K-136, T1.1 to T1.3).
 *
 * - {@link createTransfer} only asks: nothing moves until someone at the origin sends it.
 * - {@link dispatchTransfer} takes the units off the origin, never the ones reserved by an order.
 * - {@link receiveTransfer} adds to the destination what arrived, counted by another person. What is
 *   missing stays in the transfer with a note; the origin already gave it, so nothing takes it off
 *   again (C4).
 * - {@link cancelTransfer} withdraws one that was not sent.
 *
 * Every step locks in the same order: the transfer, the stores, the products by id and last the
 * stock by store and product (T2.4). All the locks come before the first plain read, because
 * MariaDB 11.8 refuses to lock a row that changed after the transaction read anything.
 *
 * A person sees a transfer when they work at either of its stores; for anyone else it does not
 * exist.
 *
 * @module
 */
import {
  acceptableMovementReason,
  MAX_STOCK,
} from '../../../../lib/account/inventoryTypes';
import type {
  TransferCreate,
  TransferReceive,
  TransferStatus,
  TransferView,
} from '../../../../lib/account/transferTypes';
import { pageOf } from '../lib/keyset';
import { recordAudit } from './audit';
import type { TxQuery } from './db';
import { notifyStockAlertsIfRestocked } from './engagement';
import { lockStoreStock, recordTransfer } from './inventoryLedger';
import { activeLocations, webWarehouseId } from './locations';
import {
  decideCancellation,
  decideDispatch,
  decideReception,
  type ReceptionFault,
} from './transferGates';

/** Why a transfer was not created or did not move on. */
export type TransferRefusal =
  | 'TRANSFER_NOT_FOUND'
  | 'TRANSFER_STATUS_CONFLICT'
  | 'TRANSFER_LOCATION_INACTIVE'
  | 'TRANSFER_PRODUCT_NOT_FOUND'
  | 'TRANSFER_STOCK_INSUFFICIENT'
  | 'TRANSFER_FOUR_EYES_REQUIRED'
  | 'LOCATION_ACCESS_FORBIDDEN'
  | ReceptionFault;

/** Who acts on a transfer, and when. */
export interface TransferActor {
  userId: string;
  ip: string | null;
  /** The active stores the person reaches, chosen before the transaction (FC 127 T1.3). */
  reached: readonly number[];
  now: Date;
}

/** A transfer as a step locks it. */
interface TransferRow {
  id: number;
  from_location_id: number;
  to_location_id: number;
  status: TransferStatus;
  dispatched_by: string | null;
}

/** One product of a transfer as a step reads it. */
interface ItemRow {
  product_id: number;
  quantity_requested: number;
}

/** The transfer, locked for the rest of the transaction. */
async function lockTransfer(
  tx: TxQuery,
  id: number
): Promise<TransferRow | undefined> {
  const [row] = await tx.query<TransferRow>(
    'SELECT id, from_location_id, to_location_id, status, dispatched_by FROM stock_transfers WHERE id = ? FOR UPDATE',
    [id]
  );
  return row;
}

/** Its products, by id: they never change once asked for, and the lock keeps the read current. */
const itemsOf = (tx: TxQuery, id: number) =>
  tx.query<ItemRow>(
    'SELECT product_id, quantity_requested FROM stock_transfer_items WHERE transfer_id = ? ORDER BY product_id LOCK IN SHARE MODE',
    [id]
  );

/** Whether the person works at one of its two stores. */
const isSeenBy = (row: TransferRow, reached: readonly number[]) =>
  reached.includes(Number(row.from_location_id)) ||
  reached.includes(Number(row.to_location_id));

/** The entry every step leaves: the transfer, its stages and what the step did. */
const audit = (
  tx: TxQuery,
  actor: TransferActor,
  id: number,
  action: string,
  before: TransferStatus | null,
  after: { status: TransferStatus } & Record<string, unknown>
) =>
  recordAudit(tx, {
    userId: actor.userId,
    action,
    entityType: 'stock_transfers',
    entityId: String(id),
    before: before === null ? null : { status: before },
    after,
    ip: actor.ip,
  });

/**
 * Asks to move merchandise from a store to another. Nothing leaves any store yet, so whether the
 * origin has it is judged when it is sent.
 *
 * @param tx - Transaction of the request.
 * @param input - The two stores, the products and the reason, already validated.
 * @param actor - Who asks; they work at one of the two stores.
 * @returns The transfer, or why it was not created.
 */
export async function createTransfer(
  tx: TxQuery,
  input: TransferCreate,
  actor: TransferActor
): Promise<TransferView | TransferRefusal> {
  const { fromLocationId, toLocationId, items } = input;
  const stores = [fromLocationId, toLocationId];
  if ((await activeLocations(tx, stores)).length !== stores.length) {
    return 'TRANSFER_LOCATION_INACTIVE';
  }
  if (!stores.some((store) => actor.reached.includes(store))) {
    return 'LOCATION_ACCESS_FORBIDDEN';
  }
  const products = await tx.query<{ id: number }>(
    'SELECT id FROM products WHERE id IN (?) ORDER BY id LOCK IN SHARE MODE',
    [items.map((item) => item.productId)]
  );
  if (products.length !== items.length) return 'TRANSFER_PRODUCT_NOT_FOUND';
  const inserted = await tx.query(
    'INSERT INTO stock_transfers (from_location_id, to_location_id, reason, requested_by, created_at) VALUES (?, ?, ?, ?, ?)',
    [fromLocationId, toLocationId, input.reason.trim(), actor.userId, actor.now]
  );
  const { insertId } = inserted as unknown as { insertId: number };
  await tx.query(
    'INSERT INTO stock_transfer_items (transfer_id, product_id, quantity_requested) VALUES ?',
    [items.map((item) => [insertId, item.productId, item.quantity])]
  );
  await audit(tx, actor, insertId, 'STOCK_TRANSFER_REQUESTED', null, {
    status: 'REQUESTED',
    fromLocationId,
    toLocationId,
    lines: items.length,
  });
  return viewOf(tx, insertId, actor.userId);
}

/**
 * Sends a transfer (T1.1): its units leave the origin, which must have them free of reservations.
 *
 * @param tx - Transaction of the request.
 * @param id - `stock_transfers.id`.
 * @param actor - Who sends it.
 * @returns The transfer on its way, or why nothing moved.
 */
export async function dispatchTransfer(
  tx: TxQuery,
  id: number,
  actor: TransferActor
): Promise<TransferView | TransferRefusal> {
  const row = await lockTransfer(tx, id);
  if (row === undefined || !isSeenBy(row, actor.reached)) {
    return 'TRANSFER_NOT_FOUND';
  }
  const from = Number(row.from_location_id);
  // Read again under a lock: a store may have been switched off since the person chose it (C2).
  const active = await activeLocations(tx, [from, Number(row.to_location_id)]);
  const items = await itemsOf(tx, id);
  const held = await lockStoreStock(
    tx,
    from,
    items.map((item) => Number(item.product_id))
  );
  const verdict = decideDispatch({
    requested: row.status === 'REQUESTED',
    storesActive: active.length === 2,
    reachesOrigin: actor.reached.includes(from),
    available: items.every((item) => {
      const stock = held.get(Number(item.product_id));
      return (
        stock !== undefined &&
        stock.stock - stock.reserved >= Number(item.quantity_requested)
      );
    }),
  });
  if (verdict !== 'TRANSFER_DISPATCH_OK') return verdict;
  await tx.query(
    'UPDATE location_stock ls JOIN stock_transfer_items i ON i.product_id = ls.product_id SET ls.stock = ls.stock - i.quantity_requested WHERE i.transfer_id = ? AND ls.location_id = ?',
    [id, from]
  );
  await recordTransfer(tx, {
    transferId: id,
    type: 'TRANSFER_OUT',
    actorId: actor.userId,
  });
  await tx.query(
    "UPDATE stock_transfers SET status = 'IN_TRANSIT', dispatched_by = ?, dispatched_at = ? WHERE id = ?",
    [actor.userId, actor.now, id]
  );
  await audit(tx, actor, id, 'STOCK_TRANSFER_DISPATCHED', row.status, {
    status: 'IN_TRANSIT',
  });
  return viewOf(tx, id, actor.userId);
}

/**
 * What is wrong with the units counted, before looking at the shelf (T1.2 Q): every product of the
 * transfer once and no other, never more than what was sent, and a note that names nobody when
 * some are missing. A note that is not needed is kept if it is acceptable.
 */
function faultOfCount(
  items: readonly ItemRow[],
  counted: ReadonlyMap<number, number>,
  note: string | undefined
): ReceptionFault | null {
  const complete =
    counted.size === items.length &&
    items.every((item) => {
      const arrived = counted.get(Number(item.product_id));
      return (
        arrived !== undefined && arrived <= Number(item.quantity_requested)
      );
    });
  if (!complete) return 'TRANSFER_QUANTITY_INVALID';
  if (note !== undefined) {
    return acceptableMovementReason(note) ? null : 'TRANSFER_NOTE_REQUIRED';
  }
  return isShort(items, counted) ? 'TRANSFER_NOTE_REQUIRED' : null;
}

/** Whether some unit that was sent did not arrive. */
const isShort = (
  items: readonly ItemRow[],
  counted: ReadonlyMap<number, number>
) =>
  items.some(
    (item) =>
      counted.get(Number(item.product_id)) !== Number(item.quantity_requested)
  );

/**
 * Receives a transfer (T1.2): what arrived enters the destination and the transfer ends, complete
 * or with its difference. Only the web warehouse answers the back-in-stock alerts, which announce
 * the online store (T2.7).
 *
 * @param tx - Transaction of the request.
 * @param id - `stock_transfers.id`.
 * @param count - The units that arrived of every product, and the note of what is missing.
 * @param actor - Who receives it; never who sent it.
 * @returns The transfer received, or why nothing entered.
 */
export async function receiveTransfer(
  tx: TxQuery,
  id: number,
  count: TransferReceive,
  actor: TransferActor
): Promise<TransferView | TransferRefusal> {
  const row = await lockTransfer(tx, id);
  if (row === undefined || !isSeenBy(row, actor.reached)) {
    return 'TRANSFER_NOT_FOUND';
  }
  const to = Number(row.to_location_id);
  const webStore = await webWarehouseId(tx);
  const items = await itemsOf(tx, id);
  const counted = new Map(
    count.items.map((item) => [item.productId, item.quantityReceived])
  );
  const verdict = decideReception({
    inTransit: row.status === 'IN_TRANSIT',
    reachesDestination: actor.reached.includes(to),
    anotherPerson: row.dispatched_by !== actor.userId,
    fault: faultOfCount(items, counted, count.discrepancyNote),
  });
  if (verdict !== 'TRANSFER_RECEIVE_OK') return verdict;
  const products = items.map((item) => Number(item.product_id));
  const held = await lockStoreStock(tx, to, products, true);
  const changes = products.map((productId) => {
    const { stock, reserved } = held.get(productId) as {
      stock: number;
      reserved: number;
    };
    const arrived = counted.get(productId) as number;
    return { productId, arrived, stock, reserved };
  });
  if (changes.some((change) => change.stock + change.arrived > MAX_STOCK)) {
    return 'INV_STOCK_CAP_EXCEEDED';
  }
  await Promise.all(
    changes.map((change) =>
      tx.query(
        'UPDATE stock_transfer_items SET quantity_received = ? WHERE transfer_id = ? AND product_id = ?',
        [change.arrived, id, change.productId]
      )
    )
  );
  await tx.query(
    'UPDATE location_stock ls JOIN stock_transfer_items i ON i.product_id = ls.product_id SET ls.stock = ls.stock + i.quantity_received WHERE i.transfer_id = ? AND ls.location_id = ?',
    [id, to]
  );
  await recordTransfer(tx, {
    transferId: id,
    type: 'TRANSFER_IN',
    actorId: actor.userId,
  });
  const status = isShort(items, counted) ? 'DISCREPANCY' : 'RECEIVED';
  await tx.query(
    'UPDATE stock_transfers SET status = ?, received_by = ?, received_at = ?, discrepancy_note = ? WHERE id = ?',
    [status, actor.userId, actor.now, count.discrepancyNote?.trim() ?? null, id]
  );
  if (to === webStore) {
    await notifyStockAlertsIfRestocked(
      tx,
      changes.map((change) => ({
        productId: change.productId,
        previousStock: change.stock - change.reserved,
        nextStock: change.stock - change.reserved + change.arrived,
      }))
    );
  }
  await audit(tx, actor, id, 'STOCK_TRANSFER_RECEIVED', row.status, {
    status,
    unitsReceived: changes.reduce((total, change) => total + change.arrived, 0),
  });
  return viewOf(tx, id, actor.userId);
}

/**
 * Withdraws a transfer that was not sent (T1.3). No unit had moved, so none comes back.
 *
 * @param tx - Transaction of the request.
 * @param id - `stock_transfers.id`.
 * @param actor - Who cancels; they work at one of its two stores.
 * @returns The transfer cancelled, or why it was not.
 */
export async function cancelTransfer(
  tx: TxQuery,
  id: number,
  actor: TransferActor
): Promise<TransferView | TransferRefusal> {
  const row = await lockTransfer(tx, id);
  const verdict = decideCancellation({
    requested: row?.status === 'REQUESTED',
    reachesEither: row !== undefined && isSeenBy(row, actor.reached),
  });
  if (verdict !== 'TRANSFER_CANCEL_OK') return verdict;
  await tx.query(
    "UPDATE stock_transfers SET status = 'CANCELLED', cancelled_by = ?, cancelled_at = ? WHERE id = ?",
    [actor.userId, actor.now, id]
  );
  await audit(tx, actor, id, 'STOCK_TRANSFER_CANCELLED', 'REQUESTED', {
    status: 'CANCELLED',
  });
  return viewOf(tx, id, actor.userId);
}

/** A transfer as MariaDB returns it with the names of its stores. */
interface TransferViewRow extends TransferRow {
  from_name: string;
  to_name: string;
  reason: string;
  discrepancy_note: string | null;
  created_at: Date;
  dispatched_at: Date | null;
  received_at: Date | null;
  cancelled_at: Date | null;
}

const iso = (moment: Date | null) =>
  moment === null ? null : new Date(moment).toISOString();

/** The transfers of `rows` with their products, as the contract names them. */
async function withItems(
  db: TxQuery,
  rows: readonly TransferViewRow[],
  userId: string
): Promise<TransferView[]> {
  if (rows.length === 0) return [];
  const items = await db.query<{
    transfer_id: number;
    product_id: number;
    sku: string;
    name_es: string;
    name_en: string;
    quantity_requested: number;
    quantity_received: number | null;
  }>(
    'SELECT i.transfer_id, i.product_id, p.sku, p.name_es, p.name_en, i.quantity_requested, i.quantity_received FROM stock_transfer_items i JOIN products p ON p.id = i.product_id WHERE i.transfer_id IN (?) ORDER BY p.name_es, p.id',
    [rows.map((row) => row.id)]
  );
  return rows.map((row) => ({
    id: Number(row.id),
    fromLocationId: Number(row.from_location_id),
    fromLocationName: row.from_name,
    toLocationId: Number(row.to_location_id),
    toLocationName: row.to_name,
    status: row.status,
    reason: row.reason,
    discrepancyNote: row.discrepancy_note,
    createdAt: new Date(row.created_at).toISOString(),
    dispatchedAt: iso(row.dispatched_at),
    receivedAt: iso(row.received_at),
    cancelledAt: iso(row.cancelled_at),
    dispatchedByYou: row.dispatched_by === userId,
    items: items
      .filter((item) => Number(item.transfer_id) === Number(row.id))
      .map((item) => ({
        productId: Number(item.product_id),
        sku: item.sku,
        nameEs: item.name_es,
        nameEn: item.name_en,
        quantityRequested: Number(item.quantity_requested),
        quantityReceived:
          item.quantity_received === null
            ? null
            : Number(item.quantity_received),
      })),
  }));
}

/** One transfer a step has just written, as its reader sees it. */
async function viewOf(
  db: TxQuery,
  id: number,
  userId: string
): Promise<TransferView> {
  return (await rowsOf(db, id, userId))[0];
}

/** The transfer with that id and its products, or an empty list. */
async function rowsOf(db: TxQuery, id: number, userId: string) {
  const rows = await db.query<TransferViewRow>(
    'SELECT t.id, t.from_location_id, a.name AS from_name, t.to_location_id, b.name AS to_name, t.status, t.reason, t.discrepancy_note, t.created_at, t.dispatched_at, t.received_at, t.cancelled_at, t.dispatched_by FROM stock_transfers t JOIN store_locations a ON a.id = t.from_location_id JOIN store_locations b ON b.id = t.to_location_id WHERE t.id = ?',
    [id]
  );
  return withItems(db, rows, userId);
}

/**
 * One transfer, for a person who works at either of its stores.
 *
 * @param db - Database port.
 * @param id - `stock_transfers.id`.
 * @param reader - Who reads and the active stores they reach.
 * @returns The transfer, or null when there is none for them.
 */
export async function getTransfer(
  db: TxQuery,
  id: number,
  reader: Pick<TransferActor, 'userId' | 'reached'>
): Promise<TransferView | null> {
  const [view] = await rowsOf(db, id, reader.userId);
  if (view === undefined) return null;
  return reader.reached.includes(view.fromLocationId) ||
    reader.reached.includes(view.toLocationId)
    ? view
    : null;
}

/**
 * One page of the transfers that leave or reach some stores, newest first.
 *
 * @param db - Database port.
 * @param query - Who reads, the stores already chosen for them, the stage (null for all), the page
 *   size and where the previous page ended.
 * @returns The page.
 */
export async function listTransfers(
  db: TxQuery,
  query: {
    userId: string;
    locationIds: readonly number[];
    status: TransferStatus | null;
    limit: number;
    cursor: { t: string; i: number } | null;
  }
) {
  const at = query.cursor === null ? null : new Date(query.cursor.t);
  const rows = await db.query<TransferViewRow>(
    'SELECT t.id, t.from_location_id, a.name AS from_name, t.to_location_id, b.name AS to_name, t.status, t.reason, t.discrepancy_note, t.created_at, t.dispatched_at, t.received_at, t.cancelled_at, t.dispatched_by FROM stock_transfers t JOIN store_locations a ON a.id = t.from_location_id JOIN store_locations b ON b.id = t.to_location_id WHERE (t.from_location_id IN (?) OR t.to_location_id IN (?)) AND (? IS NULL OR t.status = ?) AND (? IS NULL OR t.created_at < ? OR (t.created_at = ? AND t.id < ?)) ORDER BY t.created_at DESC, t.id DESC LIMIT ?',
    [
      query.locationIds,
      query.locationIds,
      query.status,
      query.status,
      at,
      at,
      at,
      query.cursor?.i ?? null,
      query.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, query.limit, (row) => ({
    t: new Date(row.created_at).toISOString(),
    i: Number(row.id),
  }));
  return { items: await withItems(db, page, query.userId), ...rest };
}
