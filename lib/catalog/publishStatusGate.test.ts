/** FC 116 T1.2 (16 rows) and the one state the console shows (T2.2, T2.3). */
import { describe, expect, it } from 'vitest';
import {
  MAX_AWS_RETRIED_ATTEMPT,
  RETRYABLE_JOBS,
} from '@/scripts/lib/deployRetryGate';
import { publishStatusSchema } from './adminTypes';
import {
  computePublishStatus,
  decidePublishRetryPending,
  LAST_RETRIED_ATTEMPT,
  type PublishFacts,
  RETRYABLE_JOB_NAMES,
} from './publishStatusGate';

describe('T1.2 · PublishRetryStillRunningGate(F, A, J, W)', () => {
  /** The effect of one row: the first fact that fails, in the order F → A → J → W. */
  function expected([f, a, j, w]: readonly boolean[]): string {
    if (!f) return 'PUBLISH_FAILURE_FINAL_SCOPE';
    if (!a) return 'PUBLISH_FAILURE_RETRIES_EXHAUSTED';
    if (!j) return 'PUBLISH_FAILURE_NON_NETWORK';
    if (!w) return 'PUBLISH_FAILURE_RETRY_DECLINED';
    return 'PUBLISH_RETRY_IN_PROGRESS';
  }
  const rows = Array.from({ length: 16 }, (_, row) =>
    [8, 4, 2, 1].map((bit) => (row & bit) === 0)
  );

  it.each(rows.map((row) => [row] as const))('F, A, J, W = %j', (row) => {
    const [f, a, j, w] = row;
    expect(
      decidePublishRetryPending({
        eligibleFailure: f,
        attemptsLeft: a,
        onlyNetworkJobs: j,
        retryWindowActive: w,
      })
    ).toBe(expected(row));
  });

  it('names the jobs deploy-retry.yml re-runs, letter for letter', () => {
    expect(RETRYABLE_JOB_NAMES).toEqual(new Set(RETRYABLE_JOBS.keys()));
  });

  it('waits for as many attempts as deploy-retry.yml may take (FC 119)', () => {
    expect(LAST_RETRIED_ATTEMPT).toBe(MAX_AWS_RETRIED_ATTEMPT);
  });
});

describe('computePublishStatus (T2.2, T2.3)', () => {
  const NOW = new Date('2026-12-20T12:00:00.000Z');
  const PUBLISHED: PublishFacts = {
    run: 'published',
    dispatched: true,
    pendingCount: 0,
    oldestPendingAt: null,
    lastPublishedAt: '2026-12-19T10:00:00Z',
    activeStartedAt: '2026-12-19T09:57:00Z',
    lastFailureAt: '2026-12-19T10:01:00Z',
    failureReason: null,
    postPublishWarning: false,
  };
  const WAITING = { pendingCount: 3, oldestPendingAt: '2026-12-20T11:00:00Z' };
  const of = (change: Partial<PublishFacts>) => {
    const status = computePublishStatus({ ...PUBLISHED, ...change }, NOW);
    expect(publishStatusSchema.safeParse(status).success).toBe(true);
    return status;
  };

  it.each<[string, Partial<PublishFacts>]>([
    ['clean', {}],
    ['pending', WAITING],
    ['publishing', { run: 'publishing' }],
    ['publishing', { run: 'publishing', ...WAITING }],
    ['failed', { run: 'failed' }],
    ['failed', { run: 'failed', dispatched: false, ...WAITING }],
    ['clean', { run: 'failed', dispatched: false }],
    ['unavailable', { run: 'unavailable', ...WAITING }],
  ])('is %s for %j', (state, change) => {
    expect(of(change).state).toBe(state);
  });

  it('shows only the times and the reason its state calls for', () => {
    const reason = 'PUBLISH_FAILURE_NON_NETWORK';
    expect(of({ failureReason: reason })).toMatchObject({
      activeStartedAt: null,
      lastFailureAt: null,
      failureReason: null,
    });
    expect(of({ run: 'publishing' }).activeStartedAt).toBe(
      PUBLISHED.activeStartedAt
    );
    expect(of({ run: 'failed', failureReason: reason })).toMatchObject({
      lastFailureAt: PUBLISHED.lastFailureAt,
      failureReason: reason,
    });
    expect(
      of({ run: 'unavailable', failureReason: 'github_unreachable' })
        .failureReason
    ).toBe('github_unreachable');
  });

  it('reminds of a change one day old exactly, never while it publishes', () => {
    const at = (oldestPendingAt: string, run: PublishFacts['run']) =>
      of({ run, pendingCount: 1, oldestPendingAt }).staleReminder;
    expect(at('2026-12-19T12:00:00Z', 'published')).toBe(true);
    expect(at('2026-12-19T12:00:01Z', 'published')).toBe(false);
    expect(at('2026-12-19T12:00:00Z', 'publishing')).toBe(false);
  });
});
