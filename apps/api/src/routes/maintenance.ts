/**
 * The routes of the maintenance mode (FC 099 F1, K-100):
 *
 * - `GET /v1/status`: public and never cached; whether the store is in maintenance, until when and
 *   its message, for the banner of the site. Never the reason, a name or the payments mode.
 * - `GET /v1/admin/maintenance`: the window as the operations console shows it (users:manage).
 * - `POST /v1/admin/maintenance/enable` and `/disable`: with an `Idempotency-Key` and a fresh code
 *   of the authenticator (T1.1). A wrong code is 403 `MAINT_TOTP_FAILED`; a window outside the
 *   rules is 400 `MAINT_WINDOW_INVALID`. Each change is audited and mailed to the owner and the
 *   administrators.
 * - `POST /v1/internal/maintenance/deploy-start` and `/deploy-end`: the deploy's window of fifteen
 *   minutes, with `Authorization: Bearer MAINTENANCE_DEPLOY_TOKEN` (T1.3). Without the token, or
 *   with a wrong one, the answer is always 401 `DEPLOY_TOKEN_INVALID`; a window of the panel is
 *   never overwritten nor closed by a deploy.
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import {
  maintenanceDisableSchema,
  maintenanceEnableSchema,
} from '../../../../lib/account/maintenanceTypes';
import type { ApiConfig } from '../config';
import { problem } from '../lib/problem';
import { recordAudit } from '../services/audit';
import type { Db, Transactional, TxQuery } from '../services/db';
import {
  checkIdempotencyKey,
  type MutationAnswer,
} from '../services/idempotency';
import {
  decideDeployMaintenance,
  decideMaintenanceToggle,
  type ToggleCode,
} from '../services/maintenanceGates';
import {
  deployTokenMatches,
  disableMaintenance,
  enableMaintenance,
  endDeployMaintenance,
  maintenanceStateOf,
  type MaintenanceWatch,
  publicStatusOf,
  readMaintenance,
  startDeployMaintenance,
} from '../services/maintenance';
import { verifyStepUpTotp } from '../services/totpStepUp';
import { refuse, runOnce } from './catalogMutation';

/** Dependencies of the routes. */
interface MaintenanceRouteDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
  /** The identity secrets, for the second factor; null while identity is not configured. */
  auth: ApiConfig['auth'];
  /** `MAINTENANCE_DEPLOY_TOKEN`, or null. */
  deployToken: string | null;
  /** The cached reader of the window, which a change here forgets. */
  watch: MaintenanceWatch;
}

/** HTTP status and title of each refusal of T1.1 the route can reach. */
const REFUSALS: Record<
  Exclude<ToggleCode, 'MAINT_TOGGLE_ALLOWED' | 'PERMISSION_DENIED'>,
  [number, string]
> = {
  MAINT_TOTP_FAILED: [403, 'The second factor failed'],
  MAINT_WINDOW_INVALID: [400, 'The maintenance window is not valid'],
};

/** The code of the authenticator in a body, before the rest is judged (T1.1 judges T before W). */
function totpCodeOf(body: unknown): string | null {
  const code = (body as { totpCode?: unknown } | null)?.totpCode;
  return typeof code === 'string' && /^\d{6}$/.test(code) ? code : null;
}

/** What one toggle does once T1.1 allows it. */
type Toggle = (
  tx: TxQuery,
  body: unknown,
  actor: { userId: string; ip: string | null },
  now: Date
) => Promise<void>;

const enable: Toggle = async (tx, body, actor, now) => {
  await enableMaintenance(
    tx,
    body as z.infer<typeof maintenanceEnableSchema>,
    actor,
    now
  );
};

const disable: Toggle = (tx, _body, actor, now) =>
  disableMaintenance(tx, actor, now);

/**
 * Registers the routes of the maintenance mode.
 *
 * @param app - Fastify instance.
 * @param deps - Database, clock, identity secrets, the deploy's token and the cached reader.
 */
export function registerMaintenanceRoutes(
  app: FastifyInstance,
  deps: MaintenanceRouteDeps
): void {
  app.get('/v1/status', async (_request, reply) => {
    const record = await deps.watch.current();
    reply.header('cache-control', 'no-store');
    return publicStatusOf(record, deps.now());
  });

  app.get('/v1/admin/maintenance', async () =>
    maintenanceStateOf(await readMaintenance(deps.db), deps.now())
  );

  /** One toggle of the panel: the key, the code, the window, and then the change. */
  async function toggle(
    request: FastifyRequest,
    reply: FastifyReply,
    schema: z.ZodType,
    work: Toggle
  ) {
    const key = checkIdempotencyKey(request.headers['idempotency-key']);
    if (key.code !== 'IDEMP_KEY_ACCEPTED') {
      return refuse(reply, 400, 'Idempotency-Key required', key.code);
    }
    if (!deps.auth) {
      return refuse(reply, 503, 'Identity unavailable', 'SERVICE_UNAVAILABLE');
    }
    const { totpKey } = deps.auth;
    const code = totpCodeOf(request.body);
    const sent = await runOnce(
      deps,
      request,
      reply,
      key.key,
      async (tx, userId): Promise<MutationAnswer> => {
        const now = deps.now();
        const actor = { userId, ip: request.ip };
        const stepUp =
          code === null
            ? null
            : await verifyStepUpTotp(tx, { userId, code, totpKey, now });
        const parsed = schema.safeParse(request.body);
        const verdict = decideMaintenanceToggle({
          permission: true,
          totp: stepUp === 'STEP_UP_GRANTED_200',
          window: parsed.success,
        });
        if (verdict !== 'MAINT_TOGGLE_ALLOWED') {
          const refusal = verdict as keyof typeof REFUSALS;
          await recordAudit(tx, {
            userId,
            action: 'MAINTENANCE_TOGGLE_REFUSED',
            entityType: 'maintenance',
            entityId: 'store',
            before: null,
            after: { reason: refusal },
            ip: request.ip,
          });
          const [status, title] = REFUSALS[refusal];
          return { status, body: problem(status, title, refusal) };
        }
        await work(tx, parsed.data, actor, now);
        request.outboxQueued = true;
        return {
          status: 200,
          body: maintenanceStateOf(await readMaintenance(tx), now),
        };
      }
    );
    deps.watch.invalidate();
    return sent;
  }

  app.post('/v1/admin/maintenance/enable', (request, reply) =>
    toggle(request, reply, maintenanceEnableSchema, enable)
  );
  app.post('/v1/admin/maintenance/disable', (request, reply) =>
    toggle(request, reply, maintenanceDisableSchema, disable)
  );

  /** One call of the deploy: the token first (T1.3 K), then the window (T1.3 O). */
  async function deploy(
    request: FastifyRequest,
    reply: FastifyReply,
    work: typeof startDeployMaintenance
  ) {
    if (deps.deployToken === null) {
      request.log.warn(
        { event: 'maintenance.deploy_token_missing' },
        'maintenance.deploy_token_missing'
      );
    }
    const verdict = decideDeployMaintenance({
      token: deployTokenMatches(
        deps.deployToken,
        request.headers.authorization
      ),
      notManual: true,
    });
    if (verdict === 'DEPLOY_TOKEN_INVALID') {
      return refuse(reply, 401, 'Invalid deploy token', verdict);
    }
    const outcome = await deps.db.transaction((tx) =>
      work(tx, request.ip, deps.now())
    );
    deps.watch.invalidate();
    return outcome;
  }

  app.post('/v1/internal/maintenance/deploy-start', (request, reply) =>
    deploy(request, reply, startDeployMaintenance)
  );
  app.post('/v1/internal/maintenance/deploy-end', (request, reply) =>
    deploy(request, reply, endDeployMaintenance)
  );
}
