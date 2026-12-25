/**
 * The gates of the stores (FC 127, K-132; FC 131, K-136): pure functions, one per truth table of the contract, so
 * every row is proved without a database.
 *
 * @module
 */

/** Why a person cannot act on a store. */
type AccessRefusal = 'LOCATION_NOT_FOUND' | 'LOCATION_ACCESS_FORBIDDEN';

/**
 * StaffLocationAccessAllowed(A, O, M) = A ∧ (O ∨ M) (T1.3).
 *
 * @param gate - A: the store exists and is active; O (as `sovereign`): the session is of the owner
 *   or an administrator; M (as `member`): the person works in that store.
 * @returns The effect of the row.
 */
export function decideLocationAccess(gate: {
  active: boolean;
  sovereign: boolean;
  member: boolean;
}): 'LOCATION_ACCESS_ALLOWED' | AccessRefusal {
  if (!gate.active) return 'LOCATION_NOT_FOUND';
  return gate.sovereign || gate.member
    ? 'LOCATION_ACCESS_ALLOWED'
    : 'LOCATION_ACCESS_FORBIDDEN';
}

/**
 * LocationResolutionAllowed(P, V, S) = (P ∧ V) ∨ (¬P ∧ S) (T1.4). A store that was named and is
 * not valid is refused: it is never replaced by the only one the person has.
 *
 * @param gate - P (as `present`): the request names a store; V (as `valid`): that store passes
 *   {@link decideLocationAccess}; S (as `single`): the person reaches exactly one active store.
 * @returns The effect of the row.
 */
export function resolveLocation(gate: {
  present: boolean;
  valid: boolean;
  single: boolean;
}):
  | 'LOCATION_RESOLVED_EXPLICIT'
  | 'LOCATION_RESOLVED_SINGLE'
  | 'LOCATION_INVALID_OR_FORBIDDEN'
  | 'LOCATION_REQUIRED' {
  if (gate.present) {
    return gate.valid
      ? 'LOCATION_RESOLVED_EXPLICIT'
      : 'LOCATION_INVALID_OR_FORBIDDEN';
  }
  return gate.single ? 'LOCATION_RESOLVED_SINGLE' : 'LOCATION_REQUIRED';
}

/**
 * CrossStoreReturnConfirmAllowed(M, O, R, F) = F ∧ ((M ∧ O) ∨ (¬M ∧ R)) (FC 131 T1.4). A charge of
 * a terminal only goes back on that terminal, so in the store that made it; everything else is
 * paid by the store that took the merchandise back.
 *
 * @param gate - M (as `terminal`): the refund goes on the terminal; O (as `reachesOrigin`): the
 *   person works in the store that charged the sale; R (as `reachesReceiver`): they work in the
 *   store that received the return; F (as `anotherPerson`): someone else prepared it.
 * @returns The effect of the row: where it fails, the store first and the second person after.
 */
export function decideCrossStoreConfirmation(gate: {
  terminal: boolean;
  reachesOrigin: boolean;
  reachesReceiver: boolean;
  anotherPerson: boolean;
}):
  | 'CROSS_RETURN_CONFIRM_OK'
  | 'LOCATION_ACCESS_FORBIDDEN'
  | 'DUAL_CONTROL_VIOLATION_REJECT' {
  const reaches = gate.terminal ? gate.reachesOrigin : gate.reachesReceiver;
  if (!reaches) return 'LOCATION_ACCESS_FORBIDDEN';
  return gate.anotherPerson
    ? 'CROSS_RETURN_CONFIRM_OK'
    : 'DUAL_CONTROL_VIOLATION_REJECT';
}

/**
 * LocationDeactivateAllowed(W, H, T, P) = ¬W ∧ ¬H ∧ ¬T ∧ ¬P (FC 131 T1.5). Nobody reaches an
 * inactive store, so what is still open in one could never be finished.
 *
 * @param gate - W (as `web`): the online store sells from it; H (as `openTill`): its till is open;
 *   T (as `inTransit`): a transfer that leaves or reaches it is on its way; P (as `pending`): it
 *   has orders not delivered yet, or returns not finished that it received or charged.
 * @returns The effect of the row.
 */
export function decideDeactivation(gate: {
  web: boolean;
  openTill: boolean;
  inTransit: boolean;
  pending: boolean;
}):
  | 'LOCATION_DEACTIVATE_OK'
  | 'WEB_FULFILLMENT_LOCATION_REQUIRED'
  | 'LOCATION_HAS_ACTIVE_OPERATIONS' {
  if (gate.web) return 'WEB_FULFILLMENT_LOCATION_REQUIRED';
  return gate.openTill || gate.inTransit || gate.pending
    ? 'LOCATION_HAS_ACTIVE_OPERATIONS'
    : 'LOCATION_DEACTIVATE_OK';
}
