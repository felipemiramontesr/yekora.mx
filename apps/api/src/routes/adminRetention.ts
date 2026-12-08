/**
 * The legal retention of orders in the panel (FC 095 F1, K-96): `/v1/admin/retention/*`, for the
 * holder of `orders:retention`, which only the owner has. app.ts checks the session, the second
 * factor and that permission before anything here runs.
 *
 * - `GET …/preview` shows the batch the next purge would take: how many orders are due, since
 *   when and which. It never writes.
 * - `PATCH …/orders/:order_number/legal-hold` holds an order back with a reason, or lifts the hold:
 *   a held order is never erased.
 * - `POST …/purge` erases the batch for real, once per `Idempotency-Key`, and only when the body
 *   says a backup was taken first (400 `RETENTION_BACKUP_NOT_CONFIRMED`).
 *
 * What may go is decided by `retentionGates` (T1.1); the erasure is the transaction of
 * `services/orderRetention`.
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  legalHoldParams,
  legalHoldRequestSchema,
  legalHoldSavedSchema,
  retentionPreviewQuery,
  retentionPreviewSchema,
  retentionPurgedSchema,
  retentionPurgeRequestSchema,
} from '../../../../lib/account/retentionTypes';
import { problem } from '../lib/problem';
import type { Db, Transactional } from '../services/db';
import { checkIdempotencyKey } from '../services/idempotency';
import {
  previewEligibleOrders,
  purgeEligibleOrders,
  setOrderLegalHold,
} from '../services/orderRetention';
import { refuse, runOnce } from './catalogMutation';

/** Dependencies of the retention routes. */
interface RetentionDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
}

/** The size of a batch when the owner names none, and the most there can be. */
const DEFAULT_BATCH = 100;

/** The key of a write, or the refusal already sent. */
function keyOf(request: FastifyRequest, reply: FastifyReply): string | null {
  const key = checkIdempotencyKey(request.headers['idempotency-key']);
  if (key.code === 'IDEMP_KEY_ACCEPTED') return key.key;
  refuse(reply, 400, 'Idempotency-Key required', key.code);
  return null;
}

/**
 * Registers the three retention routes.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
 */
export function registerRetentionRoutes(
  app: FastifyInstance,
  deps: RetentionDeps
): void {
  app.get('/v1/admin/retention/preview', async (request, reply) => {
    const query = retentionPreviewQuery.safeParse(request.query);
    if (!query.success) {
      return refuse(reply, 400, 'Invalid query', 'INVALID_QUERY_PARAMS');
    }
    const preview = await previewEligibleOrders(
      deps.db,
      deps.now(),
      query.data.limit ?? DEFAULT_BATCH
    );
    return retentionPreviewSchema.parse({
      ...preview,
      cutoff: preview.cutoff.toISOString(),
      oldest: preview.oldest?.toISOString() ?? null,
      newest: preview.newest?.toISOString() ?? null,
    });
  });

  app.patch(
    '/v1/admin/retention/orders/:order_number/legal-hold',
    async (request, reply) => {
      const key = keyOf(request, reply);
      if (key === null) return reply;
      const params = legalHoldParams.safeParse(request.params);
      const body = legalHoldRequestSchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return refuse(reply, 400, 'Invalid legal hold', 'INVALID_REQUEST');
      }
      return runOnce(deps, request, reply, key, async (tx, userId) => {
        const refusal = await setOrderLegalHold(
          tx,
          params.data.order_number,
          body.data.hold,
          body.data.reason,
          { userId, ip: request.ip }
        );
        if (refusal === 'ORDER_NOT_FOUND') {
          return {
            status: 404,
            body: problem(404, 'Order not found', refusal),
          };
        }
        if (refusal !== null) {
          return {
            status: 400,
            body: problem(400, 'A reason of a few words is required', refusal),
          };
        }
        return {
          status: 200,
          body: legalHoldSavedSchema.parse({
            orderNumber: params.data.order_number,
            legalHold: body.data.hold,
          }),
        };
      });
    }
  );

  app.post('/v1/admin/retention/purge', async (request, reply) => {
    const key = keyOf(request, reply);
    if (key === null) return reply;
    const body = retentionPurgeRequestSchema.safeParse(request.body);
    if (!body.success) {
      return refuse(reply, 400, 'Invalid purge', 'INVALID_REQUEST');
    }
    if (!body.data.confirmBackupTaken) {
      return refuse(
        reply,
        400,
        'Confirm that a backup was taken first',
        'RETENTION_BACKUP_NOT_CONFIRMED'
      );
    }
    return runOnce(deps, request, reply, key, async (tx, userId) => ({
      status: 200,
      body: retentionPurgedSchema.parse({
        purged: await purgeEligibleOrders(
          tx,
          deps.now(),
          body.data.maxBatch ?? DEFAULT_BATCH,
          { userId, ip: request.ip }
        ),
      }),
    }));
  });
}
