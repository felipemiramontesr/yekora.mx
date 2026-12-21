import { describe, expect, it, vi } from 'vitest';
import {
  decideAndRetry,
  gitHubApi,
  markerReader,
  type RetryDeps,
  waitAndDecide,
  type WorkflowRun,
} from './decideDeployRetry';

const SHA = 'a'.repeat(40);
const RUN: WorkflowRun = {
  id: 49198434630,
  name: '🚀 Yekora Deployment',
  run_attempt: 1,
  run_number: 900,
  head_branch: 'main',
  head_sha: SHA,
  event: 'push',
  status: 'completed',
  conclusion: 'failure',
};
const RELEASE = '📦 API release (apiv1.yekora.mx)';
const HOSTINGER = '🚀 Deployment to Hostinger';
const SITE = '🏗️ Production Site Build';

/** A marker of this run, as waitForApi.ts leaves it. */
function marker(job: string, overrides: object = {}) {
  return JSON.stringify({
    reason: 'APIV1_CONNECT_TIMEOUT',
    job,
    runId: RUN.id,
    runAttempt: RUN.run_attempt,
    ...overrides,
  });
}

interface World {
  head?: string;
  runs?: Partial<WorkflowRun>[];
  failed?: { name: string; conclusion: string }[];
  markers?: Record<string, string | null>;
  /** The run itself, asked again after the wait. */
  self?: Partial<WorkflowRun>;
}

/** A GitHub that answers from this world, and records every call. */
function github({
  head = SHA,
  runs = [],
  failed = [{ name: RELEASE, conclusion: 'failure' }],
  markers = {
    'apiv1-net-failure-api-release-attempt-1': marker('api-release'),
  },
  self = {},
}: World = {}) {
  const api = vi.fn<RetryDeps['api']>(async (path) => {
    if (path === '/branches/main') return { commit: { sha: head } };
    if (path.startsWith('/actions/workflows/deploy.yml/runs')) {
      return { workflow_runs: [RUN, ...runs] };
    }
    if (path.includes('/jobs?filter=latest')) {
      return {
        jobs: [
          { name: '🧪 E2E (webkit · 1/4)', conclusion: 'success' },
          { name: '🔍 SonarQube Quality Gate', conclusion: 'success' },
          ...failed,
        ],
      };
    }
    if (path === `/actions/runs/${RUN.id}`) return { ...RUN, ...self };
    return null;
  });
  const readMarker = vi.fn<RetryDeps['readMarker']>(
    async (_runId, artifact) => markers[artifact] ?? null
  );
  const sleep = vi.fn<RetryDeps['sleep']>(async () => undefined);
  const log = vi.fn();
  return { api, readMarker, sleep, log } satisfies RetryDeps;
}

/** Whether the run was re-run. */
function reran(deps: ReturnType<typeof github>): boolean {
  return deps.api.mock.calls.some(
    ([path, init]) =>
      path === `/actions/runs/${RUN.id}/rerun-failed-jobs` &&
      init?.method === 'POST'
  );
}

describe('decideAndRetry (FC 104 T1.1 · T2.3)', () => {
  it('re-runs a run that failed only on the network to apiv1', async () => {
    const deps = github();
    await expect(decideAndRetry(RUN, deps)).resolves.toBe('RERUN_FAILED_JOBS');
    expect(reran(deps)).toBe(true);
    expect(deps.readMarker).toHaveBeenCalledWith(
      RUN.id,
      'apiv1-net-failure-api-release-attempt-1'
    );
    expect(deps.log).toHaveBeenCalledWith(
      `[RETRY_DECISION] run=${RUN.id} attempt=1 verdict=RERUN_FAILED_JOBS`
    );
  });

  it('re-runs the second attempt with the markers of that attempt', async () => {
    const run = { ...RUN, run_attempt: 2 };
    const deps = github({
      self: { run_attempt: 2 },
      markers: {
        'apiv1-net-failure-api-release-attempt-2': marker('api-release', {
          runAttempt: 2,
          reason: 'APIV1_CONNECT_REFUSED',
        }),
      },
    });
    await expect(decideAndRetry(run, deps)).resolves.toBe('RERUN_FAILED_JOBS');
    // FC 118 T1.2: 5 minutes before the third attempt.
    expect(deps.sleep).toHaveBeenCalledExactlyOnceWith(300_000);
    expect(deps.log).toHaveBeenCalledWith(
      `[RETRY_WAIT] run=${RUN.id} attempt=2 waiting=300s`
    );
  });

  it('waits 2 minutes before the second attempt, and only then re-runs (FC 118 T1.2)', async () => {
    const deps = github();
    deps.sleep.mockImplementation(async () => {
      expect(reran(deps)).toBe(false);
    });
    await expect(decideAndRetry(RUN, deps)).resolves.toBe('RERUN_FAILED_JOBS');
    expect(deps.sleep).toHaveBeenCalledExactlyOnceWith(120_000);
    expect(deps.log.mock.calls).toEqual([
      [`[RETRY_WAIT] run=${RUN.id} attempt=1 waiting=120s`],
      [`[RETRY_DECISION] run=${RUN.id} attempt=1 verdict=RERUN_FAILED_JOBS`],
    ]);
    expect(reran(deps)).toBe(true);
  });

  it.each<[string, World]>([
    ['main moved to another commit', { head: 'b'.repeat(40) }],
    [
      'a newer run started',
      { runs: [{ run_number: 901, status: 'queued', conclusion: null }] },
    ],
    [
      'somebody re-ran it by hand and it is running',
      { self: { run_attempt: 2, status: 'in_progress', conclusion: null } },
    ],
    [
      'somebody re-ran it by hand and it ended',
      { self: { run_attempt: 2, conclusion: 'success' } },
    ],
    [
      'GitHub has queued it again at the same attempt',
      { self: { status: 'queued', conclusion: null } },
    ],
  ])('leaves the run alone when, during the wait, %s', async (_case, after) => {
    const deps = github();
    const later = github(after);
    deps.sleep.mockImplementation(async () => {
      deps.api.mockImplementation(later.api);
    });
    await expect(decideAndRetry(RUN, deps)).resolves.toBe('RETRY_SUPERSEDED');
    expect(deps.sleep).toHaveBeenCalledTimes(1);
    expect(reran(deps)).toBe(false);
  });

  it('never waits on an attempt that has no wait, and asks GitHub nothing', async () => {
    const deps = github();
    await expect(waitAndDecide({ ...RUN, run_attempt: 3 }, deps)).resolves.toBe(
      'RETRY_WAIT_INVALID'
    );
    expect(deps.sleep).not.toHaveBeenCalled();
    expect(deps.api).not.toHaveBeenCalled();
  });

  it.each([
    ['another workflow', { name: '🔄 Catalog Freshness (hourly)' }],
    ['a run that passed', { conclusion: 'success' }],
    ['another branch', { head_branch: 'fc-104' }],
    ['a pull request', { event: 'pull_request' }],
  ])('leaves %s alone, asking GitHub nothing', async (_case, change) => {
    const deps = github();
    await expect(decideAndRetry({ ...RUN, ...change }, deps)).resolves.toBe(
      'RETRY_OUT_OF_SCOPE'
    );
    expect(deps.sleep).not.toHaveBeenCalled();
    expect(deps.api).not.toHaveBeenCalled();
  });

  it('stops after the third attempt', async () => {
    const deps = github();
    await expect(
      decideAndRetry({ ...RUN, run_attempt: 3 }, deps)
    ).resolves.toBe('RETRY_ATTEMPTS_EXHAUSTED');
    expect(deps.sleep).not.toHaveBeenCalled();
    expect(deps.api).not.toHaveBeenCalled();
  });

  it.each([
    ['main moved to another commit', { head: 'b'.repeat(40) }],
    [
      'a newer run is still running',
      { runs: [{ run_number: 901, status: 'in_progress', conclusion: null }] },
    ],
    [
      'a newer run already published',
      {
        runs: [{ run_number: 901, status: 'completed', conclusion: 'success' }],
      },
    ],
  ])('never brings production back when %s', async (_case, world: World) => {
    const deps = github(world);
    await expect(decideAndRetry(RUN, deps)).resolves.toBe('RETRY_SUPERSEDED');
    expect(deps.sleep).not.toHaveBeenCalled();
    expect(reran(deps)).toBe(false);
  });

  it('still re-runs when the newer runs are older numbers or failed too', async () => {
    const deps = github({
      runs: [
        { run_number: 899, status: 'in_progress', conclusion: null },
        { run_number: 901, status: 'completed', conclusion: 'failure' },
      ],
    });
    await expect(decideAndRetry(RUN, deps)).resolves.toBe('RERUN_FAILED_JOBS');
  });

  it.each([
    [
      'a test job also failed',
      [
        { name: RELEASE, conclusion: 'failure' },
        { name: '🛡️ Backend (API) Verification', conclusion: 'failure' },
      ],
    ],
    [
      'the certification was cancelled',
      [{ name: '🔱 Yekora Global Certification', conclusion: 'cancelled' }],
    ],
    ['no job failed', []],
    // FC 107 F2: the site build reads GitHub, not apiv1.yekora.mx; its failure is real.
    ['the site build failed', [{ name: SITE, conclusion: 'failure' }]],
  ])('does not re-run when %s', async (_case, failed) => {
    const deps = github({ failed });
    await expect(decideAndRetry(RUN, deps)).resolves.toBe(
      'NON_NETWORK_JOB_FAILED'
    );
    expect(deps.readMarker).not.toHaveBeenCalled();
    expect(deps.sleep).not.toHaveBeenCalled();
    expect(reran(deps)).toBe(false);
  });

  it('re-runs the deploy when its SSH connection to Hostinger failed before the rsync (FC 108 T2.2)', async () => {
    const deps = github({
      failed: [{ name: HOSTINGER, conclusion: 'failure' }],
      markers: {
        'apiv1-net-failure-hostinger-deployment-attempt-1': marker(
          'hostinger-deployment',
          { reason: 'HOSTINGER_SSH_TIMEOUT' }
        ),
      },
    });
    await expect(decideAndRetry(RUN, deps)).resolves.toBe('RERUN_FAILED_JOBS');
    expect(deps.readMarker).toHaveBeenCalledWith(
      RUN.id,
      'apiv1-net-failure-hostinger-deployment-attempt-1'
    );
  });

  it('re-runs the release and the deploy only when each left its own marker', async () => {
    const failed = [
      { name: RELEASE, conclusion: 'failure' },
      { name: HOSTINGER, conclusion: 'failure' },
    ];
    const both = github({
      failed,
      markers: {
        'apiv1-net-failure-api-release-attempt-1': marker('api-release'),
        'apiv1-net-failure-hostinger-deployment-attempt-1': marker(
          'hostinger-deployment',
          { reason: 'HOSTINGER_SSH_REFUSED' }
        ),
      },
    });
    await expect(decideAndRetry(RUN, both)).resolves.toBe('RERUN_FAILED_JOBS');
    // A FATAL A1 or a failed transfer leaves no marker: the release's marker alone re-runs nothing.
    const releaseOnly = github({ failed });
    await expect(decideAndRetry(RUN, releaseOnly)).resolves.toBe(
      'REAL_FAILURE_NO_RETRY'
    );
    expect(reran(releaseOnly)).toBe(false);
  });

  it('never takes the release marker for the deploy', async () => {
    const deps = github({
      failed: [{ name: HOSTINGER, conclusion: 'failure' }],
      markers: {
        'apiv1-net-failure-hostinger-deployment-attempt-1':
          marker('api-release'),
      },
    });
    await expect(decideAndRetry(RUN, deps)).resolves.toBe(
      'REAL_FAILURE_NO_RETRY'
    );
  });

  it.each([
    ['no marker', null],
    ['a marker that is not JSON', 'oops'],
    ['a marker of another run', marker('api-release', { runId: 1 })],
    ['a marker of another attempt', marker('api-release', { runAttempt: 2 })],
    ['a marker of a job that no longer reaches apiv1', marker('site-build')],
    [
      'a marker with another reason',
      marker('api-release', { reason: 'TEST_FAILED' }),
    ],
  ])('treats %s as a real failure', async (_case, text) => {
    const deps = github({
      markers: { 'apiv1-net-failure-api-release-attempt-1': text },
    });
    await expect(decideAndRetry(RUN, deps)).resolves.toBe(
      'REAL_FAILURE_NO_RETRY'
    );
    expect(deps.sleep).not.toHaveBeenCalled();
    expect(reran(deps)).toBe(false);
  });
});

describe('gitHubApi', () => {
  it('calls the repository API with the token and reads the JSON', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({ commit: { sha: SHA } })
    );
    const api = gitHubApi('owner/repo', 'token-value', fetchImpl);
    await expect(api('/branches/main')).resolves.toEqual({
      commit: { sha: SHA },
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.github.com/repos/owner/repo/branches/main');
    expect(init?.method).toBe('GET');
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer token-value',
    });
  });

  it('posts the re-run and reads its empty answer', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 201 })
    );
    const api = gitHubApi('owner/repo', 'token-value', fetchImpl);
    await expect(
      api('/actions/runs/1/rerun-failed-jobs', { method: 'POST' })
    ).resolves.toBeNull();
    expect(fetchImpl.mock.calls[0][1]?.method).toBe('POST');
  });

  it('answers a 204 with nothing', async () => {
    const api = gitHubApi(
      'owner/repo',
      'token-value',
      vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }))
    );
    await expect(api('/x')).resolves.toBeNull();
  });

  it('rejects any status that is not a 2xx', async () => {
    const api = gitHubApi(
      'owner/repo',
      'token-value',
      vi.fn<typeof fetch>(async () => new Response('no', { status: 403 }))
    );
    await expect(api('/branches/main')).rejects.toThrow(
      'GitHub answered 403 for /branches/main'
    );
  });
});

describe('markerReader', () => {
  it('downloads one artifact with gh and reads its marker', async () => {
    const gh = vi.fn(async () => true);
    const read = vi.fn(() => '{"x":1}');
    const reader = markerReader('owner/repo', '/runner/temp/retry', gh, read);
    await expect(
      reader(7, 'apiv1-net-failure-site-build-attempt-1')
    ).resolves.toBe('{"x":1}');
    expect(gh).toHaveBeenCalledWith([
      'run',
      'download',
      '7',
      '-R',
      'owner/repo',
      '-n',
      'apiv1-net-failure-site-build-attempt-1',
      '-D',
      expect.stringContaining('apiv1-net-failure-site-build-attempt-1'),
    ]);
  });

  it('answers null when the artifact does not exist or holds no marker', async () => {
    const missing = markerReader(
      'owner/repo',
      '/runner/temp',
      async () => false
    );
    await expect(missing(7, 'a')).resolves.toBeNull();
    const empty = markerReader(
      'owner/repo',
      '/runner/temp',
      async () => true,
      () => {
        throw new Error('ENOENT');
      }
    );
    await expect(empty(7, 'a')).resolves.toBeNull();
  });
});
