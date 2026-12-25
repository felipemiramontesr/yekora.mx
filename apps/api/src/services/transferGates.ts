/**
 * The gates of the transfers between stores (FC 131, K-136): pure functions, one per truth table
 * of the contract, so every row is proved without a database. Where the table says «refused», the
 * gate names the first condition that fails, in the order it is judged.
 *
 * @module
 */

/** The transfer is not in the stage the step needs, or changed meanwhile. */
type StageRefusal = 'TRANSFER_STATUS_CONFLICT';

/** Why the units counted on receiving cannot be recorded (T1.2 Q). */
export type ReceptionFault =
  | 'TRANSFER_QUANTITY_INVALID'
  | 'TRANSFER_NOTE_REQUIRED'
  | 'INV_STOCK_CAP_EXCEEDED';

/**
 * TransferDispatchAllowed(S, D, A, V) = S ∧ D ∧ A ∧ V (T1.1).
 *
 * @param gate - S (as `requested`): it was asked for and nothing else happened; D (as
 *   `storesActive`): the two stores, always different, are active; A (as `reachesOrigin`): the
 *   person works at the origin; V (as `available`): the origin has every unit free of reservations.
 * @returns The effect of the row.
 */
export function decideDispatch(gate: {
  requested: boolean;
  storesActive: boolean;
  reachesOrigin: boolean;
  available: boolean;
}):
  | 'TRANSFER_DISPATCH_OK'
  | StageRefusal
  | 'TRANSFER_LOCATION_INACTIVE'
  | 'LOCATION_ACCESS_FORBIDDEN'
  | 'TRANSFER_STOCK_INSUFFICIENT' {
  if (!gate.requested) return 'TRANSFER_STATUS_CONFLICT';
  if (!gate.storesActive) return 'TRANSFER_LOCATION_INACTIVE';
  if (!gate.reachesOrigin) return 'LOCATION_ACCESS_FORBIDDEN';
  return gate.available
    ? 'TRANSFER_DISPATCH_OK'
    : 'TRANSFER_STOCK_INSUFFICIENT';
}

/**
 * TransferReceiveAllowed(T, R, F, Q) = T ∧ R ∧ F ∧ Q (T1.2).
 *
 * @param gate - T (as `inTransit`): it was sent and not received; R (as `reachesDestination`): the
 *   person works at the destination; F (as `anotherPerson`): someone else sent it; Q (as `fault`):
 *   null when the units counted can be recorded, or what is wrong with them.
 * @returns The effect of the row.
 */
export function decideReception(gate: {
  inTransit: boolean;
  reachesDestination: boolean;
  anotherPerson: boolean;
  fault: ReceptionFault | null;
}):
  | 'TRANSFER_RECEIVE_OK'
  | StageRefusal
  | 'LOCATION_ACCESS_FORBIDDEN'
  | 'TRANSFER_FOUR_EYES_REQUIRED'
  | ReceptionFault {
  if (!gate.inTransit) return 'TRANSFER_STATUS_CONFLICT';
  if (!gate.reachesDestination) return 'LOCATION_ACCESS_FORBIDDEN';
  if (!gate.anotherPerson) return 'TRANSFER_FOUR_EYES_REQUIRED';
  return gate.fault ?? 'TRANSFER_RECEIVE_OK';
}

/**
 * TransferCancelAllowed(S, A) = S ∧ A (T1.3). What was sent is never cancelled: its units are
 * already on the way.
 *
 * @param gate - S (as `requested`): it was asked for and not sent; A (as `reachesEither`): the
 *   person works at one of its two stores.
 * @returns The effect of the row.
 */
export function decideCancellation(gate: {
  requested: boolean;
  reachesEither: boolean;
}): 'TRANSFER_CANCEL_OK' | StageRefusal | 'TRANSFER_NOT_FOUND' {
  // Whoever works at neither store does not see the transfer, so for them there is none.
  if (!gate.reachesEither) return 'TRANSFER_NOT_FOUND';
  return gate.requested ? 'TRANSFER_CANCEL_OK' : 'TRANSFER_STATUS_CONFLICT';
}
