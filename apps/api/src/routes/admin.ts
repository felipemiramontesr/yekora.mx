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
 * FC 127 T1.3, O4: the owner and the administrators see the orders of every active store; the rest
 * of the staff, those of the stores they work in.
 *
 * FC 095 T1.2: the orders of a deleted account are blocked and stay out of the list and the detail
 * (404). Only the holder of `orders:retention` reads them, asking for it with `includeBlocked=1`
 * and a legal reason; each such reading is traced in the audit log, without personal data.
 *
 * @module
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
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
import { judgeBlockedAccess } from '../services/blockedAccess';
import { type CheckoutDeps, expireOverdueOrders } from '../services/checkout';
import type { Db, Transactional } from '../services/db';
import type { SessionUser } from '../services/identity';
import {
  chooseLocations,
  refuseOrderStore,
  STORE_REFUSALS,
  type StoreRefusal,
} from '../services/locations';
import { listOrders, orderSearchOf } from '../services/orderReads';
import { noteProbeFailure } from '../services/paymentAlerts';
import { readPaymentsHealth } from '../services/paymentsHealth';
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
  /** The key and pepper of the buyer's data, for the search of orders (FC 105 T1.4); absent where the store takes no orders. */
  secrets: { piiKey: Buffer; emailPepper: string } | null;
}

/** Answers why the person cannot see the orders of a store. */
function refuseStore(reply: FastifyReply, code: StoreRefusal) {
  const [status, title] = STORE_REFUSALS[code];
  return reply
    .code(status)
    .type(PROBLEM_TYPE)
    .send(problem(status, title, code));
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
    const locationIds = await chooseLocations(
      deps.db,
      request.user as SessionUser,
      query.filters.locationId
    );
    if (typeof locationIds === 'string') return refuseStore(reply, locationIds);
    const wantsBlocked = query.filters.includeBlocked === '1';
    if (wantsBlocked) {
      const refused = await judgeBlockedAccess(
        deps.db,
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
        {
          locationIds,
          status: query.filters.status ?? null,
          includeBlocked: wantsBlocked,
        },
        { limit: query.limit, cursor: query.cursor },
        orderSearchOf(query.filters.q, query.filters.lang, deps.secrets)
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
        deps.db,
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
    // After the blocked orders, so a hidden one never shows by its store.
    const outside = await refuseOrderStore(
      deps.db,
      request.user as SessionUser,
      orderNumber
    );
    if (outside !== null) return refuseStore(reply, outside);
    return orderDetailSchema.parse(found.order);
  });
}
