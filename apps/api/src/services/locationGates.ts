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
