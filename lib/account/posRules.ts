/**
 * What the point of sale shows and lets through (FC 146): the sale and the drawer are two
 * permissions, closing the till asks to read the notice of the cash returns still pending, and one
 * request at a time leaves the screen. The API decides every operation again; these gates only keep
 * the screen from offering what it would refuse.
 *
 * Lean mirror: `protocols/formal/146_FC_Punto_De_Venta_En_Tres_Partes_K155.lean`.
 *
 * @module
 */

/**
 * T1.1 · PosSellViewVisible(P, H, O): the sale shows to whoever sells. Someone who also handles the
 * till opens it first; someone who only sells cannot know whether it is open, so the sale shows and
 * the API answers.
 *
 * @param canSell - P, the session holds `pos:sell`.
 * @param canShift - H, the session holds `pos:shift`.
 * @param open - O, the till of the store is open.
 * @returns `P ∧ (¬H ∨ O)`.
 */
export function isPosSellViewVisible(
  canSell: boolean,
  canShift: boolean,
  open: boolean
): boolean {
  return canSell && (!canShift || open);
}

/**
 * T1.2 · PosShiftTabsVisible(H, O): the cash and the closing show only with an open till, and only
 * to whoever handles it.
 *
 * @param canShift - H, the session holds `pos:shift`.
 * @param open - O, the till of the store is open.
 * @returns `H ∧ O`.
 */
export function arePosShiftTabsVisible(
  canShift: boolean,
  open: boolean
): boolean {
  return canShift && open;
}

/**
 * T1.3 · CloseTillSubmitAllowed(C, R, A): the closing goes out with a valid count and, when cash
 * returns are pending, once the cashier accepted the notice. It informs; it never forbids closing.
 *
 * @param counted - C, the amount counted is valid.
 * @param pending - R, there are cash returns still to be paid.
 * @param accepted - A, the box of the notice is ticked.
 * @returns `C ∧ (¬R ∨ A)`.
 */
export function isCloseTillSubmitAllowed(
  counted: boolean,
  pending: boolean,
  accepted: boolean
): boolean {
  return counted && (!pending || accepted);
}

/**
 * T1.5 · PosSubmitAllowed(V, B): one request at a time among the sale, the cash and the closing.
 * Each write carries a new `Idempotency-Key`, so the API cannot tell a second tap from a second
 * sale: the screen must not send it.
 *
 * @param valid - V, the part passed its own checks.
 * @param busy - B, a request of any part is on its way.
 * @returns `V ∧ ¬B`.
 */
export function isPosSubmitAllowed(valid: boolean, busy: boolean): boolean {
  return valid && !busy;
}
