/**
 * The transfers between stores (FC 131, K-136): `/v1/admin/inventory/transfers`.
 *
 * The guard of app.ts checks the session, the authenticator and the permission first
 * (`inventory:read` to look, `inventory:write` to act). Then:
 *
 * - `GET /v1/admin/inventory/transfers` lists those that leave or reach the stores the actor works
 *   in, newest first, by cursor; `GET …/:id` answers one of them.
 * - `POST /v1/admin/inventory/transfers` asks for one; `POST …/:id/dispatch` sends it (T1.1),
 *   `POST …/:id/receive` receives it, by another person (T1.2), and `POST …/:id/cancel` withdraws
 *   one that was not sent (T1.3). Each runs once per `Idempotency-Key`, with its `audit_log` entry.
 * - Every other write answers 405: a transfer is a record, it is never edited or erased (T2.9).
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { acceptableMovementReason } from '../../../../lib/account/inventoryTypes';
import {
  transferCreateSchema,
  transferQuerySchema,
  transferReceiveSchema,
  type TransferView,
} from '../../../../lib/account/transferTypes';
import { judgeListQuery, timeCursorSchema } from '../lib/keyset';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import type { Db, Transactional, TxQuery } from '../services/db';
import { checkIdempotencyKey } from '../services/idempotency';
import type { SessionUser } from '../services/identity';
import { chooseLocations, STORE_REFUSALS } from '../services/locations';
import {
  cancelTransfer,
  createTransfer,
  dispatchTransfer,
  getTransfer,
  listTransfers,
  receiveTransfer,
  type TransferActor,
  type TransferRefusal,
} from '../services/stockTransfers';
import { idParams, refuse, runOnce } from './catalogMutation';

/** Dependencies of the transfers. */
interface AdminTransfersDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
}

const PATH = '/v1/admin/inventory/transfers';

/** Status and title of each refusal of a step. */
const REFUSALS: Readonly<Record<TransferRefusal, readonly [number, string]>> = {
  TRANSFER_NOT_FOUND: [404, 'Not found'],
  TRANSFER_STATUS_CONFLICT: [
    409,
    'The transfer is not in a stage that allows it',
  ],
  TRANSFER_LOCATION_INACTIVE: [409, 'A store does not exist or is inactive'],
  TRANSFER_PRODUCT_NOT_FOUND: [404, 'A product does not exist'],
  TRANSFER_STOCK_INSUFFICIENT: [
    409,
    'The store does not have those free units',
  ],
  TRANSFER_FOUR_EYES_REQUIRED: [
    403,
    'Another person has to receive what you sent',
  ],
  TRANSFER_QUANTITY_INVALID: [400, 'Count every product, up to what was sent'],
  TRANSFER_NOTE_REQUIRED: [400, 'Say why units are missing, naming nobody'],
  LOCATION_ACCESS_FORBIDDEN: STORE_REFUSALS.LOCATION_ACCESS_FORBIDDEN,
  INV_STOCK_CAP_EXCEEDED: [400, 'Stock above the maximum'],
};

/** The active stores a person reaches: naming none never refuses. */
const reachedBy = async (db: Db, user: SessionUser) =>
  (await chooseLocations(db, user, undefined)) as readonly number[];

/** Answers a query or a body that is not the contract's. */
const invalid = (reply: FastifyReply) =>
  refuse(reply, 400, 'Invalid request', 'TRANSFER_VALIDATION_ERROR');

/**
 * Runs one step once per key. The stores the person reaches are read before the transaction, whose
 * first statement must be a lock (FC 127 T2.6).
 */
async function runStep(
  deps: AdminTransfersDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  status: number,
  step: (
    tx: TxQuery,
    actor: TransferActor
  ) => Promise<TransferView | TransferRefusal>
) {
  const key = checkIdempotencyKey(request.headers['idempotency-key']);
  if (key.code !== 'IDEMP_KEY_ACCEPTED') {
    return refuse(reply, 400, 'Idempotency-Key required', key.code);
  }
  const reached = await reachedBy(deps.db, request.user as SessionUser);
  return runOnce(deps, request, reply, key.key, async (tx, userId) => {
    const outcome = await step(tx, {
      userId,
      ip: request.ip,
      reached,
      now: deps.now(),
    });
    if (typeof outcome !== 'string') return { status, body: outcome };
    const [refusedStatus, title] = REFUSALS[outcome];
    return {
      status: refusedStatus,
      body: problem(refusedStatus, title, outcome),
    };
  });
}

/**
 * Registers the routes of the transfers.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
 */
export function registerAdminTransferRoutes(
  app: FastifyInstance,
  deps: AdminTransfersDeps
): void {
  app.get(PATH, async (request, reply) => {
    const query = judgeListQuery(request.query, {
      query: transferQuerySchema,
      defaultLimit: 50,
      maxLimit: 100,
      cursor: timeCursorSchema,
    });
    if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
    const user = request.user as SessionUser;
    const locationIds = await chooseLocations(
      deps.db,
      user,
      query.filters.locationId
    );
    if (typeof locationIds === 'string') {
      return refuse(reply, ...STORE_REFUSALS[locationIds], locationIds);
    }
    return listTransfers(deps.db, {
      userId: user.userId,
      locationIds,
      status: query.filters.status ?? null,
      limit: query.limit,
      cursor: query.cursor,
    });
  });

  app.get(`${PATH}/:id`, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return invalid(reply);
    const user = request.user as SessionUser;
    const found = await getTransfer(deps.db, params.data.id, {
      userId: user.userId,
      reached: await reachedBy(deps.db, user),
    });
    return (
      found ??
      refuse(reply, ...REFUSALS.TRANSFER_NOT_FOUND, 'TRANSFER_NOT_FOUND')
    );
  });

  app.post(PATH, async (request, reply) => {
    const body = transferCreateSchema.safeParse(request.body);
    if (!body.success) return invalid(reply);
    if (!acceptableMovementReason(body.data.reason)) {
      return refuse(reply, 400, 'Invalid reason', 'INV_REASON_INVALID');
    }
    return runStep(deps, request, reply, 201, (tx, actor) =>
      createTransfer(tx, body.data, actor)
    );
  });

  app.post(`${PATH}/:id/receive`, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const body = transferReceiveSchema.safeParse(request.body);
    if (!params.success || !body.success) return invalid(reply);
    return runStep(deps, request, reply, 200, (tx, actor) =>
      receiveTransfer(tx, params.data.id, body.data, actor)
    );
  });

  for (const [name, step] of [
    ['dispatch', dispatchTransfer],
    ['cancel', cancelTransfer],
  ] as const) {
    app.post(`${PATH}/:id/${name}`, async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success) return invalid(reply);
      return runStep(deps, request, reply, 200, (tx, actor) =>
        step(tx, params.data.id, actor)
      );
    });
  }

  // Public on purpose, like the rest of the ledger: the refusal holds for anyone and says nothing.
  for (const [url, allow] of [
    [PATH, 'GET, HEAD, POST'],
    [`${PATH}/:id`, 'GET, HEAD'],
  ] as const) {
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
