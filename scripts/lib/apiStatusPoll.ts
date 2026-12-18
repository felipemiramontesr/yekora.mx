/**
 * FC 107 F2 (T1.4 · T2.4) · How the deploy learns that Hostinger serves this commit without
 * asking apiv1.yekora.mx: the API, once it serves the commit with its database and has synced
 * catalog-data (T1.3), sets the commit status `yekora/api-release`; the CI reads it from
 * api.github.com with the run's own GITHUB_TOKEN (`statuses: read`).
 *
 * Only a status with that exact context, `success`, set by the App itself counts (T1.4): anyone
 * else who may write statuses on the repository cannot stand in for the API. The wait follows
 * the backoff of apiHealthPoll.ts (3, 6, 12, then 15 s, at most 23 requests in 300 s). It never
 * leaves the apiv1 network marker: the runner did not talk to apiv1.yekora.mx.
 *
 * @module
 */
import {
  decideHealthWait,
  HEALTH_BUDGET_MS,
  nextWaitMs,
} from './apiHealthPoll';

/** The only context that proves the release (T1.4 C). */
export const API_RELEASE_CONTEXT = 'yekora/api-release';

/** The only creator that may set it (T1.4 A): the App, never a person or another token. */
export const CATALOG_PUBLISHER = 'yekora-catalog-publisher[bot]';

/** One request never holds the job: ten seconds. */
const REQUEST_TIMEOUT_MS = 10_000;

/** How T1.4 judges one status. */
export type StatusAcceptCode =
  | 'API_RELEASE_STATUS_VERIFIED'
  | 'STATUS_UNTRUSTED_CREATOR'
  | 'STATUS_NOT_SUCCESS'
  | 'STATUS_WRONG_CONTEXT';

/** One commit status as `GET /repos/{repo}/commits/{sha}/statuses` lists it. */
export interface CommitStatus {
  /** Its context. */
  context?: unknown;
  /** `success`, `pending`, `failure` or `error`. */
  state?: unknown;
  /** Who set it. */
  creator?: { login?: unknown } | null;
}

/**
 * T1.4 · ApiReleaseStatusAcceptGate(C, T, A), judged in that order.
 *
 * @param status - One status of the commit.
 * @returns API_RELEASE_STATUS_VERIFIED when it is `yekora/api-release`, `success`, set by the
 *   App; otherwise the first condition that failed.
 */
export function acceptApiReleaseStatus(status: CommitStatus): StatusAcceptCode {
  if (status.context !== API_RELEASE_CONTEXT) return 'STATUS_WRONG_CONTEXT';
  if (status.state !== 'success') return 'STATUS_NOT_SUCCESS';
  if (status.creator?.login !== CATALOG_PUBLISHER) {
    return 'STATUS_UNTRUSTED_CREATOR';
  }
  return 'API_RELEASE_STATUS_VERIFIED';
}

/** What the wait was asked. */
export interface StatusWaitInput {
  /** `owner/name`. */
  repository: string;
  /** The commit Hostinger must serve. */
  expectedSha: string;
  /** The budget, in milliseconds; 300 s by default. */
  budgetMs?: number;
}

/** What the wait needs from the outside; injectable for tests. */
export interface StatusWaitDeps {
  /** `fetch`. */
  fetchImpl: typeof fetch;
  /** A token that may read the commit's statuses (the run's GITHUB_TOKEN). */
  token: string;
  /** Waits a number of milliseconds. */
  sleep: (ms: number) => Promise<void>;
  /** The clock, in milliseconds. */
  now: () => number;
  /** Prints one line. */
  log: (line: string) => void;
}

/** How the wait ended. */
export type StatusWaitOutcome = { ok: true; seconds: number } | { ok: false };

/** What one read of the statuses proved, and how to say it. */
interface StatusProbe {
  verified: boolean;
  line: string;
}

/** Reads the commit's statuses once; a failure is a pending answer, never a throw. */
async function readStatuses(
  { repository, expectedSha }: StatusWaitInput,
  { fetchImpl, token }: StatusWaitDeps
): Promise<StatusProbe> {
  let answer: Response;
  try {
    answer = await fetchImpl(
      `https://api.github.com/repos/${repository}/commits/${expectedSha}/statuses?per_page=30`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    );
  } catch (error) {
    return { verified: false, line: `network (${(error as Error).name})` };
  }
  const list: unknown = await answer.json().catch(() => null);
  if (answer.status !== 200 || !Array.isArray(list)) {
    return { verified: false, line: `HTTP ${answer.status}` };
  }
  const codes = (list as CommitStatus[]).map(acceptApiReleaseStatus);
  if (codes.includes('API_RELEASE_STATUS_VERIFIED')) {
    return {
      verified: true,
      line: `${API_RELEASE_CONTEXT} success by ${CATALOG_PUBLISHER}`,
    };
  }
  const seen = [...new Set(codes)].join(', ');
  const why = seen ? ' (' + seen + ')' : '';
  return {
    verified: false,
    line: `${list.length} status(es), none accepted${why}`,
  };
}

/** One round: a read, the verdict of the backoff and, if it allows, the next round. */
async function statusRound(
  input: StatusWaitInput,
  deps: StatusWaitDeps,
  start: number,
  round: number
): Promise<StatusWaitOutcome> {
  const budget = input.budgetMs ?? HEALTH_BUDGET_MS;
  const probe = await readStatuses(input, deps);
  const elapsed = deps.now() - start;
  const verdict = decideHealthWait(!probe.verified, elapsed < budget);
  if (verdict === 'API_HEALTHY_SHA_MATCH') {
    const seconds = Math.round(elapsed / 1000);
    deps.log(
      `[WAIT_STATUS] OK ${probe.line} on ${input.expectedSha} after ${seconds} s (${round + 1} request(s))`
    );
    return { ok: true, seconds };
  }
  if (verdict === 'API_HEALTH_DEADLINE_EXCEEDED') {
    deps.log(
      `FATAL: no ${API_RELEASE_CONTEXT} from ${CATALOG_PUBLISHER} on ${input.expectedSha} after ${Math.round(budget / 1000)} s; last answer: ${probe.line}`
    );
    return { ok: false };
  }
  const wait = nextWaitMs(round, elapsed, budget);
  deps.log(
    `[WAIT_STATUS_RETRY] request ${round + 1}: ${probe.line}; next in ${wait / 1000} s`
  );
  await deps.sleep(wait);
  return statusRound(input, deps, start, round + 1);
}

/**
 * Waits until the App sets `yekora/api-release` to success on the commit (FC 107 T2.4). Never
 * throws and never leaves the network marker.
 *
 * @param input - The repository, the commit and the budget.
 * @param deps - fetch, the token, the clock and the log.
 * @returns `ok` with the seconds it took, or not ok when the budget ran out.
 */
export function waitForReleaseStatus(
  input: StatusWaitInput,
  deps: StatusWaitDeps
): Promise<StatusWaitOutcome> {
  return statusRound(input, deps, deps.now(), 0);
}
