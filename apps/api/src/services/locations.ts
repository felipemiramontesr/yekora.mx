/**
 * The stores (FC 127, K-132): who may see each one and how they are created and edited. Nothing
 * here names a store by its number: the web warehouse is the row marked `is_web_fulfillment`, and
 * the rest are found by their id.
 *
 * - Who reaches a store is decided by the gate of T1.3, and which one a request means by the gate
 *   of T1.4 (locationGates.ts). A list that names none shows every store the person reaches.
 * - MariaDB refuses two web warehouses. Zero is refused here, under a lock on every store, because
 *   no constraint can ask for at least one row.
 * - A new store is born inactive (FC 127 O4) and is switched on from the panel, whose consoles
 *   choose a store since FC 131 F1.
 * - A store with something open is not switched off (FC 131 T1.5). Whoever opens a till, sends a
 *   transfer or takes a return reads the store again under a lock ({@link activeLocations}), so
 *   neither can slip in while the other happens.
 *
 * @module
 */
import type {
  LocationChange,
  LocationName,
  LocationView,
} from '../../../../lib/account/locationTypes';
import { recordAudit } from './audit';
import type { TxQuery } from './db';
import {
  decideDeactivation,
  decideLocationAccess,
  resolveLocation,
} from './locationGates';

/** Why a store was not created or changed. */
export type LocationRefusal =
  | 'LOCATION_NOT_FOUND'
  | 'LOCATION_CODE_TAKEN'
  | 'LOCATION_HAS_ACTIVE_OPERATIONS'
  | 'WEB_LOCATION_INACTIVE'
  | 'WEB_FULFILLMENT_LOCATION_REQUIRED';

/** Why a request cannot act on the store it means (T1.3, T1.4). */
export type StoreRefusal =
  'LOCATION_REQUIRED' | 'LOCATION_NOT_FOUND' | 'LOCATION_ACCESS_FORBIDDEN';

/** Status and title of each refusal of a store. */
export const STORE_REFUSALS: Readonly<
  Record<StoreRefusal, readonly [number, string]>
> = {
  LOCATION_REQUIRED: [400, 'Say in which store'],
  LOCATION_NOT_FOUND: [404, 'Unknown or inactive store'],
  LOCATION_ACCESS_FORBIDDEN: [403, 'You do not work in that store'],
};

/** Who acts on a store: the session, as the guard left it. */
export interface StoreActor {
  userId: string;
  roles: readonly string[];
}

/** Who edits the stores, for the audit. */
interface LocationActor {
  userId: string;
  ip: string;
}

interface LocationRow {
  id: number | string;
  code: string;
  name: string;
  is_web_fulfillment: number;
  is_active: number;
}

const viewOf = (row: LocationRow): LocationView => ({
  id: Number(row.id),
  code: row.code,
  name: row.name,
  isWebFulfillment: Number(row.is_web_fulfillment) === 1,
  isActive: Number(row.is_active) === 1,
});

/** Whether a session reaches every store: the owner and the administrators. */
const isSovereign = (roles: readonly string[]) =>
  roles.includes('owner') || roles.includes('admin');

/** Every store, and whether the person works in it. */
function storesOf(
  db: TxQuery,
  userId: string
): Promise<(LocationRow & { member: number })[]> {
  return db.query<LocationRow & { member: number }>(
    'SELECT l.id, l.code, l.name, l.is_web_fulfillment, l.is_active, EXISTS (SELECT 1 FROM user_locations ul WHERE ul.location_id = l.id AND ul.user_id = ?) AS member FROM store_locations l ORDER BY l.id',
    [userId]
  );
}

/** Whether the person reaches a store (T1.3). */
const accessTo = (
  row: LocationRow & { member: number },
  roles: readonly string[]
) =>
  decideLocationAccess({
    active: Number(row.is_active) === 1,
    sovereign: isSovereign(roles),
    member: Number(row.member) === 1,
  });

/**
 * The stores a person may see: the owner and the administrators all of them, the inactive ones
 * included, since they manage them; anyone else the active ones they work in (T1.3).
 *
 * @param db - Database port.
 * @param actor - The session.
 * @returns The stores, by id.
 */
export async function listLocations(
  db: TxQuery,
  actor: { userId: string; roles: readonly string[] }
): Promise<LocationView[]> {
  const rows = await storesOf(db, actor.userId);
  return rows
    .filter(
      (row) =>
        isSovereign(actor.roles) ||
        accessTo(row, actor.roles) === 'LOCATION_ACCESS_ALLOWED'
    )
    .map(viewOf);
}

/**
 * The active stores by name, for anyone of the staff (FC 131, Enmienda 2): whom to ask for
 * merchandise and what the store of a sale is called. Unlike {@link listLocations} it does not
 * depend on who reads, so it carries nothing but the id, the code and the name.
 *
 * @param db - Database port.
 * @returns The stores, by id.
 */
export async function listActiveLocationDirectory(
  db: TxQuery
): Promise<LocationName[]> {
  const rows = await db.query<Pick<LocationRow, 'id' | 'code' | 'name'>>(
    'SELECT id, code, name FROM store_locations WHERE is_active = 1 ORDER BY id'
  );
  return rows.map((row) => ({
    id: Number(row.id),
    code: row.code,
    name: row.name,
  }));
}

/**
 * The store a write, or the reading of one thing, happens in (T1.4). A store that was named and
 * cannot be used is refused, never replaced by the only one the person has.
 *
 * @param db - Database port.
 * @param actor - The session.
 * @param asked - The store the request names, if any.
 * @returns The store, or why there is none.
 */
export async function chooseLocation(
  db: TxQuery,
  actor: StoreActor,
  asked: number | undefined
): Promise<number | StoreRefusal> {
  const rows = await storesOf(db, actor.userId);
  const reached = rows.filter(
    (row) => accessTo(row, actor.roles) === 'LOCATION_ACCESS_ALLOWED'
  );
  const verdict = resolveLocation({
    present: asked !== undefined,
    valid: reached.some((row) => Number(row.id) === asked),
    single: reached.length === 1,
  });
  if (verdict === 'LOCATION_REQUIRED') return verdict;
  if (verdict === 'LOCATION_RESOLVED_SINGLE') return Number(reached[0].id);
  if (verdict === 'LOCATION_RESOLVED_EXPLICIT') return asked as number;
  const named = rows.find((row) => Number(row.id) === asked);
  return named !== undefined && Number(named.is_active) === 1
    ? 'LOCATION_ACCESS_FORBIDDEN'
    : 'LOCATION_NOT_FOUND';
}

/** What `IN (?)` receives for a person who reaches no store: the id no store has. */
const NO_STORE: readonly number[] = [0];

/**
 * The stores a list shows: the one it names, or every active one the person reaches (O4).
 *
 * @param db - Database port.
 * @param actor - The session.
 * @param asked - The store the request names, if any.
 * @returns The ids, never an empty list, or why the store named cannot be shown.
 */
export async function chooseLocations(
  db: TxQuery,
  actor: StoreActor,
  asked: number | undefined
): Promise<readonly number[] | StoreRefusal> {
  if (asked !== undefined) {
    const chosen = await chooseLocation(db, actor, asked);
    return typeof chosen === 'string' ? chosen : [chosen];
  }
  const rows = await storesOf(db, actor.userId);
  const ids = rows
    .filter((row) => accessTo(row, actor.roles) === 'LOCATION_ACCESS_ALLOWED')
    .map((row) => Number(row.id));
  return ids.length === 0 ? NO_STORE : ids;
}

/**
 * Whether the person may act on something that belongs to a store: an order, a return or a shift.
 *
 * @param db - Database port.
 * @param actor - The session.
 * @param found - The row with its store; none means the thing does not exist, which its own
 *   service says.
 * @returns Null when they may, or the refusal.
 */
export async function refuseStoreOf(
  db: TxQuery,
  actor: StoreActor,
  found: { location_id: number } | undefined
): Promise<StoreRefusal | null> {
  if (found === undefined) return null;
  const chosen = await chooseLocation(db, actor, Number(found.location_id));
  return typeof chosen === 'string' ? chosen : null;
}

/**
 * {@link refuseStoreOf} for an order by its public number.
 *
 * @param db - Database port.
 * @param actor - The session.
 * @param orderNumber - The order.
 * @returns Null when they may act on it, or it does not exist; otherwise the refusal.
 */
export async function refuseOrderStore(
  db: TxQuery,
  actor: StoreActor,
  orderNumber: string
): Promise<StoreRefusal | null> {
  const [order] = await db.query<{ location_id: number }>(
    'SELECT location_id FROM orders WHERE order_number = ?',
    [orderNumber]
  );
  return refuseStoreOf(db, actor, order);
}

/**
 * The web warehouse: the only store the online store reads, reserves and sells from. There is
 * always exactly one, since {@link updateLocation} refuses to leave none.
 *
 * @param db - Database port.
 * @returns Its id.
 */
export async function webWarehouseId(db: TxQuery): Promise<number> {
  const [store] = await db.query<{ id: number }>(
    'SELECT id FROM store_locations WHERE is_web_fulfillment = 1 AND is_active = 1 LOCK IN SHARE MODE',
    []
  );
  return Number(store.id);
}

/**
 * Which of some stores are active, locked against {@link updateLocation} for the rest of the
 * transaction (FC 131 C2): the store a request chose may have been switched off since.
 *
 * @param tx - Transaction of the request.
 * @param ids - The stores.
 * @returns The active ones, by id.
 */
export async function activeLocations(
  tx: TxQuery,
  ids: readonly number[]
): Promise<number[]> {
  const rows = await tx.query<{ id: number }>(
    'SELECT id FROM store_locations WHERE id IN (?) AND is_active = 1 ORDER BY id LOCK IN SHARE MODE',
    [ids]
  );
  return rows.map((row) => Number(row.id));
}

/** Every store, locked: two people editing them wait for each other (P2). */
async function lockLocations(tx: TxQuery): Promise<LocationView[]> {
  const rows = await tx.query<LocationRow>(
    'SELECT id, code, name, is_web_fulfillment, is_active FROM store_locations ORDER BY id FOR UPDATE'
  );
  return rows.map(viewOf);
}

/**
 * Creates a store, inactive and never the web warehouse (O4).
 *
 * @param tx - Transaction of the request.
 * @param input - Its code and its name.
 * @param actor - Who acts.
 * @returns The store, or why it was not created.
 */
export async function createLocation(
  tx: TxQuery,
  input: { code: string; name: string },
  actor: LocationActor
): Promise<LocationView | LocationRefusal> {
  const stores = await lockLocations(tx);
  if (stores.some((store) => store.code === input.code)) {
    return 'LOCATION_CODE_TAKEN';
  }
  const inserted = await tx.query(
    'INSERT INTO store_locations (code, name, is_web_fulfillment, is_active) VALUES (?, ?, 0, 0)',
    [input.code, input.name]
  );
  const created: LocationView = {
    id: (inserted as unknown as { insertId: number }).insertId,
    code: input.code,
    name: input.name,
    isWebFulfillment: false,
    isActive: false,
  };
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'LOCATION_CREATED',
    entityType: 'store_locations',
    entityId: String(created.id),
    before: null,
    after: created,
    ip: actor.ip,
  });
  return created;
}

/** Why a store cannot change that way, or null when it can. */
function refuseChange(
  store: LocationView,
  change: LocationChange
): LocationRefusal | null {
  const leavesWeb =
    change.isActive === false || change.isWebFulfillment === false;
  if (store.isWebFulfillment && leavesWeb) {
    return 'WEB_FULFILLMENT_LOCATION_REQUIRED';
  }
  const remainsActive = change.isActive ?? store.isActive;
  return change.isWebFulfillment === true && !remainsActive
    ? 'WEB_LOCATION_INACTIVE'
    : null;
}

/**
 * What is still open in a store (FC 131 T1.5 H, T, P), read once every store is locked: orders in
 * PENDING_PAYMENT, PAID, NEEDS_REVIEW, PREPARING or SHIPPED (1, 2, 6, 7, 8) and returns not
 * refunded yet that it received or whose sale it charged.
 */
async function operationsOf(tx: TxQuery, id: number) {
  const [row] = await tx.query<{
    open_till: number;
    in_transit: number;
    pending: number;
  }>(
    "SELECT EXISTS (SELECT 1 FROM pos_shifts WHERE location_id = ? AND status = 'OPEN') AS open_till, EXISTS (SELECT 1 FROM stock_transfers WHERE status = 'IN_TRANSIT' AND (from_location_id = ? OR to_location_id = ?)) AS in_transit, (EXISTS (SELECT 1 FROM orders WHERE location_id = ? AND status_id IN (1, 2, 6, 7, 8)) OR EXISTS (SELECT 1 FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE r.status IN ('REQUESTED', 'PREPARED', 'REFUNDING') AND (r.location_id = ? OR o.location_id = ?))) AS pending",
    [id, id, id, id, id, id]
  );
  return {
    openTill: Number(row.open_till) === 1,
    inTransit: Number(row.in_transit) === 1,
    pending: Number(row.pending) === 1,
  };
}

/**
 * Renames a store, switches it on or off or makes it the web warehouse. The mark moves in one
 * transaction with every store locked, so there is never a moment with none or with two (P2).
 *
 * @param tx - Transaction of the request.
 * @param id - The store.
 * @param change - What changes.
 * @param actor - Who acts.
 * @returns The store after it, or why nothing changed.
 */
export async function updateLocation(
  tx: TxQuery,
  id: number,
  change: LocationChange,
  actor: LocationActor
): Promise<LocationView | LocationRefusal> {
  const before = (await lockLocations(tx)).find((store) => store.id === id);
  if (before === undefined) return 'LOCATION_NOT_FOUND';
  const refusal = refuseChange(before, change);
  if (refusal !== null) return refusal;
  if (before.isActive && change.isActive === false) {
    const verdict = decideDeactivation({
      web: before.isWebFulfillment,
      ...(await operationsOf(tx, id)),
    });
    if (verdict !== 'LOCATION_DEACTIVATE_OK') return verdict;
  }
  const after: LocationView = {
    ...before,
    name: change.name ?? before.name,
    isActive: change.isActive ?? before.isActive,
    isWebFulfillment: change.isWebFulfillment ?? before.isWebFulfillment,
  };
  if (after.isWebFulfillment && !before.isWebFulfillment) {
    await tx.query(
      'UPDATE store_locations SET is_web_fulfillment = 0 WHERE is_web_fulfillment = 1'
    );
  }
  await tx.query(
    'UPDATE store_locations SET name = ?, is_active = ?, is_web_fulfillment = ? WHERE id = ?',
    [after.name, after.isActive ? 1 : 0, after.isWebFulfillment ? 1 : 0, id]
  );
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'LOCATION_UPDATED',
    entityType: 'store_locations',
    entityId: String(id),
    before,
    after,
    ip: actor.ip,
  });
  return after;
}

/**
 * Whether a request names a store that does not exist or is inactive.
 *
 * @param tx - Transaction of the request.
 * @param ids - The stores named, if any.
 * @returns True when at least one cannot be given.
 */
export async function namesUnknownLocation(
  tx: TxQuery,
  ids: readonly number[] | undefined
): Promise<boolean> {
  if (ids === undefined) return false;
  const wanted = [...new Set(ids)];
  const found = await tx.query<{ id: number }>(
    'SELECT id FROM store_locations WHERE id IN (?) AND is_active = 1',
    [wanted]
  );
  return found.length !== wanted.length;
}

/**
 * The stores a person joining the staff, or changing roles, ends up with when the request may name
 * none (O5): those they already have, or the only active one.
 *
 * @param tx - Transaction of the request.
 * @param userId - The person.
 * @param asked - The stores named, if any.
 * @returns The stores to give, undefined to leave them as they are, or `LOCATION_REQUIRED` when
 *   there are several to choose from.
 */
export async function storesForStaff(
  tx: TxQuery,
  userId: string,
  asked: readonly number[] | undefined
): Promise<readonly number[] | undefined | 'LOCATION_REQUIRED'> {
  if (asked !== undefined) return asked;
  const rows = await storesOf(tx, userId);
  if (rows.some((row) => Number(row.member) === 1)) return undefined;
  const active = rows.filter((row) => Number(row.is_active) === 1);
  return active.length === 1 ? [Number(active[0].id)] : 'LOCATION_REQUIRED';
}

/**
 * Replaces the stores a person works in; naming none leaves them as they are.
 *
 * @param tx - Transaction of the request.
 * @param userId - The person.
 * @param ids - The stores, already checked with {@link namesUnknownLocation}.
 */
export async function replaceUserLocations(
  tx: TxQuery,
  userId: string,
  ids: readonly number[] | undefined
): Promise<void> {
  if (ids === undefined) return;
  await tx.query('DELETE FROM user_locations WHERE user_id = ?', [userId]);
  await tx.query('INSERT INTO user_locations (user_id, location_id) VALUES ?', [
    [...new Set(ids)].map((id) => [userId, id]),
  ]);
}
