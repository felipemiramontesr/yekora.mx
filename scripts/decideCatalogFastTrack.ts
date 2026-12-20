/**
 * FC 116 T1.1 · Decides whether a run of deploy.yml dispatched with `catalog_only` may publish the
 * site alone, and writes `fast_track=true|false` for the jobs that follow.
 *
 * It asks GitHub, with the run's own read-only GITHUB_TOKEN, in the order of the gate:
 * - E: a dispatch on main with `catalog_only` and without `maintenance_window`;
 * - C: the check «🔱 Yekora Global Certification» succeeded on this commit, set by GitHub Actions
 *   in a run of deploy.yml on main (never skipped, another app or another commit);
 * - A: the App set `yekora/api-release` to success on it (scripts/lib/apiStatusPoll.ts);
 * - S: the commit is still the head of main.
 * A fact after the first one that fails is never asked. Fail-closed: an error, a timeout or a
 * missing field makes its fact false, so the run is a full one. It always exits 0.
 *
 * Usage: bun scripts/decideCatalogFastTrack.ts (env: GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_SHA,
 * GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_OUTPUT, CATALOG_ONLY, MAINTENANCE_WINDOW).
 *
 * @module
 */
import { appendFileSync } from 'node:fs';
import { gitHubApi, type GitHubApi } from './decideDeployRetry';
import { acceptApiReleaseStatus, type CommitStatus } from './lib/apiStatusPoll';
import {
  type CatalogFastTrackCode,
  decideCatalogFastTrack,
} from './lib/catalogFastTrackGate';

/** The required check of the repository, by its exact name. */
const CERTIFICATION = '🔱 Yekora Global Certification';

/** The workflow whose runs certify. */
const DEPLOY_WORKFLOW = '.github/workflows/deploy.yml';

/** The run id inside the address of a check's job. */
const RUN_OF_CHECK = /\/actions\/runs\/(\d+)\//;

/** What the run was asked, from its environment. */
export interface FastTrackInput {
  event: string;
  ref: string;
  sha: string;
  catalogOnly: string;
  maintenanceWindow: string;
}

/** A check run, as far as C reads it. */
interface CheckRun {
  name?: string;
  status?: string;
  conclusion?: string | null;
  head_sha?: string;
  details_url?: string | null;
  app?: { slug?: string } | null;
}

/** A run of a workflow, as far as C reads it. */
interface CertifyingRun {
  path?: string;
  head_branch?: string | null;
  head_sha?: string;
}

/** E: a dispatch on main that says only the catalog changed, outside a maintenance window. */
function isCatalogDispatch(input: FastTrackInput): boolean {
  return (
    input.event === 'workflow_dispatch' &&
    input.ref === 'refs/heads/main' &&
    input.catalogOnly === 'true' &&
    input.maintenanceWindow !== 'true'
  );
}

/** C: some run of deploy.yml on main certified this commit. */
async function isCertified(sha: string, api: GitHubApi): Promise<boolean> {
  const { check_runs: checks } = (await api(
    `/commits/${sha}/check-runs?check_name=${encodeURIComponent(CERTIFICATION)}&per_page=100`
  )) as { check_runs: CheckRun[] };
  const runIds = checks
    .filter(
      (check) =>
        check.name === CERTIFICATION &&
        check.app?.slug === 'github-actions' &&
        check.status === 'completed' &&
        check.conclusion === 'success' &&
        check.head_sha === sha
    )
    .map((check) => RUN_OF_CHECK.exec(check.details_url ?? '')?.[1])
    .filter((id) => id !== undefined);
  const runs = await Promise.all(
    runIds.map((id) => api(`/actions/runs/${id}`) as Promise<CertifyingRun>)
  );
  return runs.some(
    (run) =>
      run.path === DEPLOY_WORKFLOW &&
      run.head_branch === 'main' &&
      run.head_sha === sha
  );
}

/** A: the App says Hostinger serves this commit. */
async function isReleased(sha: string, api: GitHubApi): Promise<boolean> {
  const statuses = (await api(
    `/commits/${sha}/statuses?per_page=30`
  )) as CommitStatus[];
  return statuses.some(
    (status) => acceptApiReleaseStatus(status) === 'API_RELEASE_STATUS_VERIFIED'
  );
}

/** S: nothing newer reached main. */
async function isHead(sha: string, api: GitHubApi): Promise<boolean> {
  const main = (await api('/branches/main')) as { commit: { sha: string } };
  return main.commit.sha === sha;
}

/** A fact of GitHub; one that cannot be read is false. */
const orFalse = (fact: Promise<boolean>) => fact.catch(() => false);

/**
 * Judges a run (T1.1).
 *
 * @param input - What the run was asked.
 * @param api - GitHub's REST API for this repository.
 * @returns The verdict; only FAST_TRACK_ALLOWED takes the fast lane.
 */
export async function judgeFastTrack(
  input: FastTrackInput,
  api: GitHubApi
): Promise<CatalogFastTrackCode> {
  const dispatchCatalogOnly = isCatalogDispatch(input);
  const commitCertified =
    dispatchCatalogOnly && (await orFalse(isCertified(input.sha, api)));
  const apiReleased =
    commitCertified && (await orFalse(isReleased(input.sha, api)));
  const headIsCurrent = apiReleased && (await orFalse(isHead(input.sha, api)));
  return decideCatalogFastTrack({
    dispatchCatalogOnly,
    commitCertified,
    apiReleased,
    headIsCurrent,
  });
}

if (import.meta.main) {
  const env = process.env;
  const verdict = await judgeFastTrack(
    {
      event: env.GITHUB_EVENT_NAME ?? '',
      ref: env.GITHUB_REF ?? '',
      sha: env.GITHUB_SHA ?? '',
      catalogOnly: env.CATALOG_ONLY ?? '',
      maintenanceWindow: env.MAINTENANCE_WINDOW ?? '',
    },
    gitHubApi(env.GITHUB_REPOSITORY ?? '', env.GITHUB_TOKEN ?? '')
  );
  const fastTrack = verdict === 'FAST_TRACK_ALLOWED';
  console.log(
    `[FAST_TRACK_DECISION] verdict=${verdict} fast_track=${fastTrack}`
  );
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `fast_track=${fastTrack}\n`);
  }
}
