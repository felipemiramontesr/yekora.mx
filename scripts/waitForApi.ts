/**
 * FC 104 F0 (T1.2 · T2.1) · Waits until apiv1.yekora.mx serves this commit, healthy and with its
 * database, and leaves the network marker when the API could not be reached at all.
 *
 * deploy.yml waits in api-release after the bundle is pushed and in hostinger-deployment before
 * the rsync; since FC 107 F2 both wait on the commit status (`--github-status`), and api-release
 * then probes apiv1.yekora.mx itself (C3). Each request to `/health` is bounded to 10 s; the waits
 * follow `scripts/lib/apiHealthPoll.ts` (3, 6, 12, then 15 s, cut to the budget). When the budget
 * runs out it prints DNS and IPv4/IPv6 reachability (FC 026 Enmienda 9), and only when the last
 * request failed on the network it writes `$RUNNER_TEMP/apiv1-failure.json`; an API that answered
 * with another sha, another status or a 4xx/5xx never leaves one.
 *
 * Usage:
 * - `bun scripts/waitForApi.ts --url https://apiv1.yekora.mx --sha <sha> --max-seconds 300`
 * - `bun scripts/waitForApi.ts --probe-exit <code>`: the smoke's `probe` hands over curl's exit
 *   code; 7 (could not connect) and 28 (timed out) leave the marker, anything else does not.
 * - `bun scripts/waitForApi.ts --origin-valid`: exits 0 when `APIV1_ORIGIN_IP` is a public IPv4,
 *   so the smoke's `probe` may take the origin road (FC 104 T1.3 O); prints nothing.
 * - `bun scripts/waitForApi.ts --github-status --repo <owner/name> --sha <sha> --max-seconds 300`
 *   (FC 107 F2, T1.4): waits for the commit status `yekora/api-release` the App sets once
 *   Hostinger serves the commit, read from api.github.com with GITHUB_TOKEN; it never reaches
 *   apiv1.yekora.mx and never leaves the marker (scripts/lib/apiStatusPoll.ts).
 * - `bun scripts/waitForApi.ts --ssh-exit <code> --ssh-stderr-file <path>` (FC 108 T2.2):
 *   hostinger-deployment hands over the exit code and the stderr of the SSH connection it could
 *   not open before the rsync; only a transient network failure (scripts/lib/sshConnectGate.ts)
 *   inside that job leaves the marker. An unreadable stderr leaves none.
 *
 * FC 104 F1 (T1.3): every request to apiv1.yekora.mx takes the origin road when the
 * `APIV1_ORIGIN_IP` secret allows it, and the CDN when it does not or the origin fails.
 *
 * @module
 */
import { spawnSync } from 'node:child_process';
import {
  decideHealthWait,
  HEALTH_BUDGET_MS,
  nextWaitMs,
  writeNetFailure,
  type NetFailureReason,
} from './lib/apiHealthPoll';
import { closeSync, openSync, readSync } from 'node:fs';
import { isRepository } from '../apps/api/src/services/githubApp';
import { waitForReleaseStatus } from './lib/apiStatusPoll';
import { isValidPublicOriginIp, originFetch } from './lib/originFetch';
import {
  classifySshConnectError,
  decideSshConnectRetry,
} from './lib/sshConnectGate';

/** One request to `/health` must never hold the job: ten seconds, as the curl it replaces. */
const REQUEST_TIMEOUT_MS = 10_000;

/** What one request to `/health` proved. */
type Probe =
  | { kind: 'healthy'; line: string }
  | { kind: 'answered'; line: string }
  | { kind: 'network'; reason: NetFailureReason; line: string };

/** The answer of `/health`, as far as the wait reads it. */
interface Health {
  status?: unknown;
  db?: unknown;
  sha?: unknown;
}

/** What the wait needs from the outside; injectable for tests. */
export interface WaitDeps {
  /** `fetch`. */
  fetchImpl: typeof fetch;
  /** Waits a number of milliseconds. */
  sleep: (ms: number) => Promise<void>;
  /** The clock, in milliseconds. */
  now: () => number;
  /** Prints one line. */
  log: (line: string) => void;
  /** Prints DNS and IPv4/IPv6 reachability of the API's host. */
  diagnose: (apiUrl: string) => void;
  /** Leaves the network marker; returns its path, or `null` outside a real run. */
  mark: (reason: NetFailureReason) => string | null;
}

/** What the wait was asked. */
export interface WaitInput {
  /** Origin of the API, without a trailing slash. */
  apiUrl: string;
  /** The commit the API must serve. */
  expectedSha: string;
  /** The budget, in milliseconds; 300 s by default. */
  budgetMs?: number;
}

/** How the wait ended. */
export type WaitOutcome =
  { ok: true; seconds: number } | { ok: false; marker: string | null };

/**
 * Whether an error is a timeout rather than a connection that failed.
 *
 * @param error - What `fetch` threw.
 */
function isTimeout(error: unknown): boolean {
  const { name, code } = error as Error & { code?: unknown };
  return (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    code === 'ETIMEDOUT' ||
    code === 'ConnectionTimedOut'
  );
}

/** Asks `/health` once and says what the answer proved. */
async function probeHealth(
  { apiUrl, expectedSha }: WaitInput,
  fetchImpl: typeof fetch
): Promise<Probe> {
  let answer: Response;
  try {
    answer = await fetchImpl(`${apiUrl}/health`, {
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const timeout = isTimeout(error);
    return {
      kind: 'network',
      reason: timeout ? 'APIV1_CONNECT_TIMEOUT' : 'APIV1_CONNECT_REFUSED',
      line: `network ${timeout ? 'timeout' : 'failure'} (${(error as Error).name})`,
    };
  }
  const health = (await answer.json().catch(() => null)) as Health | null;
  if (
    answer.status === 200 &&
    health?.status === 'ok' &&
    health.db === 'connected' &&
    health.sha === expectedSha
  ) {
    return { kind: 'healthy', line: `HTTP 200 (sha ${expectedSha})` };
  }
  return {
    kind: 'answered',
    line: `HTTP ${answer.status} (status ${String(health?.status)}, db ${String(health?.db)}, sha ${String(health?.sha)})`,
  };
}

/** One round of the wait: a request, then the verdict of T1.2 and, if it allows, the next one. */
async function waitRound(
  input: WaitInput,
  deps: WaitDeps,
  start: number,
  round: number
): Promise<WaitOutcome> {
  const budget = input.budgetMs ?? HEALTH_BUDGET_MS;
  const probe = await probeHealth(input, deps.fetchImpl);
  const elapsed = deps.now() - start;
  const verdict = decideHealthWait(probe.kind !== 'healthy', elapsed < budget);
  if (verdict === 'API_HEALTHY_SHA_MATCH') {
    const seconds = Math.round(elapsed / 1000);
    deps.log(
      `[WAIT_API] OK ${input.apiUrl} serves ${input.expectedSha} after ${seconds} s (${round + 1} request(s))`
    );
    return { ok: true, seconds };
  }
  if (verdict === 'API_HEALTH_DEADLINE_EXCEEDED') {
    deps.log(
      `FATAL: ${input.apiUrl} does not serve ${input.expectedSha} after ${Math.round(budget / 1000)} s; last answer: ${probe.line}. Network diagnosis:`
    );
    deps.diagnose(input.apiUrl);
    const marker = probe.kind === 'network' ? deps.mark(probe.reason) : null;
    if (marker) deps.log(`[WAIT_API] network marker written: ${marker}`);
    return { ok: false, marker };
  }
  const wait = nextWaitMs(round, elapsed, budget);
  deps.log(
    `[WAIT_API_RETRY] request ${round + 1}: ${probe.line}; next in ${wait / 1000} s`
  );
  await deps.sleep(wait);
  return waitRound(input, deps, start, round + 1);
}

/**
 * Waits until the API serves the expected commit, healthy and with its database (FC 104 T1.2).
 * Never throws.
 *
 * @param input - The API, the commit and the budget.
 * @param deps - fetch, the clock, the log, the diagnosis and the marker.
 * @returns `ok` with the seconds it took, or the marker left (if any) when the budget ran out.
 */
export function waitForApi(
  input: WaitInput,
  deps: WaitDeps
): Promise<WaitOutcome> {
  return waitRound(input, deps, deps.now(), 0);
}

/**
 * The network marker a curl exit code leaves (FC 104 T2.2): 7 could not connect, 28 timed out.
 *
 * @param exitCode - curl's exit code, as text.
 * @returns The reason, or `null` for any other code.
 */
export function reasonOfCurlExit(exitCode: string): NetFailureReason | null {
  if (exitCode === '7') return 'APIV1_CONNECT_REFUSED';
  if (exitCode === '28') return 'APIV1_CONNECT_TIMEOUT';
  return null;
}

/** The job whose SSH connection to Hostinger may leave the marker (FC 108 T2.2). */
const SSH_MARKER_JOB = 'hostinger-deployment';

/**
 * The network marker an SSH connection that could not be opened leaves (FC 108 T1.1 · T2.2).
 * The workflow calls it once its attempts ran out before the rsync, so only N decides: B holds and
 * A is spent, and T1.1 must answer `SSH_NETWORK_EXHAUSTED_MARK`.
 *
 * @param exitCode - The exit code of ssh or rsync, as text.
 * @param stderr - What the call printed, or `null` when it could not be read (fails closed).
 * @param job - `GITHUB_JOB`; only hostinger-deployment leaves an SSH marker.
 * @returns The reason, or `null` when no marker may be left.
 */
export function reasonOfSshExit(
  exitCode: string,
  stderr: string | null,
  job: string | undefined
): NetFailureReason | null {
  if (stderr === null || job !== SSH_MARKER_JOB) return null;
  const reason = classifySshConnectError(exitCode, stderr);
  const verdict = decideSshConnectRetry(reason !== null, true, false);
  return verdict === 'SSH_NETWORK_EXHAUSTED_MARK' ? reason : null;
}

/** The most of ssh's stderr that is read: its last words fit many times over. */
const STDERR_LIMIT_BYTES = 16_384;

/**
 * Reads the first block of a stderr file, bounded so a runaway log cannot hold the job.
 *
 * @param path - The file ssh's stderr went to.
 * @returns Its text, or `null` when it does not exist or cannot be read.
 */
export function readStderrBlock(path: string): string | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const buffer = Buffer.alloc(STDERR_LIMIT_BYTES);
    const read = readSync(fd, buffer, 0, STDERR_LIMIT_BYTES, 0);
    return buffer.subarray(0, read).toString('utf8');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** The arguments of one run of the script. */
export type WaitArgs =
  | { mode: 'wait'; apiUrl: string; expectedSha: string; budgetMs: number }
  | {
      mode: 'github-status';
      repository: string;
      expectedSha: string;
      budgetMs: number;
    }
  | { mode: 'probe-exit'; exitCode: string }
  | { mode: 'ssh-exit'; exitCode: string; stderrFile: string }
  | { mode: 'origin-valid' }
  | null;

/**
 * Reads the command line.
 *
 * @param argv - The arguments after the script's path.
 * @returns What to do, or `null` when the arguments are incomplete.
 */
export function argsOf(argv: readonly string[]): WaitArgs {
  const value = (flag: string): string | undefined => {
    const at = argv.indexOf(flag);
    return at === -1 ? undefined : argv[at + 1];
  };
  if (argv.includes('--origin-valid')) return { mode: 'origin-valid' };
  const exitCode = value('--probe-exit');
  if (exitCode !== undefined) return { mode: 'probe-exit', exitCode };
  const sshExit = value('--ssh-exit');
  if (sshExit !== undefined) {
    const stderrFile = value('--ssh-stderr-file');
    return stderrFile
      ? { mode: 'ssh-exit', exitCode: sshExit, stderrFile }
      : null;
  }
  const expectedSha = value('--sha');
  const seconds = Number(value('--max-seconds'));
  if (!expectedSha || !Number.isInteger(seconds) || seconds <= 0) return null;
  if (argv.includes('--github-status')) {
    const repository = value('--repo');
    if (
      !repository ||
      !isRepository(repository) ||
      !/^[0-9a-f]{40}$/.test(expectedSha)
    ) {
      return null;
    }
    return {
      mode: 'github-status',
      repository,
      expectedSha,
      budgetMs: seconds * 1000,
    };
  }
  const apiUrl = value('--url');
  if (!apiUrl) return null;
  return {
    mode: 'wait',
    apiUrl: apiUrl.replace(/\/$/, ''),
    expectedSha,
    budgetMs: seconds * 1000,
  };
}

/** Runs one command of the diagnosis, its output straight to the log. */
function run(command: string, args: readonly string[]): boolean {
  return spawnSync(command, args, { stdio: 'inherit' }).status === 0;
}

/**
 * Prints DNS and IPv4/IPv6 reachability of the API's host, so a blocked runner, an IPv6 route and
 * a down server read differently (FC 026 Enmienda 9).
 *
 * @param apiUrl - Origin of the API.
 * @param runCommand - How to run one command; the real one by default.
 * @param log - Where a failed check is said.
 */
export function diagnoseNetwork(
  apiUrl: string,
  runCommand: (command: string, args: readonly string[]) => boolean = run,
  log: (line: string) => void = console.log
): void {
  const { hostname } = new URL(apiUrl);
  if (!runCommand('getent', ['ahosts', hostname])) log('DNS: no answer');
  for (const family of ['4', '6'] as const) {
    const reached = runCommand('curl', [
      `-${family}`,
      '-v',
      '--connect-timeout',
      '5',
      '--max-time',
      '10',
      '-o',
      '/dev/null',
      `${apiUrl}/health`,
    ]);
    if (!reached) log(`IPv${family}: unreachable`);
  }
}

if (import.meta.main) {
  const args = argsOf(process.argv.slice(2));
  if (args === null) {
    console.error(
      'Usage: bun scripts/waitForApi.ts --url <origin> --sha <sha> --max-seconds <n> | --github-status --repo <owner/name> --sha <sha> --max-seconds <n> | --probe-exit <code> | --ssh-exit <code> --ssh-stderr-file <path>'
    );
    process.exit(1);
  }
  if (args.mode === 'origin-valid') {
    process.exit(isValidPublicOriginIp(process.env.APIV1_ORIGIN_IP) ? 0 : 1);
  }
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
  if (args.mode === 'github-status') {
    const outcome = await waitForReleaseStatus(args, {
      fetchImpl: fetch,
      token: process.env.GITHUB_TOKEN ?? '',
      sleep,
      now: () => Date.now(),
      log: (line) => console.log(line),
    });
    process.exit(outcome.ok ? 0 : 1);
  }
  const mark = (reason: NetFailureReason) =>
    writeNetFailure(reason, process.env);
  if (args.mode === 'probe-exit') {
    const reason = reasonOfCurlExit(args.exitCode);
    const marker = reason ? mark(reason) : null;
    console.log(
      marker
        ? `[WAIT_API] curl exit ${args.exitCode}: network marker written: ${marker}`
        : `[WAIT_API] curl exit ${args.exitCode}: not a network failure, no marker`
    );
    process.exit(0);
  }
  if (args.mode === 'ssh-exit') {
    const reason = reasonOfSshExit(
      args.exitCode,
      readStderrBlock(args.stderrFile),
      process.env.GITHUB_JOB
    );
    const marker = reason ? mark(reason) : null;
    console.log(
      marker
        ? `[SSH_CONNECT] ssh exit ${args.exitCode}: ${reason}, network marker written: ${marker}`
        : `[SSH_CONNECT] ssh exit ${args.exitCode}: not a network failure before the transfer, no marker`
    );
    process.exit(0);
  }
  const outcome = await waitForApi(args, {
    fetchImpl: originFetch({
      originIp: process.env.APIV1_ORIGIN_IP,
      maxSeconds: 10,
      onRoute: (code, detail) => console.log(`[ORIGIN] ${code} ${detail}`),
    }),
    sleep,
    now: () => Date.now(),
    log: (line) => console.log(line),
    diagnose: (apiUrl) => diagnoseNetwork(apiUrl),
    mark,
  });
  process.exit(outcome.ok ? 0 : 1);
}
