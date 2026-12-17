/**
 * The truth tables of FC 107 that decide what the API may tell GitHub: T1.2 (the catalog
 * snapshot on catalog-data) and T1.3 (the commit status `yekora/api-release`). Pure functions,
 * kept apart from the calls in publish.ts as the other gates of the API are.
 *
 * @module
 */

/** The commit status the API sets on the commit it serves (T1.3 X); never another. */
export const API_RELEASE_CONTEXT = 'yekora/api-release';

/** T1.2 effects. */
type SnapshotPushEffect =
  'SNAPSHOT_PUSH_EXECUTE' | 'SNAPSHOT_UNCHANGED' | 'SNAPSHOT_PUSH_UNAVAILABLE';

/** T1.3 effects. */
export type ReleaseStatusEffect =
  | 'STATUS_POST_SUCCESS'
  | 'STATUS_CONTEXT_OR_TOKEN_FORBIDDEN'
  | 'STATUS_PREREQ_NOT_READY'
  | 'STATUS_INVALID_SHA';

/** What the API knows when it may set `yekora/api-release`. */
export interface ReleaseStatusInput {
  /** The commit the API serves (the bundle's stamp). */
  gitSha: string;
  /** Whether MariaDB answered. */
  dbConnected: boolean;
  /** Whether C1 resolved as SNAPSHOT_PUSHED or SNAPSHOT_UNCHANGED first. */
  snapshotSynced: boolean;
  /** The context to set; only {@link API_RELEASE_CONTEXT} passes. */
  context: string;
}

/**
 * T1.2 · CatalogSnapshotPushGate(A, D): write only with the App and only when the catalog changed.
 *
 * @param configured - A: the App and the repository are configured.
 * @param changed - D: the stored hash differs from this catalog's (or there is none).
 * @returns The effect of the row.
 */
export function decideSnapshotPush(
  configured: boolean,
  changed: boolean
): SnapshotPushEffect {
  if (!configured) return 'SNAPSHOT_PUSH_UNAVAILABLE';
  return changed ? 'SNAPSHOT_PUSH_EXECUTE' : 'SNAPSHOT_UNCHANGED';
}

/**
 * T1.3 · ApiReleaseStatusEmitGate(S, B, X).
 *
 * @param input - The commit, the database, C1 and the context.
 * @param configured - Whether the App and the repository are configured (part of X).
 * @returns The effect of the row.
 */
export function decideReleaseStatusEmit(
  input: ReleaseStatusInput,
  configured: boolean
): ReleaseStatusEffect {
  if (!/^[0-9a-f]{40}$/.test(input.gitSha)) return 'STATUS_INVALID_SHA';
  if (!(input.dbConnected && input.snapshotSynced)) {
    return 'STATUS_PREREQ_NOT_READY';
  }
  if (!configured || input.context !== API_RELEASE_CONTEXT) {
    return 'STATUS_CONTEXT_OR_TOKEN_FORBIDDEN';
  }
  return 'STATUS_POST_SUCCESS';
}
