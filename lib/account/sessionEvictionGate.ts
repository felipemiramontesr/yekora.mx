/**
 * The gate of the account area when the API refuses a request of the session (FC 101 T1.2): a
 * session that ended while the person used the page puts them out with a notice; one that only
 * a previous visit left behind is cleared in silence; any other refusal keeps what is open.
 *
 * @module
 */

/** What the area does with a refusal (FC 101 T1.2). */
type SessionEvictionCode =
  | 'SESSION_EVICTED_WITH_NOTICE'
  | 'SIGNIN_QUIET_REDIRECT'
  | 'SESSION_KEEP_CURRENT';

/**
 * Decides what a refusal does to the area (FC 101 T1.2), judged in order.
 *
 * @param expired - E: the API said `SESSION_INVALID_OR_EXPIRED`; a permission denied, the
 *   maintenance window or the network are not that.
 * @param signedIn - S: this tab had a session the API confirmed (`stage.kind === 'signedIn'`); a
 *   hint or a cache from an earlier visit is not one.
 * @returns `SESSION_EVICTED_WITH_NOTICE` when E ∧ S, otherwise the quiet way or nothing.
 */
export function decideSessionEviction(
  expired: boolean,
  signedIn: boolean
): SessionEvictionCode {
  if (!expired) return 'SESSION_KEEP_CURRENT';
  return signedIn ? 'SESSION_EVICTED_WITH_NOTICE' : 'SIGNIN_QUIET_REDIRECT';
}

/** How long a confirmed session is trusted before a return to the tab asks the API again. */
export const SESSION_RECHECK_MS = 60_000;
