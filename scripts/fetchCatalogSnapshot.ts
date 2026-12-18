/**
 * FC 107 F2 (T1.1 · T2.1) · The only reader of the catalog on the `catalog-data` branch.
 *
 * GitHub's runners no longer read the catalog from apiv1.yekora.mx: the API publishes it on
 * catalog-data (C1) and this reads it back through api.github.com, with the run's own
 * GITHUB_TOKEN (`contents: read`), in two requests:
 *
 * 1. `GET /repos/{repo}/commits/catalog-data`: the head must be a commit the App wrote through
 *    GitHub's API (T1.1 P, {@link decideCatalogProvenance}); a push with the deploy key, another
 *    signer or a forged author is SNAPSHOT_UNVERIFIED_COMMIT and nothing is downloaded.
 * 2. `GET /repos/{repo}/contents/snapshot.json?ref=<that commit>` as raw bytes: pinned to the
 *    commit just proven, so the bytes checked are the bytes the App wrote (no TOCTOU), and fit
 *    for a file over 1 MB.
 *
 * Then the envelope's shape, hash and slugs (T1.1 V, H, C, {@link verifySnapshotEnvelope}).
 * No checkout of catalog-data ever happens: its content is data, never code.
 *
 * CLI: `bun scripts/fetchCatalogSnapshot.ts --out <file>` writes the validated catalog for
 * `CATALOG_SNAPSHOT_FILE` (scripts/buildCatalog.ts). Env: GITHUB_TOKEN and GITHUB_REPOSITORY,
 * both set by Actions. Prints `[OK] catalog-data …` and exits 0, or `[FAIL] <code>` and exits 1.
 *
 * @module
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  CATALOG_DATA_BRANCH,
  CATALOG_DATA_FILE,
  decideCatalogProvenance,
  verifySnapshotEnvelope,
  type EnvelopeVerdict,
} from '../lib/catalog/snapshotEnvelope';
import { isRepository } from '../apps/api/src/services/githubApp';

/** GitHub's REST API. */
const GITHUB_API = 'https://api.github.com';

/** One request never holds the job: ten seconds. */
const REQUEST_TIMEOUT_MS = 10_000;

/** Attempts of one request when GitHub does not answer or answers 5xx; a 4xx is final. */
const ATTEMPTS = 3;

/** What the read needs from the outside; injectable for tests. */
export interface FetchSnapshotDeps {
  /** `fetch`. */
  fetchImpl: typeof fetch;
  /** Waits a number of milliseconds between attempts. */
  sleep: (ms: number) => Promise<void>;
}

/** How one read of catalog-data ended. */
export type SnapshotRead =
  | (EnvelopeVerdict & { commitSha: string | null })
  | { code: 'CATALOG_DATA_UNREADABLE'; detail: string };

/** One request to GitHub with the token, retried on the network and on 5xx only. */
async function github(
  path: string,
  token: string,
  accept: string,
  deps: FetchSnapshotDeps,
  attempt = 1
): Promise<Response> {
  let answer: Response | null = null;
  let failure = '';
  try {
    answer = await deps.fetchImpl(`${GITHUB_API}${path}`, {
      headers: {
        Accept: accept,
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    failure = (error as Error).name;
  }
  if (answer !== null && answer.status < 500) return answer;
  if (attempt >= ATTEMPTS) {
    const last =
      answer === null ? 'network (' + failure + ')' : 'HTTP ' + answer.status;
    throw new Error(`${path} → ${last} after ${ATTEMPTS} attempts`);
  }
  await deps.sleep(2_000 * attempt);
  return github(path, token, accept, deps, attempt + 1);
}

/** The parsed body, or `undefined` when it is not JSON (the envelope gate refuses it). */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Reads the catalog on catalog-data and judges it by T1.1 (P, then V, H and C).
 *
 * @param repository - `owner/name` of this repository.
 * @param token - A token that may read its contents (the run's GITHUB_TOKEN).
 * @param deps - `fetch` and the pause between attempts.
 * @returns The verdict of T1.1 with the commit it read, or CATALOG_DATA_UNREADABLE when GitHub
 *   could not be asked (bad repository, a refusal, or no answer after three attempts).
 */
export async function fetchCatalogSnapshot(
  repository: string,
  token: string,
  deps: FetchSnapshotDeps
): Promise<SnapshotRead> {
  if (!isRepository(repository)) {
    return {
      code: 'CATALOG_DATA_UNREADABLE',
      detail: 'GITHUB_REPOSITORY is not owner/name',
    };
  }
  try {
    const head = await github(
      `/repos/${repository}/commits/${CATALOG_DATA_BRANCH}`,
      token,
      'application/vnd.github+json',
      deps
    );
    if (head.status !== 200) {
      throw new Error(
        `the head of ${CATALOG_DATA_BRANCH} → HTTP ${head.status}`
      );
    }
    const commitSha = decideCatalogProvenance(await head.json());
    if (commitSha === null) {
      return { ...verifySnapshotEnvelope(false, undefined), commitSha };
    }
    const file = await github(
      `/repos/${repository}/contents/${CATALOG_DATA_FILE}?ref=${commitSha}`,
      token,
      'application/vnd.github.raw+json',
      deps
    );
    if (file.status !== 200) {
      throw new Error(
        `${CATALOG_DATA_FILE} at ${commitSha} → HTTP ${file.status}`
      );
    }
    return {
      ...verifySnapshotEnvelope(true, parsed(await file.text())),
      commitSha,
    };
  } catch (error) {
    return {
      code: 'CATALOG_DATA_UNREADABLE',
      detail: (error as Error).message,
    };
  }
}

/**
 * The line the CLI prints for a read.
 *
 * @param read - How the read ended.
 * @returns `[OK] …` with the commit, the products, the hash and the origin, or `[FAIL] <code>`.
 */
export function describeRead(read: SnapshotRead): string {
  if (read.code === 'SNAPSHOT_ACCEPTED') {
    const { envelope, snapshot, commitSha } = read;
    return `[OK] catalog-data ${commitSha?.slice(0, 12)} · ${snapshot.products['es-MX'].length} product(s) · catalog ${envelope.catalogSha256.slice(0, 12)} · published ${envelope.publishedAt} by API ${envelope.sourceCommitSha.slice(0, 12)}`;
  }
  if (read.code === 'CATALOG_DATA_UNREADABLE') {
    return `[FAIL] ${read.code}: ${read.detail}`;
  }
  return `[FAIL] ${read.code} (catalog-data ${read.commitSha?.slice(0, 12) ?? 'head not proven'})`;
}

if (import.meta.main) {
  const at = process.argv.indexOf('--out');
  const out = at === -1 ? undefined : process.argv[at + 1];
  if (!out) {
    console.error('Usage: bun scripts/fetchCatalogSnapshot.ts --out <file>');
    process.exit(1);
  }
  const read = await fetchCatalogSnapshot(
    process.env.GITHUB_REPOSITORY ?? '',
    process.env.GITHUB_TOKEN ?? '',
    {
      fetchImpl: fetch,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    }
  );
  console.log(describeRead(read));
  if (read.code !== 'SNAPSHOT_ACCEPTED') process.exit(1);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(read.snapshot));
}
