/**
 * The inventory API (FC 084): `/v1/admin/inventory/*`.
 *
 * The guard of app.ts checks the session, the authenticator and the permission first (T1.1 P:
 * `inventory:read` to look, `inventory:write` to record). Then:
 *
 * - `GET /v1/admin/inventory/summary` lists the stock of every product, by name, by cursor.
 * - `GET /v1/admin/inventory/movements` lists the ledger, newest first, by cursor (T1.3).
 * - `POST /v1/admin/inventory/movements` records a movement by hand, once per UUIDv4 `Idempotency-Key`,
 *   in the order key, payload, reason, balance (T1.1, T1.2).
 * - `POST /v1/admin/inventory/adjustments/batch` receives the merchandise of a whole grid in one store,
 *   all of it or none, in the same order (FC 148 T1.5).
 *
 * All of them work by store (FC 127): the lists show the stores the actor reaches, or the one they
 * name; a movement happens in the store it names, or in the only one the actor reaches (T1.4).
 * - Every write method on a recorded movement answers 405: the ledger is append-only (T2.2).
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  acceptableMovementReason,
  batchReceiveSchema,
  movementQuerySchema,
  movementRequestSchema,
  stockQuerySchema,
} from '../../../../lib/account/inventoryTypes';
import {
  judgeListQuery,
  stockCursorSchema,
  timeCursorSchema,
} from '../lib/keyset';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import type { Db, Transactional, TxQuery } from '../services/db';
import {
  listMovements,
  listStock,
  type MovementRefusal,
  receiveStockBatch,
  recordManualMovement,
} from '../services/inventoryLedger';
import type { SessionUser } from '../services/identity';
import {
  chooseLocation,
  chooseLocations,
  STORE_REFUSALS,
  type StoreRefusal,
} from '../services/locations';
import { refuse, runOnce } from './catalogMutation';

/** Dependencies of the inventory. */
interface AdminInventoryDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
}

/** Status and title of each refusal of a movement. */
const REFUSALS: Readonly<
  Record<MovementRefusal | StoreRefusal, readonly [number, string]>
> = {
  ...STORE_REFUSALS,
  INV_PRODUCT_NOT_FOUND: [404, 'Not found'],
  INV_STOCK_NEGATIVE_REJECT: [409, 'Stock cannot go below zero'],
  INV_STOCK_BELOW_RESERVED: [409, 'Stock below reserved units'],
  INV_STOCK_CAP_EXCEEDED: [400, 'Stock above the maximum'],
};

/** The paths of the ledger that refuse a change, each with the methods it does answer. */
const IMMUTABLE_PATHS = [
  { url: '/v1/admin/inventory/movements', allow: 'GET, HEAD, POST' },
  { url: '/v1/admin/inventory/movements/:id', allow: 'OPTIONS' },
] as const;

/** The key of a movement (T1.1 K): a UUIDv4, so two attempts cannot collide by accident. */
const movementKey = z.uuidv4();

/**
 * Judges a write by hand in the order key, payload, reason, store, and runs it once per key.
 *
 * @param deps - Database and clock.
 * @param request - The request.
 * @param reply - Its answer.
 * @param schema - The body it takes, with its reason and its store.
 * @param work - What it does in the store, in the transaction: what it left or why it did nothing.
 */
async function writeByHand<
  Body extends { reason: string; locationId?: number },
  Done extends object,
>(
  deps: AdminInventoryDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  schema: z.ZodType<Body>,
  work: (
    tx: TxQuery,
    locationId: number,
    body: Omit<Body, 'locationId'>,
    actor: { userId: string; ip: string }
  ) => Promise<Done | MovementRefusal>
) {
  const key = movementKey.safeParse(request.headers['idempotency-key']);
  if (!key.success) {
    return refuse(reply, 400, 'Idempotency-Key required', 'IDEMP_KEY_INVALID');
  }
  const body = schema.safeParse(request.body);
  if (!body.success) {
    return refuse(reply, 400, 'Invalid request', 'INV_VALIDATION_ERROR');
  }
  if (!acceptableMovementReason(body.data.reason)) {
    return refuse(reply, 400, 'Invalid reason', 'INV_REASON_INVALID');
  }
  const { locationId: asked, ...asks } = body.data;
  // Before the transaction, whose first statement must be a lock (FC 127 T2.6).
  const locationId = await chooseLocation(
    deps.db,
    request.user as SessionUser,
    asked
  );
  if (typeof locationId === 'string') {
    return refuse(reply, ...REFUSALS[locationId], locationId);
  }
  return runOnce(deps, request, reply, key.data, async (tx, userId) => {
    const actor = { userId, ip: request.ip };
    const outcome = await work(tx, locationId, asks, actor);
    if (typeof outcome !== 'string') return { status: 201, body: outcome };
    const [status, title] = REFUSALS[outcome];
    return { status, body: problem(status, title, outcome) };
  });
}

/**
 * Registers the inventory routes.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
 */
export function registerAdminInventoryRoutes(
  app: FastifyInstance,
  deps: AdminInventoryDeps
): void {
  app.get('/v1/admin/inventory/summary', async (request, reply) => {
    const query = judgeListQuery(request.query, {
      query: stockQuerySchema,
      defaultLimit: 50,
      maxLimit: 100,
      cursor: stockCursorSchema,
    });
    if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
    const locationIds = await chooseLocations(
      deps.db,
      request.user as SessionUser,
      query.filters.locationId
    );
    if (typeof locationIds === 'string') {
      return refuse(reply, ...STORE_REFUSALS[locationIds], locationIds);
    }
    return listStock(deps.db, {
      locationIds,
      q: query.filters.q,
      lang: query.filters.lang,
      lowStockOnly: query.filters.lowStockOnly === 'true',
      limit: query.limit,
      cursor: query.cursor,
    });
  });

  app.get('/v1/admin/inventory/movements', async (request, reply) => {
    const query = judgeListQuery(request.query, {
      query: movementQuerySchema,
      defaultLimit: 50,
      maxLimit: 100,
      cursor: timeCursorSchema,
    });
    if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
    const locationIds = await chooseLocations(
      deps.db,
      request.user as SessionUser,
      query.filters.locationId
    );
    if (typeof locationIds === 'string') {
      return refuse(reply, ...STORE_REFUSALS[locationIds], locationIds);
    }
    return listMovements(deps.db, {
      locationIds,
      productId: query.filters.productId,
      sku: query.filters.sku,
      movementType: query.filters.movementType,
      q: query.filters.q,
      lang: query.filters.lang,
      limit: query.limit,
      cursor: query.cursor,
    });
  });

  app.post('/v1/admin/inventory/movements', async (request, reply) =>
    writeByHand(
      deps,
      request,
      reply,
      movementRequestSchema,
      recordManualMovement
    )
  );

  app.post('/v1/admin/inventory/adjustments/batch', async (request, reply) =>
    writeByHand(
      deps,
      request,
      reply,
      batchReceiveSchema,
      (tx, locationId, batch, actor) =>
        receiveStockBatch(tx, locationId, batch, { ...actor, now: deps.now() })
    )
  );

  // Public on purpose, like the writes on orders: the refusal holds for anyone and says nothing.
  for (const { url, allow } of IMMUTABLE_PATHS) {
    app.route({
      method: ['PUT', 'PATCH', 'DELETE'],
      url,
      handler: (_request, reply) =>
        reply
          .code(405)
          .header('Allow', allow)
          .type(PROBLEM_TYPE)
          .send(problem(405, 'Method not allowed', 'INV_LEDGER_IMMUTABLE')),
    });
  }
}
