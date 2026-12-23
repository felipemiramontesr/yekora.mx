/**
 * The stores (FC 127, K-132): who may see each one and how they are created and edited. Nothing
 * here names a store by its number: the web warehouse is the row marked `is_web_fulfillment`, and
 * the rest are found by their id.
 *
 * - Who reaches a store is decided by the gate of T1.3 (locationGates.ts).
 * - MariaDB refuses two web warehouses. Zero is refused here, under a lock on every store, because
 *   no constraint can ask for at least one row.
 * - In block 4A a new store is born inactive and cannot be switched on: the panel has no way to
 *   choose a store until 4B, so a second active one would leave the owner without the till and
 *   the inventory (O4, P7).
 *
 * @module
 */
import type {
  LocationChange,
  LocationView,
} from '../../../../lib/account/locationTypes';
import { recordAudit } from './audit';
import type { TxQuery } from './db';
import { decideLocationAccess } from './locationGates';

/** Why a store was not created or changed. */
export type LocationRefusal =
  | 'LOCATION_NOT_FOUND'
  | 'LOCATION_CODE_TAKEN'
  | 'LOCATION_ACTIVATION_DEFERRED_4B'
  | 'WEB_LOCATION_INACTIVE'
  | 'WEB_FULFILLMENT_LOCATION_REQUIRED';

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
  const rows = await db.query<LocationRow & { member: number }>(
    'SELECT l.id, l.code, l.name, l.is_web_fulfillment, l.is_active, EXISTS (SELECT 1 FROM user_locations ul WHERE ul.location_id = l.id AND ul.user_id = ?) AS member FROM store_locations l ORDER BY l.id',
    [actor.userId]
  );
  const sovereign = isSovereign(actor.roles);
  return rows
    .filter(
      (row) =>
        sovereign ||
        decideLocationAccess({
          active: Number(row.is_active) === 1,
          sovereign,
          member: Number(row.member) === 1,
        }) === 'LOCATION_ACCESS_ALLOWED'
    )
    .map(viewOf);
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
  if (change.isActive === true && !store.isActive) {
    return 'LOCATION_ACTIVATION_DEFERRED_4B';
  }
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
 * Renames a store, switches it off or makes it the web warehouse. The mark moves in one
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
 * Whether a request names a store that does not exist or is inactive. It reads nothing when the
 * request names none, so the accounts keep working before migration 039 (O1).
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
