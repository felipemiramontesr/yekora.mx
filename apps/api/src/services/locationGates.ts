/**
 * The gates of the stores (FC 127, K-132): pure functions, one per truth table of the contract, so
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
