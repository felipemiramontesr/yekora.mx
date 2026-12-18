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
  /** A: `run_attempt <= 2`. */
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
