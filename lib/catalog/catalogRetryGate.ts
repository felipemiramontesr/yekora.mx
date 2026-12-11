/**
 * The gate of each attempt to read the catalog while the site builds (FC 101 T1.1): a sleeping
 * API on Hostinger may take longer than one request to wake up, so a passing failure is tried
 * again within a small budget, and anything else stops the build at once.
 *
 * @module
 */

/** How one failed attempt ends (FC 101 T1.1). */
type CatalogAttemptCode =
  | 'CATALOG_RETRY_WAIT'
  | 'CATALOG_RETRIES_EXHAUSTED'
  | 'CATALOG_FAIL_FAST'
  | 'CATALOG_ORIGIN_FORBIDDEN';

/** Attempts of one request in all, the first included. */
export const CATALOG_MAX_ATTEMPTS = 4;

/** The waits before the second, third and fourth attempts. */
export const CATALOG_WAITS_MS = [2_000, 4_000, 8_000] as const;

/**
 * Decides what follows a failed attempt (FC 101 T1.1), judged in order.
 *
 * @param allowed - B: the origin passes `isAllowedApiBase`.
 * @param transient - R: the failure may pass by itself (a timeout, the network, 502/503/504 or a
 *   `/health` that is not ready); a 4xx or an answer outside the contract never does.
 * @param attemptsLeft - T: another attempt fits in {@link CATALOG_MAX_ATTEMPTS}.
 * @returns `CATALOG_RETRY_WAIT` when B ∧ R ∧ T, otherwise why the build stops.
 */
export function decideCatalogAttempt(
  allowed: boolean,
  transient: boolean,
  attemptsLeft: boolean
): CatalogAttemptCode {
  if (!allowed) return 'CATALOG_ORIGIN_FORBIDDEN';
  if (!transient) return 'CATALOG_FAIL_FAST';
  if (!attemptsLeft) return 'CATALOG_RETRIES_EXHAUSTED';
  return 'CATALOG_RETRY_WAIT';
}
