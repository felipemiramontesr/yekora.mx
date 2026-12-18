import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  argsOf,
  diagnoseNetwork,
  readStderrBlock,
  reasonOfCurlExit,
  reasonOfSshExit,
  waitForApi,
  type WaitDeps,
} from './waitForApi';

const API = 'https://apiv1.yekora.mx';
const SHA = 'a'.repeat(40);
const HEALTHY = { status: 'ok', db: 'connected', sha: SHA };

/** A clock that moves only when the wait sleeps, plus every other dependency as a spy. */
function harness(fetchImpl: WaitDeps['fetchImpl']) {
  let clock = 1_000_000;
  const deps = {
    fetchImpl,
    sleep: vi.fn(async (ms: number) => {
      clock += ms;
    }),
    now: () => clock,
    log: vi.fn(),
    diagnose: vi.fn(),
    mark: vi.fn(() => '/runner/tmp/apiv1-failure.json'),
  } satisfies WaitDeps;
  return deps;
}

/** A fetch that answers `/health` with this status and body every time. */
function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(async () =>
    Response.json(body as object, { status })
  );
}

/** An error the way fetch throws it. */
function failure(name: string, code?: string): Error {
  return Object.assign(new Error(name), { name, code });
}

describe('waitForApi (FC 104 T1.2 · T2.1)', () => {
  it('ends at once when the API serves this commit, healthy, with a bounded request', async () => {
    const fetchImpl = answering(200, HEALTHY);
    const deps = harness(fetchImpl);
    await expect(
      waitForApi({ apiUrl: API, expectedSha: SHA }, deps)
    ).resolves.toEqual({ ok: true, seconds: 0 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${API}/health`);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(deps.sleep).not.toHaveBeenCalled();
    expect(deps.log).toHaveBeenCalledWith(
      `[WAIT_API] OK ${API} serves ${SHA} after 0 s (1 request(s))`
    );
  });

  it('waits 3, 6, 12, then 15 s while the API serves the previous commit', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...HEALTHY, sha: 'old' }))
      .mockRejectedValueOnce(failure('TimeoutError'))
      .mockResolvedValueOnce(
        Response.json(
          { status: 'degraded', db: 'unreachable' },
          { status: 503 }
        )
      )
      .mockResolvedValueOnce(new Response('starting'))
      .mockResolvedValueOnce(Response.json(HEALTHY));
    const deps = harness(fetchImpl);
    await expect(
      waitForApi({ apiUrl: API, expectedSha: SHA }, deps)
    ).resolves.toEqual({ ok: true, seconds: 36 });
    expect(deps.sleep.mock.calls).toEqual([
      [3_000],
      [6_000],
      [12_000],
      [15_000],
    ]);
    expect(deps.log.mock.calls.map(([line]) => line).slice(0, 4)).toEqual([
      '[WAIT_API_RETRY] request 1: HTTP 200 (status ok, db connected, sha old); next in 3 s',
      '[WAIT_API_RETRY] request 2: network timeout (TimeoutError); next in 6 s',
      '[WAIT_API_RETRY] request 3: HTTP 503 (status degraded, db unreachable, sha undefined); next in 12 s',
      '[WAIT_API_RETRY] request 4: HTTP 200 (status undefined, db undefined, sha undefined); next in 15 s',
    ]);
    expect(deps.mark).not.toHaveBeenCalled();
  });

  it('asks at most 23 times in 300 s, then diagnoses and leaves the marker on a timeout', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValue(failure('TimeoutError'));
    const deps = harness(fetchImpl);
    await expect(
      waitForApi({ apiUrl: API, expectedSha: SHA }, deps)
    ).resolves.toEqual({
      ok: false,
      marker: '/runner/tmp/apiv1-failure.json',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(23);
    expect(deps.diagnose).toHaveBeenCalledWith(API);
    expect(deps.mark).toHaveBeenCalledWith('APIV1_CONNECT_TIMEOUT');
    expect(deps.log).toHaveBeenCalledWith(
      `FATAL: ${API} does not serve ${SHA} after 300 s; last answer: network timeout (TimeoutError). Network diagnosis:`
    );
  });

  it.each([
    ['a refused connection', failure('Error', 'ConnectionRefused')],
    ['a fetch TypeError', new TypeError('fetch failed')],
  ])('leaves the refused marker for %s', async (_case, error) => {
    const deps = harness(vi.fn<typeof fetch>().mockRejectedValue(error));
    await waitForApi({ apiUrl: API, expectedSha: SHA, budgetMs: 10_000 }, deps);
    expect(deps.mark).toHaveBeenCalledWith('APIV1_CONNECT_REFUSED');
  });

  it.each([
    ['an abort', failure('AbortError')],
    ['ETIMEDOUT', failure('Error', 'ETIMEDOUT')],
    ['a Bun connect timeout', failure('Error', 'ConnectionTimedOut')],
  ])('leaves the timeout marker for %s', async (_case, error) => {
    const deps = harness(vi.fn<typeof fetch>().mockRejectedValue(error));
    await waitForApi({ apiUrl: API, expectedSha: SHA, budgetMs: 10_000 }, deps);
    expect(deps.mark).toHaveBeenCalledWith('APIV1_CONNECT_TIMEOUT');
  });

  it.each([
    ['another commit', answering(200, { ...HEALTHY, sha: 'old' })],
    ['a 500', answering(500, {})],
    ['a 404', answering(404, {})],
  ])(
    'never leaves a marker when the API answered with %s',
    async (_case, fetchImpl) => {
      const deps = harness(fetchImpl);
      await expect(
        waitForApi({ apiUrl: API, expectedSha: SHA, budgetMs: 10_000 }, deps)
      ).resolves.toEqual({ ok: false, marker: null });
      expect(deps.diagnose).toHaveBeenCalled();
      expect(deps.mark).not.toHaveBeenCalled();
    }
  );

  it('says nothing about a marker when the runner could not write one', async () => {
    const deps = harness(
      vi.fn<typeof fetch>().mockRejectedValue(failure('TimeoutError'))
    );
    deps.mark.mockReturnValue(null as unknown as string);
    await expect(
      waitForApi({ apiUrl: API, expectedSha: SHA, budgetMs: 3_000 }, deps)
    ).resolves.toEqual({ ok: false, marker: null });
    expect(
      deps.log.mock.calls.some(([line]) => String(line).includes('marker'))
    ).toBe(false);
  });
});

describe('reasonOfCurlExit (FC 104 T2.2)', () => {
  it.each([
    ['7', 'APIV1_CONNECT_REFUSED'],
    ['28', 'APIV1_CONNECT_TIMEOUT'],
    ['0', null],
    ['22', null],
    ['6', null],
  ])('curl exit %s → %s', (code, reason) => {
    expect(reasonOfCurlExit(code)).toBe(reason);
  });
});

describe('reasonOfSshExit (FC 108 T1.1 · T2.2)', () => {
  const DEPLOY = 'hostinger-deployment';
  const TIMEOUT = 'ssh: connect to host *** port ***: Connection timed out';

  it.each([
    ['255', TIMEOUT, 'HOSTINGER_SSH_TIMEOUT'],
    [
      '255',
      'ssh: connect to host x port 22: Connection refused',
      'HOSTINGER_SSH_REFUSED',
    ],
  ])('ssh exit %s with %j leaves %s in the deploy', (code, stderr, reason) => {
    expect(reasonOfSshExit(code, stderr, DEPLOY)).toBe(reason);
  });

  it.each([
    ['an unreadable stderr', '255', null, DEPLOY],
    ['a host key refusal', '255', 'Host key verification failed.', DEPLOY],
    ['a credential refusal', '255', 'Permission denied (publickey).', DEPLOY],
    ['a FATAL A1', '255', 'FATAL A1: the deploy key opens a shell', DEPLOY],
    ['an rsync that failed with its own code', '12', TIMEOUT, DEPLOY],
    ['another job', '255', TIMEOUT, 'api-release'],
    ['a local run', '255', TIMEOUT, undefined],
  ])('leaves no marker for %s', (_case, code, stderr, job) => {
    expect(reasonOfSshExit(code, stderr, job)).toBeNull();
  });
});

describe('readStderrBlock (FC 108 T2.2)', () => {
  it('reads the file, bounded to its first 16 KiB', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fc108-'));
    try {
      const small = join(dir, 'ssh-connect.err');
      writeFileSync(small, 'Connection timed out\n');
      expect(readStderrBlock(small)).toBe('Connection timed out\n');
      const big = join(dir, 'big.err');
      writeFileSync(big, 'x'.repeat(40_000));
      expect(readStderrBlock(big)).toHaveLength(16_384);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed when the file does not exist or is a folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fc108-'));
    try {
      expect(readStderrBlock(join(dir, 'missing.err'))).toBeNull();
      expect(readStderrBlock(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('argsOf', () => {
  it('reads a wait', () => {
    expect(
      argsOf(['--url', `${API}/`, '--sha', SHA, '--max-seconds', '300'])
    ).toEqual({
      mode: 'wait',
      apiUrl: API,
      expectedSha: SHA,
      budgetMs: 300_000,
    });
  });

  it('reads the check of the origin secret (FC 104 T1.3 O)', () => {
    expect(argsOf(['--origin-valid'])).toEqual({ mode: 'origin-valid' });
  });

  it('reads the exit code of a probe', () => {
    expect(argsOf(['--probe-exit', '28'])).toEqual({
      mode: 'probe-exit',
      exitCode: '28',
    });
  });

  it('reads the exit code and stderr of an SSH connection (FC 108 T2.2)', () => {
    expect(
      argsOf([
        '--ssh-exit',
        '255',
        '--ssh-stderr-file',
        '/runner/tmp/ssh-connect.err',
      ])
    ).toEqual({
      mode: 'ssh-exit',
      exitCode: '255',
      stderrFile: '/runner/tmp/ssh-connect.err',
    });
    expect(argsOf(['--ssh-exit', '255'])).toBeNull();
  });

  it('reads a wait on the commit status (FC 107 T1.4)', () => {
    const sha = 'a'.repeat(40);
    expect(
      argsOf([
        '--github-status',
        '--repo',
        'owner/repo',
        '--sha',
        sha,
        '--max-seconds',
        '300',
      ])
    ).toEqual({
      mode: 'github-status',
      repository: 'owner/repo',
      expectedSha: sha,
      budgetMs: 300_000,
    });
  });

  it.each([
    [['--github-status', '--sha', 'a'.repeat(40), '--max-seconds', '300']],
    [
      [
        '--github-status',
        '--repo',
        '../other',
        '--sha',
        'a'.repeat(40),
        '--max-seconds',
        '300',
      ],
    ],
    [
      [
        '--github-status',
        '--repo',
        'owner/repo',
        '--sha',
        'HEAD',
        '--max-seconds',
        '300',
      ],
    ],
  ])('refuses a status wait without a repository or a full sha %j', (argv) => {
    expect(argsOf(argv)).toBeNull();
  });

  it.each([
    [[]],
    [['--url', API, '--sha', SHA]],
    [['--url', API, '--max-seconds', '300']],
    [['--sha', SHA, '--max-seconds', '300']],
    [['--url', API, '--sha', SHA, '--max-seconds', '0']],
    [['--url', API, '--sha', SHA, '--max-seconds', 'soon']],
  ])('refuses incomplete arguments %j', (argv) => {
    expect(argsOf(argv)).toBeNull();
  });
});

describe('diagnoseNetwork (FC 026 Enmienda 9)', () => {
  it('asks DNS, then IPv4 and IPv6 with bounded curls', () => {
    const runCommand = vi.fn(() => true);
    const log = vi.fn();
    diagnoseNetwork(API, runCommand, log);
    expect(runCommand.mock.calls).toEqual([
      ['getent', ['ahosts', 'apiv1.yekora.mx']],
      [
        'curl',
        [
          '-4',
          '-v',
          '--connect-timeout',
          '5',
          '--max-time',
          '10',
          '-o',
          '/dev/null',
          `${API}/health`,
        ],
      ],
      [
        'curl',
        [
          '-6',
          '-v',
          '--connect-timeout',
          '5',
          '--max-time',
          '10',
          '-o',
          '/dev/null',
          `${API}/health`,
        ],
      ],
    ]);
    expect(log).not.toHaveBeenCalled();
  });

  it('says which check failed', () => {
    const log = vi.fn();
    diagnoseNetwork(API, () => false, log);
    expect(log.mock.calls).toEqual([
      ['DNS: no answer'],
      ['IPv4: unreachable'],
      ['IPv6: unreachable'],
    ]);
  });
});
