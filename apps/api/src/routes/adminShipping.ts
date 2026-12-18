/**
 * The shipping console API (FC 061 F1): `/v1/admin/shipping`.
 *
 * The guard of app.ts checks the session, the authenticator and `shipping:manage` first (T2.4:
 * 401, 403 SECOND_FACTOR_REQUIRED, 403 PERMISSION_DENIED). Then:
 *
 * - `GET /v1/admin/shipping` reads the configuration, the catalogs and the rate of each state.
 * - `PUT /v1/admin/shipping/config` (T1.1) sets the active strategy and free shipping.
 * - `PUT /v1/admin/shipping/rules` (T1.2) replaces the rate of the 32 states, atomically.
 * - `PUT /v1/admin/shipping/weight-rules` (FC 110 T1.1) replaces the weight brackets, atomically.
 * Writes run once per `Idempotency-Key`, in the order key, payload, mutation, and record their
 * `audit_log` entry in the same transaction (T2.3).
 *
 * @module
 */
import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import {
  type ShippingAdminView,
  shippingAdminViewSchema,
  shippingConfigRequestSchema,
  shippingRulesRequestSchema,
  shippingWeightRulesRequestSchema,
} from '../../../../lib/account/shippingAdminTypes';
import { problem } from '../lib/problem';
import type { Db, Transactional, TxQuery } from '../services/db';
import {
  checkIdempotencyKey,
  type MutationAnswer,
} from '../services/idempotency';
import {
  readShippingAdmin,
  type ShippingRefusal,
  updateShippingConfig,
  updateShippingRules,
  updateShippingWeightRules,
} from '../services/shippingAdmin';
import { refuse, runOnce } from './catalogMutation';

/** Dependencies of the shipping console. */
interface AdminShippingDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
}

/** Status and title of each refusal of a write. */
const REFUSALS: Readonly<Record<ShippingRefusal, readonly [number, string]>> = {
  SHIPPING_STRATEGY_UNAVAILABLE: [409, 'The strategy has no active rates'],
  SHIPPING_STRATEGY_UNSUPPORTED: [
    409,
    'The console does not administer that strategy',
  ],
  INVALID_REQUEST: [400, 'Invalid request'],
  SHIPPING_ZONE_UNKNOWN: [400, 'Unknown state'],
  WEIGHT_BRACKETS_COUNT_REJECT: [400, 'From 1 to 20 weight brackets'],
  WEIGHT_BRACKET_RANGE_REJECT: [
    400,
    'A bracket ends at or below its start, or is open before the last one',
  ],
  WEIGHT_BRACKETS_START_REJECT: [400, 'The first bracket starts at 0 g'],
  WEIGHT_BRACKETS_CONTIGUITY_REJECT: [
    400,
    'Each bracket starts where the one before ends',
  ],
};

/** The answer of a write: the view after it (200), or its refusal. */
function answerOf(
  outcome: ShippingAdminView | ShippingRefusal
): MutationAnswer {
  if (typeof outcome !== 'string') return { status: 200, body: outcome };
  const [status, title] = REFUSALS[outcome];
  return { status, body: problem(status, title, outcome) };
}

/**
 * Registers the shipping console.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
 */
export function registerAdminShippingRoutes(
  app: FastifyInstance,
  deps: AdminShippingDeps
): void {
  app.get('/v1/admin/shipping', async () =>
    shippingAdminViewSchema.parse(await readShippingAdmin(deps.db))
  );

  /** One write: key, then payload, then the change in its transaction, once per key. */
  function write<T>(
    path: string,
    schema: z.ZodType<T>,
    update: (
      tx: TxQuery,
      body: T,
      actor: { userId: string; ip: string }
    ) => Promise<ShippingAdminView | ShippingRefusal>
  ): void {
    app.put(path, async (request, reply) => {
      const key = checkIdempotencyKey(request.headers['idempotency-key']);
      if (key.code !== 'IDEMP_KEY_ACCEPTED') {
        return refuse(reply, 400, 'Idempotency-Key required', key.code);
      }
      const body = schema.safeParse(request.body);
      if (!body.success) {
        return refuse(reply, 400, 'Invalid request', 'INVALID_REQUEST');
      }
      return runOnce(deps, request, reply, key.key, async (tx, userId) =>
        answerOf(await update(tx, body.data, { userId, ip: request.ip }))
      );
    });
  }

  write(
    '/v1/admin/shipping/config',
    shippingConfigRequestSchema,
    updateShippingConfig
  );
  write(
    '/v1/admin/shipping/rules',
    shippingRulesRequestSchema,
    updateShippingRules
  );
  write(
    '/v1/admin/shipping/weight-rules',
    shippingWeightRulesRequestSchema,
    updateShippingWeightRules
  );
}
