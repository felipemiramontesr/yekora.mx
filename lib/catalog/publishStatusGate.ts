/**
 * What «Publicar cambios» tells the catalog console about itself (FC 116 T1.2 · T2.2 · T2.3):
 * pure rules over what the API read from `audit_log` and from GitHub Actions.
 *
 * Saving and publishing stay apart, so several changes may be reviewed before they go out
 * together. The server works out one state, the same for everyone who opens the console; nothing
 * about a publication lives only in a browser.
 *
 * @module
 */
import type { PublishStatus } from './adminTypes';

/** A change saved this long ago and still unpublished earns a gentle reminder: one day. */
const STALE_PENDING_THRESHOLD_MS = 24 * 60 * 60 * 1000;

/** How long a run may take to show up on GitHub after it was dispatched. */
export const DISPATCH_APPEARANCE_GRACE_MS = 90_000;

/** How long deploy-retry.yml may take to appear after a run failed. */
export const RETRY_DECISION_GRACE_MS = 60_000;

/** How long what GitHub answered is reused; a poll of the console never asks it more often. */
export const PUBLISH_STATUS_GITHUB_CACHE_MS = 10_000;

/** The job of deploy.yml that puts the site online, by its `name:`. */
export const SITE_DEPLOY_JOB = '🚀 Deployment to Hostinger';

/**
 * The jobs deploy-retry.yml re-runs (FC 104, FC 107, FC 108). The API cannot import a CI script;
 * publishStatusGate.test.ts holds this list to `RETRYABLE_JOBS` of scripts/lib/deployRetryGate.ts.
 */
export const RETRYABLE_JOB_NAMES: ReadonlySet<string> = new Set([
  '📦 API release (apiv1.yekora.mx)',
  SITE_DEPLOY_JOB,
]);

/**
 * The last attempt deploy-retry.yml may still re-run: 5 since FC 119, when the failed jobs ran on
 * AWS. The API does not read logs to know the cloud: on any other cloud deploy-retry.yml declines
 * the third attempt within seconds, and W turns false once its answer is older than the cache.
 * publishStatusGate.test.ts holds it to `MAX_AWS_RETRIED_ATTEMPT` of scripts/lib/deployRetryGate.ts.
 */
export const LAST_RETRIED_ATTEMPT = 5;

/** The four facts of T1.2, each already judged. */
interface PublishRetryFacts {
  /** F: a failed run of deploy.yml on main, from a push or a dispatch. */
  eligibleFailure: boolean;
  /** A: an automatic attempt is still left. */
  attemptsLeft: boolean;
  /** J: every failed job is one deploy-retry.yml re-runs. */
  onlyNetworkJobs: boolean;
  /** W: deploy-retry.yml has not given its answer yet. */
  retryWindowActive: boolean;
}

/** How T1.2 judges a failed run. */
type PublishRetryCode =
  | 'PUBLISH_RETRY_IN_PROGRESS'
  | 'PUBLISH_FAILURE_FINAL_SCOPE'
  | 'PUBLISH_FAILURE_RETRIES_EXHAUSTED'
  | 'PUBLISH_FAILURE_NON_NETWORK'
  | 'PUBLISH_FAILURE_RETRY_DECLINED';

/**
 * T1.2 · PublishRetryStillRunningGate(F, A, J, W), judged in that order. While GitHub may still
 * re-run the failed jobs by itself, the publication is under way and the console offers no button.
 *
 * @param facts - The four facts of the failed run.
 * @returns PUBLISH_RETRY_IN_PROGRESS when all four hold; otherwise why the failure is final.
 */
export function decidePublishRetryPending(
  facts: PublishRetryFacts
): PublishRetryCode {
  if (!facts.eligibleFailure) return 'PUBLISH_FAILURE_FINAL_SCOPE';
  if (!facts.attemptsLeft) return 'PUBLISH_FAILURE_RETRIES_EXHAUSTED';
  if (!facts.onlyNetworkJobs) return 'PUBLISH_FAILURE_NON_NETWORK';
  if (!facts.retryWindowActive) return 'PUBLISH_FAILURE_RETRY_DECLINED';
  return 'PUBLISH_RETRY_IN_PROGRESS';
}

/** What the API found out, before it is put into one state. */
export interface PublishFacts {
  /** How the latest run stands; `unavailable` when GitHub could not be asked. */
  run: 'published' | 'publishing' | 'failed' | 'unavailable';
  /** The latest run was asked for from the console or the hourly check, not by a push of code. */
  dispatched: boolean;
  /** Changes saved after the moment the publication that counts read the catalog. */
  pendingCount: number;
  /** The oldest of them, ISO-8601 in UTC. */
  oldestPendingAt: string | null;
  /** When the store last went online. */
  lastPublishedAt: string | null;
  /** When the publication under way started. */
  activeStartedAt: string | null;
  /** When the latest run failed. */
  lastFailureAt: string | null;
  /** Why it failed, or why GitHub could not be asked. */
  failureReason: PublishStatus['failureReason'];
  /** The store went online, but a check after the deploy failed. */
  postPublishWarning: boolean;
}

/** The state the facts add up to. A push of code that failed is no news for the catalog. */
function stateOf(facts: PublishFacts): PublishStatus['state'] {
  if (facts.run === 'publishing' || facts.run === 'unavailable')
    return facts.run;
  const pending = facts.pendingCount > 0;
  if (facts.run === 'failed' && (pending || facts.dispatched)) return 'failed';
  return pending ? 'pending' : 'clean';
}

/**
 * The status the console shows (T2.2, T2.3).
 *
 * @param facts - What `audit_log` and GitHub say.
 * @param now - The server's clock.
 * @returns The one status, the same for every session.
 */
export function computePublishStatus(
  facts: PublishFacts,
  now: Date
): PublishStatus {
  const state = stateOf(facts);
  const failed = state === 'failed';
  return {
    state,
    pendingCount: facts.pendingCount,
    oldestPendingAt: facts.oldestPendingAt,
    staleReminder:
      state !== 'publishing' &&
      facts.oldestPendingAt !== null &&
      now.getTime() - Date.parse(facts.oldestPendingAt) >=
        STALE_PENDING_THRESHOLD_MS,
    lastPublishedAt: facts.lastPublishedAt,
    activeStartedAt: state === 'publishing' ? facts.activeStartedAt : null,
    lastFailureAt: failed ? facts.lastFailureAt : null,
    failureReason:
      failed || state === 'unavailable' ? facts.failureReason : null,
    postPublishWarning: facts.postPublishWarning,
  };
}
