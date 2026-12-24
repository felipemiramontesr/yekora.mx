/**
 * The catalog snapshot the API publishes on `catalog-data` (FC 107 F1, C1 → C2).
 *
 * The snapshot is the API's own answer ({@link assembleCatalogSnapshot}): every page of `GET /v1/catalog` and the detail of each product in
 * both languages, built by the same functions as those routes (routes/catalog.ts), then
 * validated by the site's contract (lib/catalog/snapshot.ts). So the snapshot is byte for byte
 * the catalog the build used to read from apiv1.yekora.mx, without the runner reaching it. Only
 * reads: parameterized statements, one short one per product, no `IN (…)` (A03).
 *
 * {@link createCatalogSync} runs the order of T0.2: C1 (push the snapshot) and, only when it
 * resolved, C2 (the commit status `yekora/api-release`). It never throws: GitHub being down
 * must not stop the API (A04); the caller logs the outcomes.
 *
 * @module
 */
import {
  envelopeOf,
  type SnapshotEnvelope,
} from '../../../../lib/catalog/snapshotEnvelope';
import type { CatalogDeps } from '../routes/catalog';
import { assembleCatalogSnapshot } from './catalogAssembly';
import type { Db } from './db';
import type { InstallationToken } from './githubApp';
import {
  emitApiReleaseStatus,
  pushCatalogSnapshot,
  type ReleaseStatusOutcome,
  type SnapshotPushOutcome,
  type SnapshotSync,
} from './publish';
import { API_RELEASE_CONTEXT } from './publishGates';

/** What the sync needs. */
interface CatalogSyncDeps {
  /** Database and FIX provider of the catalog. */
  catalog: CatalogDeps & { db: Db };
  /** The App's installation token. */
  token: InstallationToken;
  /** `owner/name`, already validated. */
  repository: string;
  /** The commit the API serves. */
  sha: string;
  /** The API's version, for the status' description. */
  version: string;
  /** Clock. */
  now: () => Date;
  /** `fetch`, injectable for tests. */
  fetchImpl?: typeof fetch;
}

/** The outcome of the start-up sync: C1, then C2. */
interface StartupSync {
  /** C1. */
  snapshot: SnapshotPushOutcome;
  /** C2, only attempted after C1 resolved. */
  status: ReleaseStatusOutcome;
  /** The catalog read (FC 130 T2.8); null when it could not be. */
  catalogSha256: string | null;
}

/** The API's link to catalog-data and to its commit status. */
export interface CatalogSync {
  /** The App's installation token, shared with the publish route. */
  token: InstallationToken;
  /** `owner/name`. */
  repository: string;
  /** C1: assembles the catalog and publishes it when it changed. */
  syncSnapshot: () => Promise<SnapshotSync>;
  /** C1 then C2, once the API listens. */
  startup: () => Promise<StartupSync>;
}

/**
 * Builds the sync. It remembers the hash it last published, so the half-hourly run asks GitHub
 * nothing while the catalog stays the same.
 *
 * @param deps - What the sync needs.
 * @returns The sync.
 */
export function createCatalogSync(deps: CatalogSyncDeps): CatalogSync {
  let published: string | null = null;
  const fetchImpl = deps.fetchImpl ?? fetch;

  /** C1 over a catalog read from `capturedAt` on. */
  async function pushFrom(
    capturedAt: Date
  ): Promise<Omit<SnapshotSync, 'capturedAt'>> {
    let next: SnapshotEnvelope;
    try {
      next = envelopeOf(
        await assembleCatalogSnapshot(deps.catalog),
        capturedAt,
        deps.sha
      );
    } catch {
      return { outcome: 'SNAPSHOT_PUSH_FAILED', catalogSha256: null };
    }
    const { catalogSha256 } = next;
    if (catalogSha256 === published) {
      return { outcome: 'SNAPSHOT_UNCHANGED', catalogSha256 };
    }
    const outcome = await pushCatalogSnapshot(
      deps.token,
      deps.repository,
      next,
      fetchImpl
    );
    if (outcome === 'SNAPSHOT_PUSHED' || outcome === 'SNAPSHOT_UNCHANGED') {
      published = catalogSha256;
    }
    return { outcome, catalogSha256 };
  }

  async function syncSnapshot(): Promise<SnapshotSync> {
    // FC 116 T2.3: taken before the catalog is read, so a change saved meanwhile stays pending.
    const capturedAt = deps.now();
    return { ...(await pushFrom(capturedAt)), capturedAt };
  }

  async function startup(): Promise<StartupSync> {
    const dbConnected = await deps.catalog.db.ping().then(
      () => true,
      () => false
    );
    const { outcome: snapshot, catalogSha256 } = dbConnected
      ? await syncSnapshot()
      : { outcome: 'SNAPSHOT_PUSH_FAILED' as const, catalogSha256: null };
    const status = await emitApiReleaseStatus(
      deps.token,
      deps.repository,
      {
        gitSha: deps.sha,
        dbConnected,
        snapshotSynced:
          snapshot === 'SNAPSHOT_PUSHED' || snapshot === 'SNAPSHOT_UNCHANGED',
        context: API_RELEASE_CONTEXT,
      },
      `API ${deps.version} serves ${deps.sha.slice(0, 12)}`,
      fetchImpl
    );
    return { snapshot, status, catalogSha256 };
  }

  return {
    token: deps.token,
    repository: deps.repository,
    syncSnapshot,
    startup,
  };
}
