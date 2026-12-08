/**
 * The panel (FC 028 F1): `/v1/admin/*`. Every route here needs a granular permission of the
 * catalog (T2.3a); the guard in app.ts checks the session, the authenticator of staff and admin
 * (T2.1a) and the permission before these handlers run, and the audit interceptor
 * (services/audit.ts) records each answered request.
 *
 * Orders, read-only (T2.6): staff with `orders:read` and admin (who holds every permission,
 * T2.3b) see every order, optionally of one status, with its lines and payment events. Writes
 * are refused with 405 (routes/orders.ts).
 *
 * FC 095 T1.2: the orders of a deleted account are blocked and stay out of the list and the detail
 * (404). Only the holder of `orders:retention` reads them, asking for it with `includeBlocked=1`
 * and a legal reason; each such reading is traced in the audit log, without personal data.
 *
 * @module
 */
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  adminOrderQuery,
  adminOrdersQuery,
  orderDetailSchema,
  orderPageSchema,
} from '../../../../lib/account/orderTypes';
import { paymentsHealthSchema } from '../../../../lib/account/paymentsHealthTypes';
import type { PaymentsConfig } from '../config';
import { judgeListQuery, timeCursorSchema } from '../lib/keyset';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import { evaluateBlockedOrderAccess } from '../lib/retentionGates';
import { recordAudit } from '../services/audit';
import { type CheckoutDeps, expireOverdueOrders } from '../services/checkout';
import type { Db, Transactional } from '../services/db';
import { listOrders } from '../services/orderReads';
import { noteProbeFailure } from '../services/paymentAlerts';
import { readPaymentsHealth } from '../services/paymentsHealth';
import type { SessionUser } from '../services/identity';
import { lookUpOrder } from './orders';

/** Dependencies of the panel routes. */
interface AdminDeps {
  /** Database with transactions (lazy expiry of overdue orders). */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
  /** The processors whose secrets are configured, for the payments probe (FC 070). */
  processors: CheckoutDeps['processors'];
  /** `PAYMENTS_MODE` of this environment. */
  mode: PaymentsConfig['mode'];
}

/** What each refusal of the blocked-order gate (T1.2) answers; whoever may not read says nothing more. */
const BLOCKED_REFUSALS = {
  BLOCKED_ACCESS_FORBIDDEN: [403, 'Not allowed'],
  BLOCKED_ORDER_HIDDEN: [404, 'Not found'],
  BLOCKED_ACCESS_REASON_REQUIRED: [400, 'A legal reason is required'],
} as const;

/**
 * Judges a request that wants to read blocked orders (T1.2) and, when it may, traces it.
 *
 * @param deps - Database and clock.
 * @param request - The request, whose session names the reader.
 * @param asked - What it sent: the flag and the reason.
 * @param entityId - `*` for a list, the order number for one order.
 * @returns Null when the reading is allowed and traced, or the refusal to send.
 */
async function judgeBlockedAccess(
  deps: Pick<AdminDeps, 'db'>,
  request: FastifyRequest,
  asked: { includeBlocked?: '1'; accessReason?: string },
  entityId: string
): Promise<readonly [number, string, string] | null> {
  const user = request.user as SessionUser;
  const verdict = evaluateBlockedOrderAccess({
    hasRetentionPerm: user.permissions.includes('orders:retention'),
    includeBlocked: asked.includeBlocked === '1',
    accessReason: asked.accessReason,
  });
  if (!verdict.allowed) {
    const [status, title] =
      BLOCKED_REFUSALS[verdict.code as keyof typeof BLOCKED_REFUSALS];
    return [status, title, verdict.code];
  }
  const reason = (asked.accessReason as string).trim();
  await recordAudit(deps.db, {
    userId: user.userId,
    action: 'BLOCKED_ORDER_ACCESSED',
    entityType: 'orders',
    entityId,
    before: null,
    // The reason is free text and may carry a name: the log keeps only that one was given, how long
    // it was and its fingerprint, which proves what was said if it is ever disputed.
    after: {
      reasonLength: reason.length,
      reasonSha256: createHash('sha256').update(reason).digest('hex'),
    },
    ip: request.ip,
  });
  return null;
}

/**
 * Registers the panel routes.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
 */
export function registerAdminRoutes(
  app: FastifyInstance,
  deps: AdminDeps
): void {
  app.get('/v1/admin/orders', async (request, reply) => {
    const query = judgeListQuery(request.query, {
      query: adminOrdersQuery,
      defaultLimit: 20,
      maxLimit: 50,
      cursor: timeCursorSchema,
    });
    if (!query.ok) {
      return reply
        .code(400)
        .type(PROBLEM_TYPE)
        .send(problem(400, 'Invalid query', query.code));
    }
    const wantsBlocked = query.filters.includeBlocked === '1';
    if (wantsBlocked) {
      const refused = await judgeBlockedAccess(
        deps,
        request,
        query.filters,
        '*'
      );
      if (refused !== null) {
        return reply
          .code(refused[0])
          .type(PROBLEM_TYPE)
          .send(problem(refused[0], refused[1], refused[2]));
      }
    }
    await expireOverdueOrders(deps.db, deps.now());
    return orderPageSchema.parse(
      await listOrders(
        deps.db,
        { status: query.filters.status ?? null, includeBlocked: wantsBlocked },
        { limit: query.limit, cursor: query.cursor }
      )
    );
  });

  // FC 070 T2.2: reachability of the processors, behind the session, the authenticator and
  // orders:read of the guard. The public GET /health is another route and stays as it is.
  app.get('/v1/admin/payments/health', async (request) => {
    const health = paymentsHealthSchema.parse(
      await readPaymentsHealth(deps.mode, deps.processors)
    );
    // FC 075 T2.4: a processor that did not answer is told to the owner, at most once an hour.
    const failed = (
      [
        ['STRIPE', health.processors.stripe],
        ['MERCADO_PAGO', health.processors.mercadoPago],
      ] as const
    ).filter(([, state]) => state === 'unreachable');
    // Telling it must never break the probe: a failure is only logged.
    const alerted = await Promise.all(
      failed.map(([processor]) =>
        noteProbeFailure(deps.db, processor, deps.now()).catch(
          (error: unknown) => {
            request.log.error({ error }, 'probe failure not recorded');
            return false;
          }
        )
      )
    );
    if (alerted.includes(true)) request.outboxQueued = true;
    return health;
  });

  app.get('/v1/admin/orders/:order_number', async (request, reply) => {
    const { order_number: orderNumber } = request.params as {
      order_number: string;
    };
    const asked = adminOrderQuery.safeParse(request.query);
    if (!asked.success) {
      return reply
        .code(400)
        .type(PROBLEM_TYPE)
        .send(problem(400, 'Invalid query', 'INVALID_QUERY_PARAMS'));
    }
    const found = await lookUpOrder(deps, orderNumber);
    if (found === null) {
      return reply.code(404).type(PROBLEM_TYPE).send(problem(404, 'Not found'));
    }
    if (found.blocked) {
      // A blocked order answers as one that does not exist to anyone who may not read it.
      const refused = await judgeBlockedAccess(
        deps,
        request,
        asked.data,
        orderNumber
      );
      if (refused !== null) {
        const hidden = refused[0] === 403;
        return reply
          .code(hidden ? 404 : refused[0])
          .type(PROBLEM_TYPE)
          .send(
            hidden
              ? problem(404, 'Not found')
              : problem(refused[0], refused[1], refused[2])
          );
      }
    }
    return orderDetailSchema.parse(found.order);
  });
}
