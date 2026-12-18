/**
 * How the deploy reaches apiv1.yekora.mx (FC 104 F0): the backoff of each wait for `/health`
 * (T1.2) and the marker a job leaves when it failed on the network, which the companion workflow
 * reads to decide a re-run (T1.1 N).
 *
 * A wait polls 3, 6 and 12 s apart, then every 15 s, and the last wait is cut to what is left of
 * the budget: at most 23 requests in 300 s, where a fixed 3 s asked about 100 times from one IP.
 *
 * @module
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/** The budget of one wait for the released API, in milliseconds (FC 026 Enmienda 9). */
export const HEALTH_BUDGET_MS = 300_000;

/** The waits between requests: 3, 6 and 12 s, then 15 s for every one that follows. */
export const HEALTH_STEPS_MS = [3_000, 6_000, 12_000, 15_000] as const;

/** How one request to `/health` ends for the wait (FC 104 T1.2). */
type HealthWaitCode =
  | 'WAIT_NEXT_BACKOFF'
  | 'API_HEALTH_DEADLINE_EXCEEDED'
  | 'API_HEALTHY_SHA_MATCH';

/**
 * Decides what follows one request to `/health` (FC 104 T1.2), judged in order.
 *
 * @param pending - P: the answer does not prove this commit yet (not a 200, not `status: 'ok'`
 *   with `db: 'connected'` and the expected sha, or the network failed).
 * @param withinBudget - D: `elapsedMs < 300_000`.
 * @returns `WAIT_NEXT_BACKOFF` when P ∧ D, otherwise why the wait ends.
 */
export function decideHealthWait(
  pending: boolean,
  withinBudget: boolean
): HealthWaitCode {
  if (!pending) return 'API_HEALTHY_SHA_MATCH';
  if (!withinBudget) return 'API_HEALTH_DEADLINE_EXCEEDED';
  return 'WAIT_NEXT_BACKOFF';
}

/**
 * The wait before the next request: the step of this round, cut to what is left of the budget,
 * so no request falls after the deadline.
 *
 * @param round - How many waits came before this one, from 0.
 * @param elapsedMs - Time spent since the wait began.
 * @param budgetMs - The budget of the wait; 300 s by default.
 * @returns Milliseconds to wait; 0 once the budget is spent.
 */
export function nextWaitMs(
  round: number,
  elapsedMs: number,
  budgetMs: number = HEALTH_BUDGET_MS
): number {
  const step = HEALTH_STEPS_MS[Math.min(round, HEALTH_STEPS_MS.length - 1)];
  return Math.max(0, Math.min(step, budgetMs - elapsedMs));
}

/**
 * The jobs of deploy.yml that may leave a network marker, by their id. FC 107 F2: api-release,
 * which pushes the release and probes apiv1.yekora.mx from outside (C3); the site build reads
 * catalog-data from api.github.com instead. FC 108 T2.2: hostinger-deployment, only when its SSH
 * connection to Hostinger failed before the rsync transfer (scripts/lib/sshConnectGate.ts).
 */
export const NETWORK_JOBS = ['api-release', 'hostinger-deployment'] as const;

/** Why a job failed on the network (FC 104 T1.1 N, FC 108 T1.1 N); nothing else leaves a marker. */
export const NET_FAILURE_REASONS = [
  'CATALOG_NET_EXHAUSTED',
  'APIV1_CONNECT_TIMEOUT',
  'APIV1_CONNECT_REFUSED',
  'HOSTINGER_SSH_TIMEOUT',
  'HOSTINGER_SSH_REFUSED',
] as const;

/** Why a job failed on the network. */
export type NetFailureReason = (typeof NET_FAILURE_REASONS)[number];

/** The marker a job leaves in `$RUNNER_TEMP/apiv1-failure.json`, tied to its run and attempt. */
export const netFailureSchema = z.strictObject({
  reason: z.enum(NET_FAILURE_REASONS),
  job: z.enum(NETWORK_JOBS),
  runId: z.number().int().positive(),
  runAttempt: z.number().int().positive(),
});

/** The marker of one job that failed on the network. */
export type NetFailure = z.infer<typeof netFailureSchema>;

/** The file name of the marker inside `$RUNNER_TEMP`. */
export const NET_FAILURE_FILE = 'apiv1-failure.json';

/** The variables of the runner the marker is built from. */
type RunnerEnv = Readonly<Record<string, string | undefined>>;

/**
 * Builds the marker of this job from the runner's variables.
 *
 * @param reason - Why the job failed on the network.
 * @param env - `GITHUB_JOB`, `GITHUB_RUN_ID` and `GITHUB_RUN_ATTEMPT`.
 * @returns The marker, or `null` outside a job of {@link NETWORK_JOBS} in a real run.
 */
export function netFailureOf(
  reason: NetFailureReason,
  env: RunnerEnv
): NetFailure | null {
  const parsed = netFailureSchema.safeParse({
    reason,
    job: env.GITHUB_JOB,
    runId: Number(env.GITHUB_RUN_ID),
    runAttempt: Number(env.GITHUB_RUN_ATTEMPT),
  });
  return parsed.success ? parsed.data : null;
}

/** Writes one file; injectable for tests. */
type WriteFile = (path: string, text: string) => void;

/** Creates the folder and writes the file. */
function writeWithFolder(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

/**
 * Leaves the marker in `$RUNNER_TEMP`, so the job's artifact carries it to the companion workflow.
 *
 * @param reason - Why the job failed on the network.
 * @param env - The runner's variables; nothing is written without `RUNNER_TEMP` (a local run).
 * @param write - How to write the file.
 * @returns The path written, or `null` when there was nothing to write.
 */
export function writeNetFailure(
  reason: NetFailureReason,
  env: RunnerEnv,
  write: WriteFile = writeWithFolder
): string | null {
  const marker = netFailureOf(reason, env);
  if (!env.RUNNER_TEMP || !marker) return null;
  const path = join(env.RUNNER_TEMP, NET_FAILURE_FILE);
  write(path, JSON.stringify(marker));
  return path;
}
