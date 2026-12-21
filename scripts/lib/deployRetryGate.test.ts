import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NETWORK_JOBS } from './apiHealthPoll';
import {
  decideDeployRetry,
  decideDeployRetryAfterWait,
  DEPLOY_WORKFLOW_NAME,
  type DeployRetryAfterWaitCode,
  type DeployRetryCode,
  markerArtifact,
  MAX_RETRIED_ATTEMPT,
  RETRY_BACKOFF_SECONDS,
  retryBackoffMs,
  RETRYABLE_JOBS,
} from './deployRetryGate';

/** The effect of T1.1 for one row: the first fact that fails, in the order M → A → S → J → N. */
function expected(
  m: boolean,
  a: boolean,
  s: boolean,
  j: boolean,
  n: boolean
): DeployRetryCode {
  if (!m) return 'RETRY_OUT_OF_SCOPE';
  if (!a) return 'RETRY_ATTEMPTS_EXHAUSTED';
  if (!s) return 'RETRY_SUPERSEDED';
  if (!j) return 'NON_NETWORK_JOB_FAILED';
  if (!n) return 'REAL_FAILURE_NO_RETRY';
  return 'RERUN_FAILED_JOBS';
}

/** The 32 rows of T1.1, ⊤ first, as the FC writes them. */
const ROWS = Array.from({ length: 32 }, (_, row) =>
  [16, 8, 4, 2, 1].map((bit) => (row & bit) === 0)
) as [boolean, boolean, boolean, boolean, boolean][];

describe('FC 104 T1.1 · DeployNetworkRetryGate(M, A, S, J, N)', () => {
  it('has 32 rows and only one re-runs', () => {
    expect(ROWS).toHaveLength(32);
    expect(
      ROWS.filter(
        ([m, a, s, j, n]) =>
          decideDeployRetry({
            inScope: m,
            attemptLeft: a,
            current: s,
            onlyNetworkJobs: j,
            networkProven: n,
          }) === 'RERUN_FAILED_JOBS'
      )
    ).toEqual([[true, true, true, true, true]]);
  });

  it.each(ROWS)('M=%s A=%s S=%s J=%s N=%s', (m, a, s, j, n) => {
    expect(
      decideDeployRetry({
        inScope: m,
        attemptLeft: a,
        current: s,
        onlyNetworkJobs: j,
        networkProven: n,
      })
    ).toBe(expected(m, a, s, j, n));
  });
});

describe('FC 118 T1.2 · DeployRetryBackoffGate(E, W, C) — 8 rows', () => {
  it.each<[boolean, boolean, boolean, DeployRetryAfterWaitCode]>([
    [true, true, true, 'RERUN_FAILED_JOBS'],
    [true, true, false, 'RETRY_SUPERSEDED'],
    [true, false, true, 'RETRY_WAIT_INVALID'],
    [true, false, false, 'RETRY_WAIT_INVALID'],
    [false, true, true, 'RETRY_ABORTED_BEFORE_WAIT'],
    [false, true, false, 'RETRY_ABORTED_BEFORE_WAIT'],
    [false, false, true, 'RETRY_ABORTED_BEFORE_WAIT'],
    [false, false, false, 'RETRY_ABORTED_BEFORE_WAIT'],
  ])('E=%s W=%s C=%s → %s', (e, w, c, code) => {
    expect(
      decideDeployRetryAfterWait({
        eligibleBeforeWait: e,
        waitCompleted: w,
        stillCurrent: c,
      })
    ).toBe(code);
  });

  it('waits 2 minutes before the second attempt, 5 before the third, and no other', () => {
    expect(RETRY_BACKOFF_SECONDS).toEqual({ 1: 120, 2: 300 });
    expect(retryBackoffMs(1)).toBe(120_000);
    expect(retryBackoffMs(2)).toBe(300_000);
    expect(retryBackoffMs(0)).toBeNull();
    expect(retryBackoffMs(MAX_RETRIED_ATTEMPT + 1)).toBeNull();
  });
});

describe('FC 104 F1 · what the gate re-runs', () => {
  const deploy = readFileSync('.github/workflows/deploy.yml', 'utf8');

  it('re-runs only api-release and hostinger-deployment, by their exact names in deploy.yml (FC 107 F2, FC 108 T2.2)', () => {
    expect([...RETRYABLE_JOBS.values()]).toEqual([...NETWORK_JOBS]);
    expect([...NETWORK_JOBS]).toEqual(['api-release', 'hostinger-deployment']);
    for (const name of RETRYABLE_JOBS.keys()) {
      expect(deploy).toMatch(
        new RegExp(`^ {4}name: ${name.replace(/[()]/g, '\\$&')}\\r?$`, 'm')
      );
    }
    expect(deploy).toContain(`name: ${DEPLOY_WORKFLOW_NAME}`);
  });

  it('allows two re-runs, three attempts in all', () => {
    expect(MAX_RETRIED_ATTEMPT).toBe(2);
  });

  it('names the marker artifact as deploy.yml uploads it', () => {
    expect(markerArtifact('api-release', 2)).toBe(
      'apiv1-net-failure-api-release-attempt-2'
    );
    for (const job of NETWORK_JOBS) {
      expect(deploy).toContain(
        `name: apiv1-net-failure-${job}-attempt-\${{ github.run_attempt }}`
      );
    }
  });
});
