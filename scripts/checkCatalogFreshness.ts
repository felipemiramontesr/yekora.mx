/**
 * FC 091 T1.3 · Hourly freshness of the published catalog (.github/workflows/catalog-freshness.yml).
 *
 * Compares the catalog the API last published on the catalog-data branch (FC 107 F2: read by
 * scripts/fetchCatalogSnapshot.ts, T1.1 with its provenance, never from apiv1.yekora.mx) with
 * the fingerprint the live site publishes (`https://yekora.mx/catalog-hash.json`), each with up
 * to three attempts. When they differ it asks GitHub to run deploy.yml on main (the same
 * `workflow_dispatch` «Publicar cambios» uses), so the structured data search engines read is
 * never more than an hour behind the store. Fail-closed: a side that cannot be read is
 * CATALOG_UNREADABLE, never CATALOG_FRESH.
 *
 * Env: GITHUB_TOKEN (contents: read to read catalog-data, actions: write to dispatch) and
 * GITHUB_REPOSITORY, both set by Actions; FRESHNESS_SITE_URL overrides the site's origin.
 * `--dry-run` compares without dispatching.
 * Prints `[CATALOG_FRESH]` or `[CATALOG_REBUILD_DISPATCHED]` and exits 0; any other code exits 1.
 *
 * @module
 */
import { dispatchDeploy } from '../apps/api/src/services/publish';
import { SITE_ORIGIN } from '../lib/routes';
import {
  catalogFingerprint,
  driftedSkus,
  evaluateCatalogFreshness,
  parseCatalogFingerprint,
  type CatalogFingerprint,
} from '../lib/seo/catalogFreshness';
import {
  describeRead,
  fetchCatalogSnapshot,
  type SnapshotRead,
} from './fetchCatalogSnapshot';

const ATTEMPTS = 3;
const PAUSE_MS = 20_000;
const TIMEOUT_MS = 30_000;

/** What the check needs from the outside; injectable for tests. */
export interface FreshnessDeps {
  /** Reads catalog-data (fetchCatalogSnapshot with this run's token and repository). */
  readCatalog: () => Promise<SnapshotRead>;
  /** `fetch`, for the site's fingerprint. */
  fetchImpl: typeof fetch;
  /** Origin of the live site. */
  site: string;
  /** Dispatches deploy.yml; null on a dry run or without a token. */
  dispatch: (() => Promise<string>) | null;
  /** Waits a number of milliseconds between attempts. */
  sleep: (ms: number) => Promise<void>;
  /** Prints one line. */
  log: (line: string) => void;
}

/** Up to three reads, pausing between them. */
async function withRetries(
  label: string,
  read: () => Promise<CatalogFingerprint | null>,
  deps: FreshnessDeps
): Promise<CatalogFingerprint | null> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const value = await read().catch((error: unknown) => {
      deps.log(`  ${label}: ${(error as Error).message}`);
      return null;
    });
    if (value) return value;
    deps.log(`  ${label}: attempt ${attempt}/${ATTEMPTS} unreadable`);
    if (attempt < ATTEMPTS) await deps.sleep(PAUSE_MS);
  }
  return null;
}

/**
 * One run of the hourly check (FC 091 T1.3 over FC 107 T2.4).
 *
 * @param deps - catalog-data, the site, the dispatch, the pause and the log.
 * @returns The verdict of T1.3: its code and whether the run handled it.
 */
export async function checkCatalogFreshness(
  deps: FreshnessDeps
): Promise<{ code: string; handled: boolean }> {
  const live = await withRetries(
    'catalog-data',
    async () => {
      const read = await deps.readCatalog();
      deps.log(`  ${describeRead(read)}`);
      return read.code === 'SNAPSHOT_ACCEPTED'
        ? catalogFingerprint(read.snapshot.products['es-MX'])
        : null;
    },
    deps
  );
  const published = await withRetries(
    'published fingerprint',
    async () => {
      const answer = await deps.fetchImpl(
        `${deps.site}/catalog-hash.json?at=${Date.now()}`,
        { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) }
      );
      return answer.ok ? parseCatalogFingerprint(await answer.json()) : null;
    },
    deps
  );
  const readable = live !== null && published !== null;
  const drifted = readable && live.sha256 !== published.sha256;
  if (readable && drifted) {
    deps.log(`[T1.3] drifted SKUs: ${driftedSkus(published, live).join(', ')}`);
  }
  const dispatched =
    drifted && deps.dispatch !== null
      ? (await deps.dispatch()) === 'CAT_PUBLISH_REQUESTED'
      : false;
  return evaluateCatalogFreshness({
    bothSourcesReadable: readable,
    catalogDrifted: drifted,
    publishDispatched: dispatched,
  });
}

if (import.meta.main) {
  const token = process.env.GITHUB_TOKEN ?? '';
  const repository = process.env.GITHUB_REPOSITORY ?? '';
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
  const verdict = await checkCatalogFreshness({
    readCatalog: () =>
      fetchCatalogSnapshot(repository, token, { fetchImpl: fetch, sleep }),
    fetchImpl: fetch,
    site: process.env.FRESHNESS_SITE_URL ?? SITE_ORIGIN,
    dispatch:
      process.argv.includes('--dry-run') || !token || !repository
        ? null
        : () =>
            // FC 116: only the catalog changed; deploy.yml decides whether the fast lane applies.
            dispatchDeploy(token, repository, fetch, { catalogOnly: true }),
    sleep,
    log: (line) => console.log(line),
  });
  console.log(`[${verdict.code}]`);
  if (!verdict.handled) process.exit(1);
}
