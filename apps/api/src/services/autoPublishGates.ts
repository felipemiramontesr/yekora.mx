/**
 * The pure rules of the automatic publication of the catalog (FC 130 T1.1 to T1.4): when an edit
 * is ready to go out, when a publication may be sent, and when a catalog that failed may be tried
 * again. No clock, database or network here: autoPublish.ts brings the facts.
 *
 * The Lean proof of the four tables is protocols/formal/130_FC_Publicacion_Automatica_Catalogo_K135.lean.
 *
 * @module
 */

/** Quiet time after the last edit before the batch goes out: 2 minutes. */
const EDITORIAL_DEBOUNCE_MS = 120_000;

/** The longest a batch waits since its first edit while someone keeps editing: 10 minutes. */
const EDITORIAL_MAX_WAIT_MS = 600_000;

/** The least time between a publication and the next automatic one: 10 minutes. */
const AUTO_PUBLISH_COOLDOWN_MS = 600_000;

/** How long a process may hold the publication; past it, a dead process no longer blocks. */
export const IN_FLIGHT_LEASE_MS = 180_000;

/** How often the editorial batch is looked at. */
export const AUTO_PUBLISH_POLL_MS = 30_000;

/** The wait after a failure that has no catalog to blame (GitHub or MariaDB did not answer). */
export const HASHLESS_RETRY_BACKOFF_MS = 600_000;

/** How many times in a row one catalog may fail before it is left alone. */
const MAX_AUTO_PUBLISH_FAILURES = 3;

/** The wait after the first and after the second failure of one catalog; the third has none. */
const FAILURE_BACKOFF_MS: readonly number[] = [120_000, 600_000];

/** The writes that change what only a build shows; a photo not yet in a gallery does not. */
const EDITORIAL_ROUTE =
  /^\/v1\/admin\/catalog\/(?:brands|facet-groups|facet-values|products)(?:[/?]|$)/;

/**
 * T1.2 E: whether an answered request changed the texts, photos or products of the catalog. Sales,
 * payments, stock, prices and reviews are never editorial: the store shows them live (FC 128).
 *
 * @param method - HTTP method.
 * @param url - Path of the request, with its query if any.
 * @param status - Status of the answer.
 */
export function isEditorialWrite(
  method: string,
  url: string,
  status: number
): boolean {
  return method !== 'GET' && status < 300 && EDITORIAL_ROUTE.test(url);
}

/** Whether `ms` have passed since a moment. */
const elapsed = (since: Date, ms: number, now: Date) =>
  now.getTime() >= since.getTime() + ms;

/**
 * T1.2 D: 2 minutes without edits, or 10 since the first one.
 *
 * @param pendingSince - The first edit of the batch.
 * @param lastEditAt - The last one.
 * @param now - The moment to judge.
 */
export function editorialWindowElapsed(
  pendingSince: Date,
  lastEditAt: Date | null,
  now: Date
): boolean {
  return (
    (lastEditAt !== null && elapsed(lastEditAt, EDITORIAL_DEBOUNCE_MS, now)) ||
    elapsed(pendingSince, EDITORIAL_MAX_WAIT_MS, now)
  );
}

/**
 * T1.1 C: whether the last publication, automatic or not, is 10 minutes old.
 *
 * @param lastDispatchedAt - When it was sent; null when none was.
 * @param now - The moment to judge.
 */
export function cooledDown(lastDispatchedAt: Date | null, now: Date): boolean {
  return (
    lastDispatchedAt === null ||
    elapsed(lastDispatchedAt, AUTO_PUBLISH_COOLDOWN_MS, now)
  );
}

/** The inputs of T1.1. */
interface AutoPublishFacts {
  /** H: the catalog differs from the one published or on its way. */
  hashChanged: boolean;
  /** C: {@link cooledDown}. */
  cooledDown: boolean;
  /** I: no other process is publishing and GitHub has no run under way. */
  idle: boolean;
  /** F: T1.4 permits this catalog. */
  retryPermitted: boolean;
}

/**
 * T1.1 · AutoPublishDispatchAllowed ⟺ ((H ∧ C) ∧ I) ∧ F.
 *
 * @param facts - H, C, I and F.
 * @returns The effect of the row.
 */
export function decideAutoPublish(
  facts: AutoPublishFacts
): 'AUTO_PUBLISH_DISPATCH' | 'AUTO_PUBLISH_SKIP' {
  return facts.hashChanged &&
    facts.cooledDown &&
    facts.idle &&
    facts.retryPermitted
    ? 'AUTO_PUBLISH_DISPATCH'
    : 'AUTO_PUBLISH_SKIP';
}

/** The inputs of T1.2. */
interface EditorialBatchFacts {
  /** E: {@link isEditorialWrite}. */
  editorial: boolean;
  /** P: an edit waits. */
  pending: boolean;
  /** D: {@link editorialWindowElapsed}. */
  windowElapsed: boolean;
}

/**
 * T1.2 · EditorialDebounceReady ⟺ (E ∧ P) ∧ D.
 *
 * @param facts - E, P and D.
 * @returns The effect of the row.
 */
export function decideEditorialBatch(
  facts: EditorialBatchFacts
): 'EDITORIAL_BATCH_READY' | 'EDITORIAL_BATCH_WAIT' {
  return facts.editorial && facts.pending && facts.windowElapsed
    ? 'EDITORIAL_BATCH_READY'
    : 'EDITORIAL_BATCH_WAIT';
}

/**
 * T1.3 · ManualPublishAllowed ⟺ G ∧ R. The button never looks at the cooldown nor at the failures
 * of the automatic publication.
 *
 * @param configured - G: there is a way to GitHub.
 * @param withinRate - R: the request is within 3 every 10 minutes.
 * @returns The effect of the row.
 */
export function decideManualPublish(
  configured: boolean,
  withinRate: boolean
): 'MANUAL_PUBLISH_DISPATCH' | 'MANUAL_PUBLISH_BLOCKED' {
  return configured && withinRate
    ? 'MANUAL_PUBLISH_DISPATCH'
    : 'MANUAL_PUBLISH_BLOCKED';
}

/** The failures in a row of one catalog. */
export interface FailureState {
  /** The catalog that failed; null without failures. */
  failedHash: string | null;
  /** How many times in a row, up to 3. */
  failureCount: number;
  /** From when it may be tried again; null when it may not, or nothing failed. */
  nextRetryAt: Date | null;
}

/**
 * T1.4 · FailureRetryPermitted ⟺ ¬S ∨ (U ∧ B).
 *
 * @param state - The failures so far.
 * @param hash - The catalog about to be sent.
 * @param now - The moment to judge.
 * @returns The effect of the row: a catalog other than the one that failed is always allowed.
 */
export function decideFailureRetry(
  state: FailureState,
  hash: string,
  now: Date
): 'FAILURE_GUARD_ALLOW' | 'FAILURE_GUARD_HALT' {
  const sameHash = state.failedHash === hash;
  const attemptsLeft = state.failureCount < MAX_AUTO_PUBLISH_FAILURES;
  const waited = state.nextRetryAt !== null && now >= state.nextRetryAt;
  return !sameHash || (attemptsLeft && waited)
    ? 'FAILURE_GUARD_ALLOW'
    : 'FAILURE_GUARD_HALT';
}

/**
 * Whether a catalog used up its attempts: only a new edit or the button publish it.
 *
 * @param state - The failures so far.
 * @param hash - The catalog in question.
 */
export function failuresExhausted(state: FailureState, hash: string): boolean {
  return (
    state.failedHash === hash && state.failureCount >= MAX_AUTO_PUBLISH_FAILURES
  );
}

/**
 * The failures after one more: 1, 2, 3 for the same catalog, 1 again for another (T2.3).
 *
 * @param state - The failures so far.
 * @param hash - The catalog that failed.
 * @param now - When it failed.
 */
export function afterFailure(
  state: FailureState,
  hash: string,
  now: Date
): FailureState & { failedHash: string } {
  const failureCount =
    state.failedHash === hash
      ? Math.min(state.failureCount + 1, MAX_AUTO_PUBLISH_FAILURES)
      : 1;
  const wait = FAILURE_BACKOFF_MS[failureCount - 1];
  return {
    failedHash: hash,
    failureCount,
    nextRetryAt: wait === undefined ? null : new Date(now.getTime() + wait),
  };
}
