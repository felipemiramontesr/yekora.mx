/**
 * The till shifts of the counter (FC 076 F1, K-79, T0.2, T1.2, T1.4, T2.3, T2.4). Each store has one
 * open shift at most (FC 127 T0.2), which the database itself enforces; the cash of a drawer is what it started with,
 * plus the cash sales of the shift, plus the cash put in, minus the cash taken out (the cash of a
 * counter return is one of those). The open shift never tells the expected cash: the count at
 * closing is blind.
 *
 * @module
 */
import type { z } from 'zod';
import type {
  cashMovementResultSchema,
  cashMovementSchema,
  closedShiftSchema,
  posShiftSchema,
} from '../../../../lib/account/posTypes';
import { recordAudit } from './audit';
import type { TxQuery } from './db';
import {
  activeLocations,
  refuseStoreOf,
  type StoreActor,
  type StoreRefusal,
} from './locations';
import {
  type CloseCode,
  decideShiftClose,
  decideWithdrawal,
  MIN_NOTES,
  SUPERVISOR_DIFF_CENTS,
  SUPERVISOR_WITHDRAWAL_CENTS,
  type WithdrawalCode,
} from './posGates';

/** Who acts: the account, its roles and permissions and where it comes from. */
export interface PosActor extends StoreActor {
  supervisor: boolean;
  ip: string | null;
}

/** The method of a cash sale (migration 020). */
const CASH_METHOD_ID = 5;

type Shift = z.infer<typeof posShiftSchema>;

/**
 * The open shift of a store, without the expected cash.
 *
 * @param db - Database port.
 * @param locationId - The store.
 * @returns The shift, or null when its till is closed.
 */
export async function currentShift(
  db: TxQuery,
  locationId: number
): Promise<Shift | null> {
  const [row] = await db.query<{
    id: number;
    cashier_user_id: string;
    opened_at: Date;
    opening_cash_mxn_cents: number | string;
  }>(
    "SELECT id, cashier_user_id, opened_at, opening_cash_mxn_cents FROM pos_shifts WHERE location_id = ? AND status = 'OPEN'",
    [locationId]
  );
  return row
    ? {
        id: Number(row.id),
        cashierUserId: row.cashier_user_id,
        openedAt: new Date(row.opened_at).toISOString(),
        openingCashMxnCents: Number(row.opening_cash_mxn_cents),
      }
    : null;
}

/**
 * T1.4 · PendingCashReturnCounted(L, S, M, B) of FC 146: the counter returns of a store (L) whose
 * cash is still in the drawer (S), of orders paid in cash at the counter (M) and not blocked (B). A
 * request in REFUNDING counts: its money leaves only in the transaction that makes it REFUNDED, and
 * that one may be refused. It answers a number and never an amount, so the count stays blind.
 *
 * Lean mirror: `PendingCashReturnCounted` in
 * `protocols/formal/146_FC_Punto_De_Venta_En_Tres_Partes_K155.lean`.
 *
 * @param db - Database port.
 * @param locationId - The store, which is the one that pays (FC 131).
 * @returns How many returns are still to be paid.
 */
export async function pendingCashReturns(
  db: TxQuery,
  locationId: number
): Promise<number> {
  const [row] = await db.query<{ pending: number | string }>(
    "SELECT COUNT(*) AS pending FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE r.location_id = ? AND r.status IN ('REQUESTED', 'PREPARED', 'REFUNDING') AND o.payment_method_id = ? AND o.blocked_at IS NULL",
    [locationId, CASH_METHOD_ID]
  );
  return Number(row.pending);
}

/**
 * Opens the shift of a store (T0.2, FC 127 T1.2): the unique key of the database refuses a second
 * open one in the same store, even when two requests arrive at once. The store is read again under
 * a lock first: a till opened in one just switched off could never be closed (FC 131 C2).
 *
 * @param tx - Transaction.
 * @param locationId - The store, already chosen for the actor.
 * @param openingCashMxnCents - The cash the drawer starts with.
 * @param actor - Who opens.
 * @returns The new shift, `POS_SHIFT_ALREADY_OPEN`, or `LOCATION_NOT_FOUND` when the store is off.
 */
export async function openShift(
  tx: TxQuery,
  locationId: number,
  openingCashMxnCents: number,
  actor: PosActor
): Promise<Shift | 'POS_SHIFT_ALREADY_OPEN' | 'LOCATION_NOT_FOUND'> {
  if ((await activeLocations(tx, [locationId])).length === 0) {
    return 'LOCATION_NOT_FOUND';
  }
  try {
    await tx.query(
      'INSERT INTO pos_shifts (location_id, cashier_user_id, opening_cash_mxn_cents) VALUES (?, ?, ?)',
      [locationId, actor.userId, openingCashMxnCents]
    );
  } catch (error) {
    if ((error as { code?: string }).code !== 'ER_DUP_ENTRY') throw error;
    return 'POS_SHIFT_ALREADY_OPEN';
  }
  const shift = (await currentShift(tx, locationId)) as Shift;
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'POS_SHIFT_OPENED',
    entityType: 'pos_shifts',
    entityId: String(shift.id),
    before: null,
    after: { openingCashMxnCents, locationId },
    ip: actor.ip,
  });
  return shift;
}

/** The columns of a shift a write locks. */
interface ShiftRow {
  id: number;
  location_id: number;
  cashier_user_id: string;
  status: string;
  opening_cash_mxn_cents: number | string;
}

/** The shift, locked for the rest of the transaction. */
async function lockShift(
  tx: TxQuery,
  id: number
): Promise<ShiftRow | undefined> {
  const [row] = await tx.query<ShiftRow>(
    'SELECT id, location_id, cashier_user_id, status, opening_cash_mxn_cents FROM pos_shifts WHERE id = ? FOR UPDATE',
    [id]
  );
  return row;
}

/**
 * The cash a drawer holds now: opening, plus cash sales, plus cash put in, minus cash taken out.
 *
 * @param tx - Transaction.
 * @param shift - The locked shift.
 * @returns MXN cents.
 */
export async function drawerCash(
  tx: TxQuery,
  shift: Pick<ShiftRow, 'id' | 'opening_cash_mxn_cents'>
): Promise<number> {
  const [sales] = await tx.query<{ cents: number | string }>(
    'SELECT COALESCE(SUM(total_mxn_cents), 0) AS cents FROM orders WHERE pos_shift_id = ? AND payment_method_id = ?',
    [shift.id, CASH_METHOD_ID]
  );
  const [moves] = await tx.query<{ cents: number | string }>(
    "SELECT COALESCE(SUM(CASE WHEN type = 'IN' THEN amount_mxn_cents ELSE -CAST(amount_mxn_cents AS SIGNED) END), 0) AS cents FROM pos_cash_movements WHERE shift_id = ?",
    [shift.id]
  );
  return (
    Number(shift.opening_cash_mxn_cents) +
    Number(sales.cents) +
    Number(moves.cents)
  );
}

/**
 * Writes a movement of cash of a shift, already authorized.
 *
 * @param tx - Transaction.
 * @param movement - Shift, type, amount, reason and the return it pays, if any.
 * @param userId - Who authorized it.
 * @returns The identifier of the movement.
 */
export async function writeMovement(
  tx: TxQuery,
  movement: {
    shiftId: number;
    type: 'IN' | 'OUT';
    amountMxnCents: number;
    reason: string;
    returnId?: number;
  },
  userId: string
): Promise<number> {
  const result = await tx.query(
    'INSERT INTO pos_cash_movements (shift_id, type, amount_mxn_cents, reason, authorized_by_user_id, return_id) VALUES (?, ?, ?, ?, ?, ?)',
    [
      movement.shiftId,
      movement.type,
      movement.amountMxnCents,
      movement.reason,
      userId,
      movement.returnId ?? null,
    ]
  );
  return (result as unknown as { insertId: number }).insertId;
}

/**
 * Puts cash in or takes it out (T1.4): a withdrawal needs the drawer to hold it, and a supervisor
 * above 2,000 MXN.
 *
 * @param tx - Transaction.
 * @param input - The movement.
 * @param actor - Who moves the cash.
 * @returns The movement recorded, or the row of T1.4 that refused it, or the refusal of the store.
 */
export async function moveCash(
  tx: TxQuery,
  input: z.infer<typeof cashMovementSchema>,
  actor: PosActor
): Promise<
  | z.infer<typeof cashMovementResultSchema>
  | Exclude<WithdrawalCode, 'WITHDRAWAL_PERMITTED'>
  | StoreRefusal
> {
  const shift = await lockShift(tx, input.shiftId);
  const outside = await refuseStoreOf(tx, actor, shift);
  if (outside !== null) return outside;
  const open = shift?.status === 'OPEN';
  const isOut = input.type === 'OUT';
  const funds =
    !isOut || !open || input.amountMxnCents <= (await drawerCash(tx, shift));
  const decision = decideWithdrawal({
    allowed: true,
    open,
    funds,
    withinLimit:
      !isOut ||
      actor.supervisor ||
      input.amountMxnCents <= SUPERVISOR_WITHDRAWAL_CENTS,
  });
  if (decision !== 'WITHDRAWAL_PERMITTED') return decision;
  const id = await writeMovement(tx, input, actor.userId);
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'POS_CASH_MOVED',
    entityType: 'pos_shifts',
    entityId: String(input.shiftId),
    before: null,
    after: { type: input.type, amountMxnCents: input.amountMxnCents },
    ip: actor.ip,
  });
  return {
    id,
    shiftId: input.shiftId,
    type: input.type,
    amountMxnCents: input.amountMxnCents,
  };
}

/**
 * Closes a shift with a blind count (T1.2): a difference needs a note of at least ten characters,
 * and above 100 MXN a supervisor. Only who opened the shift, or a supervisor, closes it.
 *
 * @param tx - Transaction.
 * @param id - The shift.
 * @param input - The cash counted and the notes.
 * @param actor - Who closes.
 * @param now - Current time.
 * @returns The count against what was expected, or the row of T1.2 that refused it, or the
 *   refusal of the store.
 */
export async function closeShift(
  tx: TxQuery,
  id: number,
  input: { countedCashMxnCents: number; notes?: string },
  actor: PosActor,
  now: Date
): Promise<
  | z.infer<typeof closedShiftSchema>
  | Exclude<CloseCode, 'SHIFT_CLOSED_SUCCESS'>
  | StoreRefusal
> {
  const shift = await lockShift(tx, id);
  if (shift === undefined) return 'SHIFT_NOT_OPEN_REJECT';
  const outside = await refuseStoreOf(tx, actor, shift);
  if (outside !== null) return outside;
  const expected = await drawerCash(tx, shift);
  const difference = input.countedCashMxnCents - expected;
  const notes = input.notes ?? '';
  const decision = decideShiftClose({
    allowed: actor.supervisor || shift.cashier_user_id === actor.userId,
    open: shift.status === 'OPEN',
    matches: difference === 0,
    notes: notes.length >= MIN_NOTES,
    withinLimit:
      actor.supervisor || Math.abs(difference) <= SUPERVISOR_DIFF_CENTS,
  });
  if (decision !== 'SHIFT_CLOSED_SUCCESS') return decision;
  await tx.query(
    "UPDATE pos_shifts SET status = 'CLOSED', closed_at = ?, expected_cash_mxn_cents = ?, counted_cash_mxn_cents = ?, cash_difference_mxn_cents = ?, closed_by_user_id = ?, notes = ? WHERE id = ?",
    [
      now,
      expected,
      input.countedCashMxnCents,
      difference,
      actor.userId,
      notes === '' ? null : notes,
      id,
    ]
  );
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'POS_SHIFT_CLOSED',
    entityType: 'pos_shifts',
    entityId: String(id),
    before: null,
    after: { differenceMxnCents: difference },
    ip: actor.ip,
  });
  return {
    id,
    expectedCashMxnCents: expected,
    countedCashMxnCents: input.countedCashMxnCents,
    differenceMxnCents: difference,
  };
}
