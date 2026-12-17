/**
 * FC 091 T1.3 · Hourly freshness of the published catalog (.github/workflows/catalog-freshness.yml).
 *
 * Reads the live catalog from the API and the fingerprint the site publishes
 * (`/catalog-hash.json`), each with up to three attempts. When they differ it asks GitHub to run
 * deploy.yml on main (the same `workflow_dispatch` «Publicar cambios» uses), so the structured
 * data search engines read is never more than an hour behind the store. Fail-closed: a side
 * that cannot be read is CATALOG_UNREADABLE, never CATALOG_FRESH.
 *
 * Env: GITHUB_TOKEN (Actions: write) and GITHUB_REPOSITORY (set by Actions) to dispatch; CATALOG_API_URL and FRESHNESS_SITE_URL override the
 * production origins. `--dry-run` compares without dispatching.
 * Prints `[CATALOG_FRESH]` or `[CATALOG_REBUILD_DISPATCHED]` and exits 0; any other code exits 1.
 *
 * @module
 */
import { dispatchDeploy } from '../apps/api/src/services/publish';
import { fetchCatalog } from '../lib/api/catalogClient';
import { SITE_ORIGIN } from '../lib/routes';
import {
  catalogFingerprint,
  driftedSkus,
  evaluateCatalogFreshness,
  parseCatalogFingerprint,
  type CatalogFingerprint,
} from '../lib/seo/catalogFreshness';

const API = process.env.CATALOG_API_URL ?? 'https://apiv1.yekora.mx';
const SITE = process.env.FRESHNESS_SITE_URL ?? SITE_ORIGIN;
const TOKEN = process.env.GITHUB_TOKEN;
const REPOSITORY = process.env.GITHUB_REPOSITORY;
const DRY_RUN = process.argv.includes('--dry-run');
const ATTEMPTS = 3;
const PAUSE_MS = 20_000;
const TIMEOUT_MS = 30_000;

/** Up to three reads, pausing between them (Hostinger can be slow to answer). */
async function withRetries(
  label: string,
  read: () => Promise<CatalogFingerprint | null>
): Promise<CatalogFingerprint | null> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const value = await read().catch((error: unknown) => {
      console.log(`  ${label}: ${String(error)}`);
      return null;
    });
    if (value) return value;
    console.log(`  ${label}: attempt ${attempt}/${ATTEMPTS} unreadable`);
    if (attempt < ATTEMPTS)
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
  return null;
}

const live = await withRetries('live API', async () =>
  catalogFingerprint((await fetchCatalog(API, 'es-MX')).products)
);
const published = await withRetries('published fingerprint', async () => {
  const answer = await fetch(`${SITE}/catalog-hash.json?at=${Date.now()}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return answer.ok ? parseCatalogFingerprint(await answer.json()) : null;
});

const readable = live !== null && published !== null;
const drifted = readable && live.sha256 !== published.sha256;
if (readable && drifted) {
  console.log(
    `[T1.3] drifted SKUs: ${driftedSkus(published, live).join(', ')}`
  );
}
const dispatched =
  drifted && !DRY_RUN && TOKEN !== undefined && REPOSITORY !== undefined
    ? (await dispatchDeploy(TOKEN, REPOSITORY)) === 'CAT_PUBLISH_REQUESTED'
    : false;
const verdict = evaluateCatalogFreshness({
  bothSourcesReadable: readable,
  catalogDrifted: drifted,
  publishDispatched: dispatched,
});
console.log(`[${verdict.code}]`);
if (!verdict.handled) process.exit(1);
