/**
 * What the API tells GitHub (FC 029 F2c, FC 107): the deploy dispatch of «Publicar cambios»,
 * the catalog snapshot on `catalog-data` (C1) and the commit status `yekora/api-release` (C2).
 *
 * FC 107 turns the flow around: GitHub's runners no longer reach apiv1.yekora.mx (Hostinger
 * filters some of their addresses); the API, which reaches GitHub, publishes what the CI needs.
 * Every path is built from the validated repository on {@link GITHUB_API}; no owner is written
 * here. Tokens are never logged and never leave the call that uses them.
 *
 * @module
 */
import {
  CATALOG_DATA_BRANCH,
  CATALOG_DATA_FILE,
  storedCatalogSha256,
  type SnapshotEnvelope,
} from '../../../../lib/catalog/snapshotEnvelope';
import {
  GITHUB_API,
  GITHUB_HEADERS,
  GITHUB_TIMEOUT_MS,
  type InstallationToken,
} from './githubApp';
import {
  API_RELEASE_CONTEXT,
  decideReleaseStatusEmit,
  decideSnapshotPush,
  type ReleaseStatusEffect,
  type ReleaseStatusInput,
} from './publishGates';

/** What happened to a dispatch. */
type DispatchOutcome = 'CAT_PUBLISH_REQUESTED' | 'CAT_PUBLISH_FAILED';

/** How «Publicar cambios» reaches GitHub. */
export interface PublishPort {
  /** The App's installation token, or the legacy fine-grained token (Actions: write). */
  token: () => Promise<string>;
  /** `owner/name`, already validated. */
  repository: string;
  /** C1 before the dispatch; null with the legacy token, which cannot write catalog-data. */
  syncSnapshot: (() => Promise<SnapshotSync>) | null;
}

/** One sync of the snapshot: how it went and the moment its catalog was read (FC 116 T2.3). */
export interface SnapshotSync {
  /** What happened to the push. */
  outcome: SnapshotPushOutcome;
  /** Taken before MariaDB is read: a change saved after it may not be in the snapshot. */
  capturedAt: Date;
  /** The catalog read, also when GitHub did not take it; null when it could not be assembled. */
  catalogSha256: string | null;
}

/** What «Publicar cambios» did. */
interface Publication {
  /** Whether GitHub queued the run. */
  outcome: DispatchOutcome;
  /** When the published catalog was read; null with the legacy token, which syncs nothing. */
  snapshotCapturedAt: Date | null;
  /** The catalog it carries (FC 130); null with the legacy token or when it was not read. */
  catalogSha256: string | null;
}

/** What happened to a snapshot push. */
export type SnapshotPushOutcome =
  | 'SNAPSHOT_PUSHED'
  | 'SNAPSHOT_UNCHANGED'
  | 'SNAPSHOT_PUSH_UNAVAILABLE'
  | 'SNAPSHOT_PUSH_FAILED';

/** What happened to a commit status. */
export type ReleaseStatusOutcome = ReleaseStatusEffect | 'STATUS_POST_FAILED';

/**
 * A call to the GitHub REST API with a token, bounded in time.
 *
 * @param fetchImpl - `fetch`.
 * @param token - The bearer token; never logged.
 * @param path - Path under {@link GITHUB_API}, built from the validated repository.
 * @param init - Method (GET by default), media type and JSON body.
 */
export function github(
  fetchImpl: typeof fetch,
  token: string,
  path: string,
  init: { method?: string; accept?: string; body?: unknown } = {}
): Promise<Response> {
  return fetchImpl(`${GITHUB_API}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...GITHUB_HEADERS,
      ...(init.accept ? { Accept: init.accept } : {}),
      Authorization: `Bearer ${token}`,
      ...(init.body === undefined
        ? {}
        : { 'Content-Type': 'application/json' }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
  });
}

/**
 * Asks GitHub to run deploy.yml on main.
 *
 * @param token - An installation token of the App, or the legacy fine-grained token.
 * @param repository - `owner/name`, already validated.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @param options - `catalogOnly`: only the catalog changed, so the run may take the fast lane
 *   when its commit is already certified (FC 116 T1.1; deploy.yml decides, never this call).
 * @returns CAT_PUBLISH_REQUESTED when GitHub queued the run (204); CAT_PUBLISH_FAILED on any
 *   other answer, a timeout or a network error.
 */
export async function dispatchDeploy(
  token: string,
  repository: string,
  fetchImpl: typeof fetch = fetch,
  options: { catalogOnly?: boolean } = {}
): Promise<DispatchOutcome> {
  try {
    const answer = await github(
      fetchImpl,
      token,
      `/repos/${repository}/actions/workflows/deploy.yml/dispatches`,
      {
        method: 'POST',
        body: {
          ref: 'main',
          // GitHub takes the inputs of a dispatch as text, also a boolean one.
          ...(options.catalogOnly && { inputs: { catalog_only: 'true' } }),
        },
      }
    );
    return answer.status === 204
      ? 'CAT_PUBLISH_REQUESTED'
      : 'CAT_PUBLISH_FAILED';
  } catch {
    return 'CAT_PUBLISH_FAILED';
  }
}

/**
 * «Publicar cambios» (FC 107 T2.3): first the fresh snapshot on catalog-data, so the run it
 * dispatches already finds it, then deploy.yml on main.
 *
 * @param port - Token, repository and C1.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns CAT_PUBLISH_REQUESTED when the snapshot is in place and the run is queued, with the
 *   moment the catalog was read; CAT_PUBLISH_FAILED when either did not happen.
 */
export async function publishCatalog(
  port: PublishPort,
  fetchImpl: typeof fetch = fetch
): Promise<Publication> {
  let snapshotCapturedAt: Date | null = null;
  let catalogSha256: string | null = null;
  if (port.syncSnapshot) {
    const { outcome, ...read } = await port.syncSnapshot();
    snapshotCapturedAt = read.capturedAt;
    catalogSha256 = read.catalogSha256;
    if (outcome !== 'SNAPSHOT_PUSHED' && outcome !== 'SNAPSHOT_UNCHANGED') {
      return {
        outcome: 'CAT_PUBLISH_FAILED',
        snapshotCapturedAt,
        catalogSha256,
      };
    }
  }
  let token: string;
  try {
    token = await port.token();
  } catch {
    return { outcome: 'CAT_PUBLISH_FAILED', snapshotCapturedAt, catalogSha256 };
  }
  return {
    outcome: await dispatchDeploy(token, port.repository, fetchImpl, {
      catalogOnly: true,
    }),
    snapshotCapturedAt,
    catalogSha256,
  };
}

/** The stored snapshot as text (raw, so a file over 1 MB is not cut), or null when absent. */
async function readStored(
  fetchImpl: typeof fetch,
  token: string,
  repository: string
): Promise<string | null> {
  const answer = await github(
    fetchImpl,
    token,
    `/repos/${repository}/contents/${CATALOG_DATA_FILE}?ref=${CATALOG_DATA_BRANCH}`,
    { accept: 'application/vnd.github.raw+json' }
  );
  if (answer.status === 404) return null;
  if (answer.status !== 200) {
    throw new Error(`reading the snapshot answered ${answer.status}`);
  }
  return answer.text();
}

/** The blob SHA of the stored snapshot (the update needs it), or undefined when absent. */
async function storedBlobSha(
  fetchImpl: typeof fetch,
  token: string,
  repository: string
): Promise<string | undefined> {
  const answer = await github(
    fetchImpl,
    token,
    `/repos/${repository}/contents/${CATALOG_DATA_FILE}?ref=${CATALOG_DATA_BRANCH}`,
    { accept: 'application/vnd.github.object+json' }
  );
  if (answer.status === 404) return undefined;
  const body = (await answer.json().catch(() => null)) as {
    sha?: unknown;
  } | null;
  if (answer.status !== 200 || typeof body?.sha !== 'string') {
    throw new Error(`reading the snapshot SHA answered ${answer.status}`);
  }
  return body.sha;
}

/** One write of the snapshot on catalog-data; resolves to GitHub's status. */
async function writeSnapshot(
  fetchImpl: typeof fetch,
  token: string,
  repository: string,
  envelope: SnapshotEnvelope
): Promise<number> {
  const sha = await storedBlobSha(fetchImpl, token, repository);
  const answer = await github(
    fetchImpl,
    token,
    `/repos/${repository}/contents/${CATALOG_DATA_FILE}`,
    {
      method: 'PUT',
      body: {
        message: `Catalog ${envelope.catalogSha256.slice(0, 12)} from API ${envelope.sourceCommitSha}`,
        content: Buffer.from(JSON.stringify(envelope)).toString('base64'),
        branch: CATALOG_DATA_BRANCH,
        ...(sha === undefined ? {} : { sha }),
      },
    }
  );
  return answer.status;
}

/**
 * C1 (T1.2): publishes the catalog snapshot on catalog-data when it changed. A 409 (the file
 * moved between the read and the write) is tried once more with the new blob.
 *
 * @param token - The App's installation token, or null when the App is not configured.
 * @param repository - `owner/name`, already validated.
 * @param envelope - The snapshot to publish.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns SNAPSHOT_PUSHED, SNAPSHOT_UNCHANGED, SNAPSHOT_PUSH_UNAVAILABLE, or
 *   SNAPSHOT_PUSH_FAILED on any refusal, timeout or network error.
 */
export async function pushCatalogSnapshot(
  token: InstallationToken | null,
  repository: string,
  envelope: SnapshotEnvelope,
  fetchImpl: typeof fetch = fetch
): Promise<SnapshotPushOutcome> {
  if (token === null) return 'SNAPSHOT_PUSH_UNAVAILABLE';
  try {
    const bearer = await token();
    const stored = storedCatalogSha256(
      await readStored(fetchImpl, bearer, repository)
    );
    const effect = decideSnapshotPush(true, stored !== envelope.catalogSha256);
    if (effect === 'SNAPSHOT_UNCHANGED') return effect;
    let status = await writeSnapshot(fetchImpl, bearer, repository, envelope);
    if (status === 409) {
      status = await writeSnapshot(fetchImpl, bearer, repository, envelope);
    }
    return status === 200 || status === 201
      ? 'SNAPSHOT_PUSHED'
      : 'SNAPSHOT_PUSH_FAILED';
  } catch {
    return 'SNAPSHOT_PUSH_FAILED';
  }
}

/**
 * C2 (T1.3): sets `yekora/api-release` to success on the commit the API serves, so the CI knows
 * the release is up without asking apiv1.yekora.mx. Never sets any other context.
 *
 * @param token - The App's installation token, or null when the App is not configured.
 * @param repository - `owner/name`, already validated.
 * @param input - The commit, the database, C1 and the context.
 * @param description - What the status says (version and commit), cut at GitHub's 140.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns STATUS_POST_SUCCESS when GitHub stored it (201), the refusing effect of T1.3, or
 *   STATUS_POST_FAILED on any other answer, timeout or network error.
 */
export async function emitApiReleaseStatus(
  token: InstallationToken | null,
  repository: string,
  input: ReleaseStatusInput,
  description: string,
  fetchImpl: typeof fetch = fetch
): Promise<ReleaseStatusOutcome> {
  if (token === null) return decideReleaseStatusEmit(input, false);
  const effect = decideReleaseStatusEmit(input, true);
  if (effect !== 'STATUS_POST_SUCCESS') return effect;
  try {
    const answer = await github(
      fetchImpl,
      await token(),
      `/repos/${repository}/statuses/${input.gitSha}`,
      {
        method: 'POST',
        body: {
          state: 'success',
          context: API_RELEASE_CONTEXT,
          description: description.slice(0, 140),
        },
      }
    );
    return answer.status === 201 ? effect : 'STATUS_POST_FAILED';
  } catch {
    return 'STATUS_POST_FAILED';
  }
}
