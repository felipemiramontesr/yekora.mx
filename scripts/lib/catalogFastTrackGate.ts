/**
 * Whether a run of deploy.yml may publish the catalog alone (FC 116 T1.1): only when GitHub
 * already certified this exact commit and the API that serves it is online. Everything else, and
 * every doubt, is a full run.
 *
 * It lives with the CI scripts and never under apps/api/src: the API may not name the required
 * check (FC 107 T0.2).
 *
 * @module
 */

/** How T1.1 ends. */
export type CatalogFastTrackCode =
  | 'FAST_TRACK_ALLOWED'
  | 'FAST_TRACK_NOT_REQUESTED'
  | 'FAST_TRACK_COMMIT_UNCERTIFIED'
  | 'FAST_TRACK_API_NOT_RELEASED'
  | 'FAST_TRACK_STALE_COMMIT';

/** The four facts of T1.1, each already judged. */
export interface CatalogFastTrackFacts {
  /** E: dispatched on main with `catalog_only` and without `maintenance_window`. */
  dispatchCatalogOnly: boolean;
  /** C: the Global Certification succeeded on this commit, in a run of deploy.yml on main. */
  commitCertified: boolean;
  /** A: the App set `yekora/api-release` to success on this commit. */
  apiReleased: boolean;
  /** S: the commit is still the head of main. */
  headIsCurrent: boolean;
}

/**
 * T1.1 · CatalogFastTrackGate(E, C, A, S), judged in that order.
 *
 * @param facts - The four facts of the run.
 * @returns FAST_TRACK_ALLOWED when all four hold, otherwise the first that does not.
 */
export function decideCatalogFastTrack(
  facts: CatalogFastTrackFacts
): CatalogFastTrackCode {
  if (!facts.dispatchCatalogOnly) return 'FAST_TRACK_NOT_REQUESTED';
  if (!facts.commitCertified) return 'FAST_TRACK_COMMIT_UNCERTIFIED';
  if (!facts.apiReleased) return 'FAST_TRACK_API_NOT_RELEASED';
  if (!facts.headIsCurrent) return 'FAST_TRACK_STALE_COMMIT';
  return 'FAST_TRACK_ALLOWED';
}
