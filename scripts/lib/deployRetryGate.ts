/**
 * Whether a failed deploy run is re-run on another runner (FC 104 F1 · T1.1). Only a run on main
 * that failed on the network (to apiv1.yekora.mx, or FC 108 the SSH road to Hostinger) qualifies, at most twice, and only while it is
 * still the newest: re-running an old run after a newer one published would bring production
 * back to the old commit.
 *
 * @module
 */
import { NETWORK_JOBS } from './apiHealthPoll';

/** The workflow whose runs may be re-run, by its `name:`. */
export const DEPLOY_WORKFLOW_NAME = '🚀 Yekora Deployment';

/**
 * The jobs of deploy.yml that may fail on the network: api-release, which reaches apiv1.yekora.mx
 * (FC 107 F2), and hostinger-deployment, whose SSH connection to Hostinger may time out before the
 * rsync (FC 108 T2.2). Each by its `name:` as the GitHub API reports it (emoji included), and its
 * id, which names its network marker; a failed job without its own marker is never re-run.
 */
export const RETRYABLE_JOBS: ReadonlyMap<
  string,
  (typeof NETWORK_JOBS)[number]
> = new Map([
  ['📦 API release (apiv1.yekora.mx)', 'api-release'],
  ['🚀 Deployment to Hostinger', 'hostinger-deployment'],
]);

/** The last attempt that may still be re-run: 2 re-runs, 3 attempts in all. */
export const MAX_RETRIED_ATTEMPT = 2;

/**
 * The last attempt that may still be re-run when every failed job ran on AWS (FC 119): 5
 * re-runs, 6 attempts in all. Hostinger drops nearly every connection from GitHub's AWS
 * machines and none from its Azure ones (1110_AN), so what helps is another machine, not time.
 */
export const MAX_AWS_RETRIED_ATTEMPT = 5;

/** The cloud a job ran on, as the header of its log says; `unknown` when it cannot be told. */
export type RunnerCloud = 'aws' | 'azure' | 'unknown';

/** The clouds of the failed jobs of a run, summed up for the log. */
export type CloudSummary = RunnerCloud | 'mixed' | 'none';

/** How many lines of a job's log are read, at most, looking for its header. */
export const MAX_LOG_HEADER_LINES = 120;

/** The timestamp GitHub puts before each line of a log. */
const LOG_STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\s+/;

/**
 * The cloud a job ran on, read from the header GitHub writes before its first step (FC 119
 * T2.1). Only the header counts: a step could print a `Cloud:` line of its own, so reading stops
 * at the first `##[group]Run ` or `##[group]Post `, and a log that does not get there within
 * {@link MAX_LOG_HEADER_LINES} lines, has no `Cloud:` line, says another cloud or says two, is
 * `unknown`.
 *
 * @param logText - The start of the job's log, or `null` when it could not be read.
 * @returns The cloud.
 */
export function parseRunnerCloud(logText: string | null): RunnerCloud {
  if (logText === null) return 'unknown';
  const found = new Set<RunnerCloud>();
  for (const raw of logText.split('\n').slice(0, MAX_LOG_HEADER_LINES)) {
    const line = raw.replace(/^\uFEFF/, '').replace(LOG_STAMP, '');
    if (/^##\[group\](?:Run|Post) /.test(line)) {
      return found.size === 1 ? [...found][0] : 'unknown';
    }
    const cloud = /^Cloud:\s*(AWS|Azure)$/.exec(line.trimEnd())?.[1];
    if (cloud !== undefined) found.add(cloud === 'AWS' ? 'aws' : 'azure');
    else if (line.startsWith('Cloud:')) found.add('unknown');
  }
  return 'unknown';
}

/**
 * The clouds of the failed jobs, in one word for `[RETRY_DECISION]`.
 *
 * @param clouds - One per failed job.
 * @returns `none` without jobs, their cloud when they agree, `mixed` otherwise.
 */
export function summarizeRunnerClouds(
  clouds: readonly RunnerCloud[]
): CloudSummary {
  const kinds = new Set(clouds);
  if (kinds.size === 0) return 'none';
  return kinds.size === 1 ? clouds[0] : 'mixed';
}

/** How the cloud of the failed jobs shapes the re-run (FC 119 T1.1). */
export type CloudRetryPolicyCode =
  'RETRY_NOW_AWS' | 'RETRY_WITH_BACKOFF' | 'RETRY_ATTEMPTS_EXHAUSTED';

/** The three facts of FC 119 T1.1, each already judged. */
export interface CloudRetryPolicyFacts {
  /** C: every failed network job ran on AWS. */
  allFailedOnAws: boolean;
  /** A_aws: `run_attempt <= MAX_AWS_RETRIED_ATTEMPT`. */
  withinAwsCap: boolean;
  /** A_std: `run_attempt <= MAX_RETRIED_ATTEMPT`. */
  withinStandardCap: boolean;
}

/**
 * FC 119 T1.1 · CloudRetryPolicyGate(C, A_aws, A_std): CloudRetryAllowed ⟺ (C ∧ A_aws) ∨
 * (¬C ∧ A_std). On AWS the run is re-run at once up to the sixth attempt; anywhere else, or when
 * the cloud cannot be told, the rules of FC 118 hold: a wait, and three attempts.
 *
 * @param facts - C, A_aws and A_std.
 * @returns How the re-run goes, or that no attempt is left.
 */
export function decideCloudRetryPolicy(
  facts: CloudRetryPolicyFacts
): CloudRetryPolicyCode {
  if (facts.allFailedOnAws) {
    return facts.withinAwsCap ? 'RETRY_NOW_AWS' : 'RETRY_ATTEMPTS_EXHAUSTED';
  }
  return facts.withinStandardCap
    ? 'RETRY_WITH_BACKOFF'
    : 'RETRY_ATTEMPTS_EXHAUSTED';
}

/**
 * Seconds to wait before re-running each attempt (FC 118 T1.2): 2 minutes before the second and
 * 5 before the third. Without a wait the three attempts of a run were spent in about two
 * minutes, inside the same cut of the network, and a fourth started by hand passed.
 */
export const RETRY_BACKOFF_SECONDS: Readonly<Record<number, number>> = {
  1: 120,
  2: 300,
};

/**
 * How long to wait before re-running a failed attempt.
 *
 * @param attempt - The `run_attempt` that failed.
 * @returns The wait in milliseconds, or `null` for an attempt that is never re-run.
 */
export function retryBackoffMs(attempt: number): number | null {
  const seconds = RETRY_BACKOFF_SECONDS[attempt];
  return seconds === undefined ? null : seconds * 1000;
}

/** How the decision on one failed run ends (FC 104 T1.1). */
export type DeployRetryCode =
  | 'RERUN_FAILED_JOBS'
  | 'RETRY_OUT_OF_SCOPE'
  | 'RETRY_ATTEMPTS_EXHAUSTED'
  | 'RETRY_SUPERSEDED'
  | 'NON_NETWORK_JOB_FAILED'
  | 'REAL_FAILURE_NO_RETRY';

/** The five facts of T1.1, each already judged. */
export interface DeployRetryFacts {
  /** M: the deploy workflow, failed, on main, from a push or a dispatch. */
  inScope: boolean;
  /** A: `run_attempt <= 5`, the cap on AWS (FC 119); the cap elsewhere is judged after. */
  attemptLeft: boolean;
  /** S: its commit is main's HEAD and no newer deploy run is queued, running or green. */
  current: boolean;
  /** J: at least one job failed and every failed job is in {@link RETRYABLE_JOBS}. */
  onlyNetworkJobs: boolean;
  /** N: each failed job left a valid marker for this run and this attempt. */
  networkProven: boolean;
}

/**
 * Decides whether a failed run is re-run (FC 104 T1.1), judged in the order M → A → S → J → N.
 *
 * @param facts - The five facts of the run.
 * @returns `RERUN_FAILED_JOBS` when all five hold, otherwise why it is not re-run.
 */
export function decideDeployRetry(facts: DeployRetryFacts): DeployRetryCode {
  if (!facts.inScope) return 'RETRY_OUT_OF_SCOPE';
  if (!facts.attemptLeft) return 'RETRY_ATTEMPTS_EXHAUSTED';
  if (!facts.current) return 'RETRY_SUPERSEDED';
  if (!facts.onlyNetworkJobs) return 'NON_NETWORK_JOB_FAILED';
  if (!facts.networkProven) return 'REAL_FAILURE_NO_RETRY';
  return 'RERUN_FAILED_JOBS';
}

/** How the decision ends once the wait is over (FC 118 T1.2). */
export type DeployRetryAfterWaitCode =
  | 'RERUN_FAILED_JOBS'
  | 'RETRY_ABORTED_BEFORE_WAIT'
  | 'RETRY_WAIT_INVALID'
  | 'RETRY_SUPERSEDED';

/** The three facts of FC 118 T1.2, each already judged. */
export interface DeployRetryAfterWaitFacts {
  /** E: {@link decideDeployRetry} allowed the re-run before the wait. */
  eligibleBeforeWait: boolean;
  /** W: the attempt has a wait, and it was completed (none on AWS, FC 119). */
  waitCompleted: boolean;
  /** C: the run is still the newest of main and nobody re-ran it meanwhile. */
  stillCurrent: boolean;
}

/**
 * Decides, after the wait, whether the run is re-run (FC 118 T1.2 ·
 * DeployRetryBackoffGate(E, W, C)): DeployRetryExecuteAfterWait ⟺ E ∧ W ∧ C, read in that order.
 * FC 119 T1.2 (CloudAwareRetryExecuteGate) is the same rule, also for the re-run on AWS, whose
 * wait is none.
 *
 * @param facts - The three facts.
 * @returns `RERUN_FAILED_JOBS` when all three hold, otherwise why it is not re-run.
 */
export function decideDeployRetryAfterWait(
  facts: DeployRetryAfterWaitFacts
): DeployRetryAfterWaitCode {
  if (!facts.eligibleBeforeWait) return 'RETRY_ABORTED_BEFORE_WAIT';
  if (!facts.waitCompleted) return 'RETRY_WAIT_INVALID';
  if (!facts.stillCurrent) return 'RETRY_SUPERSEDED';
  return 'RERUN_FAILED_JOBS';
}

/**
 * The artifact a job's network marker travels in, as deploy.yml names it.
 *
 * @param job - The job's id.
 * @param attempt - The run attempt.
 * @returns `apiv1-net-failure-<job>-attempt-<attempt>`.
 */
export function markerArtifact(job: string, attempt: number): string {
  return `apiv1-net-failure-${job}-attempt-${attempt}`;
}
