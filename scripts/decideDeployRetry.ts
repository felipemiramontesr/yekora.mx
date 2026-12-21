/**
 * FC 104 F1 (T1.1 · T2.3) · Decides whether a failed deploy run is re-run, and re-runs it.
 *
 * deploy-retry.yml runs it when a run of «🚀 Yekora Deployment» completes. It asks GitHub, with
 * the workflow's own `GITHUB_TOKEN` (no PAT), in the order of T1.1:
 * - M: the run failed on main, from a push or a dispatch;
 * - A: it is attempt 1 or 2;
 * - S: its commit is main's HEAD and no newer deploy run is queued, running or green;
 * - J: every failed job is one that reaches apiv1.yekora.mx (FC 107 F2: only api-release);
 * - N: each of them left its network marker for this run and attempt (`gh run download`).
 * Only then it waits (FC 118 T1.2: 2 minutes before the second attempt, 5 before the third), so
 * a cut of the network has time to end, and asks again for S and whether the run is still
 * completed at the same attempt, since somebody may have re-run it by hand meanwhile. If both
 * hold it calls `rerun-failed-jobs`, which re-runs the failed jobs and those that depend on
 * them, never sonar-scan nor global-certification. A fact after the first one that fails is never
 * asked: the order of T1.1 makes it irrelevant. It prints `[RETRY_DECISION] run=… attempt=…
 * verdict=…` and exits 0; only an unexpected answer from GitHub exits 1.
 *
 * Usage: bun scripts/decideDeployRetry.ts (env: GITHUB_EVENT_PATH, GITHUB_REPOSITORY,
 * GITHUB_TOKEN, RUNNER_TEMP).
 *
 * @module
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { NET_FAILURE_FILE, netFailureSchema } from './lib/apiHealthPoll';
import {
  decideDeployRetry,
  decideDeployRetryAfterWait,
  DEPLOY_WORKFLOW_NAME,
  type DeployRetryAfterWaitCode,
  type DeployRetryCode,
  type DeployRetryFacts,
  markerArtifact,
  MAX_RETRIED_ATTEMPT,
  retryBackoffMs,
  RETRYABLE_JOBS,
} from './lib/deployRetryGate';

/** The part of a `workflow_run` the decision reads. */
export interface WorkflowRun {
  id: number;
  name: string;
  run_attempt: number;
  run_number: number;
  head_branch: string | null;
  head_sha: string;
  event: string;
  status?: string | null;
  conclusion: string | null;
}

/** One call to GitHub's REST API; resolves the parsed JSON, rejects on any other status. */
export type GitHubApi = (
  path: string,
  init?: { method: 'POST' }
) => Promise<unknown>;

/** What the decision needs from the outside; injectable for tests. */
export interface RetryDeps {
  /** GitHub's REST API for this repository's paths. */
  api: GitHubApi;
  /** The text of a run's network marker, or `null` when that artifact does not exist. */
  readMarker: (runId: number, artifact: string) => Promise<string | null>;
  /** Waits that many milliseconds. */
  sleep: (ms: number) => Promise<void>;
  /** Prints one line. */
  log: (line: string) => void;
}

/** The conclusions of a job that did not pass. */
const FAILED = new Set(['failure', 'cancelled', 'timed_out']);

/** M: the deploy workflow, failed, on main, from a push or a dispatch. */
function inScope(run: WorkflowRun): boolean {
  return (
    run.name === DEPLOY_WORKFLOW_NAME &&
    run.conclusion === 'failure' &&
    run.head_branch === 'main' &&
    (run.event === 'push' || run.event === 'workflow_dispatch')
  );
}

/** S: main still points at this commit and no newer deploy run is queued, running or green. */
async function isCurrent(
  run: WorkflowRun,
  { api }: RetryDeps
): Promise<boolean> {
  const main = (await api('/branches/main')) as { commit: { sha: string } };
  if (main.commit.sha !== run.head_sha) return false;
  const { workflow_runs: runs } = (await api(
    '/actions/workflows/deploy.yml/runs?branch=main&per_page=30'
  )) as { workflow_runs: WorkflowRun[] };
  return !runs.some(
    (other) =>
      other.run_number > run.run_number &&
      (other.status !== 'completed' || other.conclusion === 'success')
  );
}

/** Whether the run is still completed at this attempt: re-run by hand, it keeps its number. */
async function isUntouched(
  run: WorkflowRun,
  { api }: RetryDeps
): Promise<boolean> {
  const latest = (await api(`/actions/runs/${run.id}`)) as WorkflowRun;
  return (
    latest.run_attempt === run.run_attempt && latest.status === 'completed'
  );
}

/** The ids of the failed jobs of the run's latest attempt, or `null` if one is not retryable. */
async function failedNetworkJobs(
  run: WorkflowRun,
  { api }: RetryDeps
): Promise<string[] | null> {
  const { jobs } = (await api(
    `/actions/runs/${run.id}/jobs?filter=latest&per_page=100`
  )) as { jobs: { name: string; conclusion: string | null }[] };
  const failed = jobs.filter((job) => FAILED.has(job.conclusion ?? ''));
  const ids = failed.map((job) => RETRYABLE_JOBS.get(job.name));
  if (failed.length === 0 || ids.includes(undefined)) return null;
  return ids as string[];
}

/** N: the marker of one job is there and belongs to this job, run and attempt. */
async function proves(
  run: WorkflowRun,
  job: string,
  { readMarker }: RetryDeps
): Promise<boolean> {
  const text = await readMarker(run.id, markerArtifact(job, run.run_attempt));
  if (text === null) return false;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return false;
  }
  const marker = netFailureSchema.safeParse(json);
  return (
    marker.success &&
    marker.data.job === job &&
    marker.data.runId === run.id &&
    marker.data.runAttempt === run.run_attempt
  );
}

/** The facts of T1.1, asked in order; those after the first false one stay `true`. */
async function factsOf(
  run: WorkflowRun,
  deps: RetryDeps
): Promise<DeployRetryFacts> {
  const facts: DeployRetryFacts = {
    inScope: inScope(run),
    attemptLeft: run.run_attempt <= MAX_RETRIED_ATTEMPT,
    current: true,
    onlyNetworkJobs: true,
    networkProven: true,
  };
  if (!facts.inScope || !facts.attemptLeft) return facts;
  facts.current = await isCurrent(run, deps);
  if (!facts.current) return facts;
  const jobs = await failedNetworkJobs(run, deps);
  facts.onlyNetworkJobs = jobs !== null;
  if (jobs === null) return facts;
  const proofs = await Promise.all(jobs.map((job) => proves(run, job, deps)));
  facts.networkProven = proofs.every(Boolean);
  return facts;
}

/**
 * Waits before an allowed re-run and decides again (FC 118 T1.2).
 *
 * @param run - A run {@link decideDeployRetry} allows to re-run.
 * @param deps - GitHub's API, the wait and the log.
 * @returns The verdict of T1.2. An attempt without a wait asks GitHub nothing.
 */
export async function waitAndDecide(
  run: WorkflowRun,
  deps: RetryDeps
): Promise<DeployRetryAfterWaitCode> {
  const waitMs = retryBackoffMs(run.run_attempt);
  let stillCurrent = false;
  if (waitMs !== null) {
    deps.log(
      `[RETRY_WAIT] run=${run.id} attempt=${run.run_attempt} waiting=${waitMs / 1000}s`
    );
    await deps.sleep(waitMs);
    stillCurrent =
      (await isCurrent(run, deps)) && (await isUntouched(run, deps));
  }
  return decideDeployRetryAfterWait({
    eligibleBeforeWait: true,
    waitCompleted: waitMs !== null,
    stillCurrent,
  });
}

/**
 * Decides on one completed run and re-runs its failed jobs when FC 104 T1.1 allows it and, after
 * the wait, FC 118 T1.2 still does. A run that is not eligible never waits.
 *
 * @param run - The `workflow_run` of the event.
 * @param deps - GitHub's API, the marker reader, the wait and the log.
 * @returns The verdict of T1.1, or of T1.2 when T1.1 allowed the re-run.
 */
export async function decideAndRetry(
  run: WorkflowRun,
  deps: RetryDeps
): Promise<DeployRetryCode | DeployRetryAfterWaitCode> {
  const before = decideDeployRetry(await factsOf(run, deps));
  const verdict =
    before === 'RERUN_FAILED_JOBS' ? await waitAndDecide(run, deps) : before;
  if (verdict === 'RERUN_FAILED_JOBS') {
    await deps.api(`/actions/runs/${run.id}/rerun-failed-jobs`, {
      method: 'POST',
    });
  }
  deps.log(
    `[RETRY_DECISION] run=${run.id} attempt=${run.run_attempt} verdict=${verdict}`
  );
  return verdict;
}

/**
 * GitHub's REST API for one repository, with the workflow's token.
 *
 * @param repository - `owner/name`.
 * @param token - `GITHUB_TOKEN`.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The API, rejecting on any status but 2xx.
 */
export function gitHubApi(
  repository: string,
  token: string,
  fetchImpl: typeof fetch = fetch
): GitHubApi {
  return async (path, init) => {
    const answer = await fetchImpl(
      `https://api.github.com/repos/${repository}${path}`,
      {
        method: init?.method ?? 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!answer.ok) {
      throw new Error(`GitHub answered ${answer.status} for ${path}`);
    }
    return answer.status === 204 ? null : answer.json().catch(() => null);
  };
}

/** gh of the Ubuntu runner, by its absolute path: never looked up through PATH. */
const GH_BIN = '/usr/bin/gh';

/** Runs `gh` with an argument list; resolves whether it passed. */
function runGh(args: readonly string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(GH_BIN, [...args], (error) => resolve(error === null));
  });
}

/**
 * Reads a run's network marker through `gh run download` (no ZIP handling of ours).
 *
 * @param repository - `owner/name`.
 * @param folder - Where each artifact is unpacked.
 * @param gh - How to run `gh`; the real one by default.
 * @param read - How to read the unpacked file.
 * @returns The reader of {@link RetryDeps}.
 */
export function markerReader(
  repository: string,
  folder: string,
  gh: (args: readonly string[]) => Promise<boolean> = runGh,
  read: (path: string) => string = (path) => readFileSync(path, 'utf8')
): RetryDeps['readMarker'] {
  return async (runId, artifact) => {
    const into = join(folder, artifact);
    const args = ['run', 'download', String(runId), '-R', repository];
    if (!(await gh([...args, '-n', artifact, '-D', into]))) return null;
    try {
      return read(join(into, NET_FAILURE_FILE));
    } catch {
      return null;
    }
  };
}

if (import.meta.main) {
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_TOKEN, RUNNER_TEMP } =
    process.env;
  if (!GITHUB_EVENT_PATH || !GITHUB_REPOSITORY || !GITHUB_TOKEN) {
    console.error(
      'FATAL: GITHUB_EVENT_PATH, GITHUB_REPOSITORY and GITHUB_TOKEN are required'
    );
    process.exit(1);
  }
  const event = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')) as {
    workflow_run: WorkflowRun;
  };
  try {
    await decideAndRetry(event.workflow_run, {
      api: gitHubApi(GITHUB_REPOSITORY, GITHUB_TOKEN),
      readMarker: markerReader(
        GITHUB_REPOSITORY,
        mkdtempSync(join(RUNNER_TEMP ?? '.', 'deploy-retry-'))
      ),
      sleep: (ms) => sleep(ms),
      log: (line) => console.log(line),
    });
  } catch (error) {
    console.error(`FATAL: ${(error as Error).message}`);
    process.exit(1);
  }
}
