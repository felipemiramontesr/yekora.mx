/**
 * Prepares the catalog snapshot before `next build` (FC 008 F3). Three sources, one at a time:
 *
 * - `CATALOG_API_URL` — reads both languages from the API (deploy, from F5; local API in dev);
 * - `CATALOG_FIXTURE` — copies a validated fixture (E2E job only; the deploy job fails if a
 *   fixture product ever reaches out/);
 * - neither — an empty catalog: the site shows «Próximamente» (production until K-07).
 *
 * Any failure exits 1, so the build stops and the deployed site stays as it was: never a
 * partial catalog. FC 104 T2.2: only when the attempts ran out on the network
 * (`CATALOG_NET_EXHAUSTED`) it also leaves `$RUNNER_TEMP/apiv1-failure.json`, so the companion
 * workflow may re-run the job on another runner; a 4xx, a payload outside the contract or a
 * forbidden origin never does. FC 104 F1 (T1.3): reading apiv1.yekora.mx, the requests take the
 * origin road when the `APIV1_ORIGIN_IP` secret allows it, and the CDN otherwise. FC 105 F0
 * (T1.2): from the same snapshot it writes the index of thumbnails, `public/catalog/thumbs.json`,
 * which the site serves so any screen can show a product's photo without asking the API. FC 105
 * F3b: a build of the fixture also publishes the fixture's photos (`scripts/lib/fixtureMedia.ts`).
 * CLI: `bun scripts/buildCatalog.ts` (run by `bun run build`).
 *
 * @module
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  CatalogNetExhausted,
  fetchCatalog,
  isAllowedApiBase,
  type RetryOptions,
  warmCatalogApi,
} from '@/lib/api/catalogClient';
import {
  EMPTY_SNAPSHOT,
  parseSnapshot,
  SNAPSHOT_FILE,
  snapshotFrom,
  type CatalogSnapshot,
} from '@/lib/catalog/snapshot';
import { buildThumbIndex, THUMBS_URL } from '@/lib/catalog/thumbIndex';
import { writeNetFailure } from './lib/apiHealthPoll';
import { publishFixtureMedia } from './lib/fixtureMedia';
import { originFetch } from './lib/originFetch';

/** Where the index of thumbnails is written: `public/` is copied to the site as it is. */
const THUMBS_FILE = join('public', THUMBS_URL);

const api = process.env.CATALOG_API_URL;
const fixture = process.env.CATALOG_FIXTURE;

async function readSnapshot(): Promise<{
  snapshot: CatalogSnapshot;
  source: string;
}> {
  if (api && fixture) {
    throw new Error('Set CATALOG_API_URL or CATALOG_FIXTURE, not both.');
  }
  if (fixture) {
    return {
      snapshot: parseSnapshot(JSON.parse(readFileSync(fixture, 'utf8'))),
      source: `fixture ${fixture}`,
    };
  }
  if (api) {
    if (!isAllowedApiBase(api)) {
      throw new Error(
        'CATALOG_API_URL must be https (http only on localhost).'
      );
    }
    // FC 101 F0: the API on Hostinger may be asleep; wake it first and say each wait.
    const retry: RetryOptions = {
      onWait: (line) => console.log(`[WAIT] catalog snapshot: ${line}`),
    };
    // FC 104 T1.3: the origin road for apiv1.yekora.mx; any other API (a local one) is fetched.
    const roads = new Map<string, number>();
    const read = originFetch({
      originIp: process.env.APIV1_ORIGIN_IP,
      maxSeconds: 15,
      onRoute: (code, detail) => {
        roads.set(code, (roads.get(code) ?? 0) + 1);
        if (code === 'FALLBACK_TO_CDN')
          console.log(`[ORIGIN] ${code} ${detail}`);
      },
    });
    await warmCatalogApi(api, read, retry);
    const [es, en] = await Promise.all([
      fetchCatalog(api, 'es-MX', read, retry),
      fetchCatalog(api, 'en', read, retry),
    ]);
    const summary = [...roads].map(([code, n]) => `${code}=${n}`).join(' ');
    return {
      snapshot: snapshotFrom(es, en),
      source: `API ${api} (${summary || 'fetch'})`,
    };
  }
  return { snapshot: EMPTY_SNAPSHOT, source: 'empty (no CATALOG_API_URL)' };
}

/**
 * Leaves the network marker when the catalog could not be read because of the network
 * (FC 104 T2.2), and only then.
 *
 * @param error - Why the snapshot failed.
 * @param env - The runner's variables (`RUNNER_TEMP`, `GITHUB_JOB`, the run and its attempt).
 * @param write - How to write the file; the real one by default.
 * @returns The path of the marker, or `null` when none was written.
 */
export function markNetFailure(
  error: unknown,
  env: Readonly<Record<string, string | undefined>>,
  write?: (path: string, text: string) => void
): string | null {
  return error instanceof CatalogNetExhausted
    ? writeNetFailure('CATALOG_NET_EXHAUSTED', env, write)
    : null;
}

if (import.meta.main) {
  try {
    const { snapshot, source } = await readSnapshot();
    mkdirSync(dirname(SNAPSHOT_FILE), { recursive: true });
    writeFileSync(SNAPSHOT_FILE, JSON.stringify(snapshot));
    mkdirSync(dirname(THUMBS_FILE), { recursive: true });
    writeFileSync(THUMBS_FILE, JSON.stringify(buildThumbIndex(snapshot)));
    // FC 105 F3b: the fixture serves its own photos; any other build removes them first.
    const photos = publishFixtureMedia(fixture ? snapshot : null);
    console.log(
      `[OK] catalog snapshot: ${snapshot.products['es-MX'].length} product(s) · FIX ${snapshot.exchangeRate?.date ?? 'none'} · ${source} · ${photos} fixture photo(s)`
    );
  } catch (error) {
    console.error(`[FAIL] catalog snapshot: ${(error as Error).message}`);
    const marker = markNetFailure(error, process.env);
    if (marker) console.error(`[FAIL] network marker written: ${marker}`);
    process.exit(1);
  }
}
