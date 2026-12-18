import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  decideHealthWait,
  HEALTH_BUDGET_MS,
  netFailureOf,
  netFailureSchema,
  nextWaitMs,
  writeNetFailure,
} from './apiHealthPoll';

const RUN = {
  GITHUB_JOB: 'api-release',
  GITHUB_RUN_ID: '49189575777',
  GITHUB_RUN_ATTEMPT: '1',
};

describe('FC 104 T1.2 · ApiHealthBackoffGate(P, D)', () => {
  it.each([
    [true, true, 'WAIT_NEXT_BACKOFF'],
    [true, false, 'API_HEALTH_DEADLINE_EXCEEDED'],
    [false, true, 'API_HEALTHY_SHA_MATCH'],
    [false, false, 'API_HEALTHY_SHA_MATCH'],
  ] as const)('P=%s D=%s → %s', (pending, withinBudget, effect) => {
    expect(decideHealthWait(pending, withinBudget)).toBe(effect);
  });
});

describe('FC 104 T2.1 · the backoff of one wait', () => {
  it('waits 3, 6 and 12 s, then 15 s for every round that follows', () => {
    expect([0, 1, 2, 3, 4, 10].map((round) => nextWaitMs(round, 0))).toEqual([
      3_000, 6_000, 12_000, 15_000, 15_000, 15_000,
    ]);
  });

  it('cuts the last wait to what is left of the budget, and never below 0', () => {
    expect(nextWaitMs(5, HEALTH_BUDGET_MS - 4_000)).toBe(4_000);
    expect(nextWaitMs(0, HEALTH_BUDGET_MS - 1_000)).toBe(1_000);
    expect(nextWaitMs(5, HEALTH_BUDGET_MS + 1)).toBe(0);
  });

  it('asks at most 23 times in 300 s when every request answers at once', () => {
    let elapsed = 0;
    let requests = 1;
    while (elapsed < HEALTH_BUDGET_MS) {
      elapsed += nextWaitMs(requests - 1, elapsed);
      requests++;
    }
    expect(elapsed).toBe(HEALTH_BUDGET_MS);
    expect(requests).toBe(23);
  });
});

describe('FC 104 T1.1 N · the network marker', () => {
  it('ties the marker to its job, run and attempt', () => {
    expect(netFailureOf('CATALOG_NET_EXHAUSTED', RUN)).toEqual({
      reason: 'CATALOG_NET_EXHAUSTED',
      job: 'api-release',
      runId: 49189575777,
      runAttempt: 1,
    });
  });

  it.each([
    ['a job that does not reach apiv1', { ...RUN, GITHUB_JOB: 'e2e-build' }],
    // FC 107 F2: the site build reads catalog-data from GitHub, never apiv1.yekora.mx.
    ['the site build', { ...RUN, GITHUB_JOB: 'site-build' }],
    ['a local run', {}],
    ['an attempt that is not a number', { ...RUN, GITHUB_RUN_ATTEMPT: 'x' }],
  ])('leaves no marker for %s', (_case, env) => {
    expect(netFailureOf('APIV1_CONNECT_TIMEOUT', env)).toBeNull();
  });

  it('ties the SSH marker to the deploy job (FC 108 T2.2)', () => {
    const env = { ...RUN, GITHUB_JOB: 'hostinger-deployment' };
    expect(netFailureOf('HOSTINGER_SSH_TIMEOUT', env)).toEqual({
      reason: 'HOSTINGER_SSH_TIMEOUT',
      job: 'hostinger-deployment',
      runId: 49189575777,
      runAttempt: 1,
    });
    expect(netFailureOf('HOSTINGER_SSH_REFUSED', env)?.reason).toBe(
      'HOSTINGER_SSH_REFUSED'
    );
  });

  it('refuses a marker with any other reason or an extra field', () => {
    const marker = netFailureOf('APIV1_CONNECT_REFUSED', RUN);
    expect(
      netFailureSchema.safeParse({ ...marker, reason: 'TEST_FAILED' }).success
    ).toBe(false);
    expect(netFailureSchema.safeParse({ ...marker, extra: 1 }).success).toBe(
      false
    );
  });

  it('writes the marker into RUNNER_TEMP', () => {
    const write = vi.fn();
    const path = writeNetFailure(
      'APIV1_CONNECT_TIMEOUT',
      { ...RUN, RUNNER_TEMP: '/runner/tmp' },
      write
    );
    expect(path).toBe(join('/runner/tmp', 'apiv1-failure.json'));
    expect(JSON.parse(write.mock.calls[0][1])).toEqual({
      reason: 'APIV1_CONNECT_TIMEOUT',
      job: 'api-release',
      runId: 49189575777,
      runAttempt: 1,
    });
  });

  it('writes nothing outside a real run of a network job', () => {
    const write = vi.fn();
    expect(writeNetFailure('APIV1_CONNECT_TIMEOUT', RUN, write)).toBeNull();
    expect(
      writeNetFailure(
        'APIV1_CONNECT_TIMEOUT',
        { RUNNER_TEMP: '/runner/tmp' },
        write
      )
    ).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });

  it('creates the folder with the real writer', () => {
    const temp = mkdtempSync(join(tmpdir(), 'fc104-'));
    try {
      const runnerTemp = join(temp, 'nested');
      const path = writeNetFailure('CATALOG_NET_EXHAUSTED', {
        ...RUN,
        RUNNER_TEMP: runnerTemp,
      });
      expect(
        netFailureSchema.parse(JSON.parse(readFileSync(String(path), 'utf8')))
      ).toMatchObject({ reason: 'CATALOG_NET_EXHAUSTED' });
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
