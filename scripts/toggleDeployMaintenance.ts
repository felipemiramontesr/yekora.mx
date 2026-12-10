/**
 * FC 099 F2 (T1.3 · T2.6) · Opens or closes the deploy maintenance window of the API.
 *
 * deploy.yml runs it in api-release only when the run was dispatched with
 * `maintenance_window: true`: `start` before the bundle is pushed to the api-release branch (the
 * API still running answers and opens a 15-minute window), `end` once the new API passed its
 * smoke. The API never overwrites nor closes a window the owner opened from the panel
 * (MANUAL_MAINTENANCE_PRESERVED), and a deploy window that is never closed expires by itself.
 *
 * Usage: bun scripts/toggleDeployMaintenance.ts start|end
 * Env: MAINTENANCE_DEPLOY_TOKEN (the secret shared with the API, never printed) and, optionally,
 * MAINTENANCE_API_URL (default https://apiv1.yekora.mx).
 * Prints `[DEPLOY_MAINT_APPLIED]` or `[MANUAL_MAINTENANCE_PRESERVED]` and exits 0; anything else
 * (no token, a refusal, the network, an answer outside the contract) prints why and exits 1.
 *
 * @module
 */
import { deployMaintenanceSchema } from '../lib/account/maintenanceTypes';

/** One call must never hold the release: ten seconds, then it is a failure. */
const TIMEOUT_MS = 10_000;

/** The production API, unless the environment points elsewhere. */
const DEFAULT_API = 'https://apiv1.yekora.mx';

/** What the script was asked to do. */
export type DeployMaintenanceAction = 'start' | 'end';

/** Inputs of {@link toggleDeployMaintenance}. */
export interface ToggleInput {
  /** `start` opens the deploy window, `end` closes it. */
  action: DeployMaintenanceAction;
  /** `MAINTENANCE_DEPLOY_TOKEN`; empty or missing is refused before any call. */
  token: string | undefined;
  /** Origin of the API, without a trailing slash. */
  apiUrl: string;
  /** `fetch`, injectable for tests. */
  fetchImpl?: typeof fetch;
}

/** The outcome: the API's own code, or why the call did not land. */
export type ToggleOutcome =
  | {
      ok: true;
      code: 'DEPLOY_MAINT_APPLIED' | 'MANUAL_MAINTENANCE_PRESERVED';
      endsAt: string | null;
    }
  | { ok: false; reason: string };

/**
 * Reads the action from the command line.
 *
 * @param argv - The arguments after the script's path.
 * @returns `start` or `end`, or `null` for anything else.
 */
export function actionOf(
  argv: readonly string[]
): DeployMaintenanceAction | null {
  const [action] = argv;
  return action === 'start' || action === 'end' ? action : null;
}

/**
 * Asks the API to open or close the deploy window. Never throws.
 *
 * @param input - Action, token, API origin and fetch.
 * @returns The API's verdict, or the reason it could not be had.
 */
export async function toggleDeployMaintenance({
  action,
  token,
  apiUrl,
  fetchImpl = fetch,
}: ToggleInput): Promise<ToggleOutcome> {
  if (!token)
    return { ok: false, reason: 'MAINTENANCE_DEPLOY_TOKEN is not set' };
  let answer: Response;
  try {
    answer = await fetchImpl(
      `${apiUrl}/v1/internal/maintenance/deploy-${action}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }
    );
  } catch (error) {
    return {
      ok: false,
      reason: `network: ${error instanceof Error ? error.name : 'unknown'}`,
    };
  }
  if (!answer.ok) return { ok: false, reason: `HTTP ${answer.status}` };
  const parsed = deployMaintenanceSchema.safeParse(
    await answer.json().catch(() => null)
  );
  return parsed.success
    ? { ok: true, code: parsed.data.code, endsAt: parsed.data.endsAt }
    : { ok: false, reason: 'an answer outside the contract' };
}

/**
 * The line the job prints, never the token.
 *
 * @param action - What was asked.
 * @param outcome - What came back.
 * @returns One line for the log.
 */
export function reportOf(
  action: DeployMaintenanceAction,
  outcome: ToggleOutcome
): string {
  if (!outcome.ok) {
    return `FATAL: deploy maintenance ${action} failed: ${outcome.reason}`;
  }
  const until = outcome.endsAt ? ` until ${outcome.endsAt}` : '';
  return `[${outcome.code}] deploy maintenance ${action}${until}`;
}

if (import.meta.main) {
  const action = actionOf(process.argv.slice(2));
  if (action === null) {
    console.error('Usage: bun scripts/toggleDeployMaintenance.ts start|end');
    process.exit(1);
  }
  const outcome = await toggleDeployMaintenance({
    action,
    token: process.env.MAINTENANCE_DEPLOY_TOKEN,
    apiUrl: (process.env.MAINTENANCE_API_URL ?? DEFAULT_API).replace(/\/$/, ''),
  });
  console.log(reportOf(action, outcome));
  process.exit(outcome.ok ? 0 : 1);
}
