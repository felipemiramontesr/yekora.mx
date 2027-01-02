/**
 * The routes of the point of sale (FC 076 F1, K-79), under `/v1/admin/pos`:
 *
 * Everything happens in one store (FC 127): the one the request names or, without it, the only one
 * the person reaches; with several it is a 400 LOCATION_REQUIRED (T1.4). A shift and a receipt are
 * only reached by who works in their store.
 *
 * - `GET shifts/current` (`pos:shift`): the open shift without its expected cash, so the count
 *   stays blind, and how many cash returns are still to be paid (FC 146), never how much.
 * - `POST shifts/open`, `POST shifts/movements`, `POST shifts/:id/close` (`pos:shift`): the till.
 *   Each write asks for an `Idempotency-Key`, so a double click never opens, moves cash or closes
 *   twice; `pos:supervisor` lets close another person's shift or a big difference, and take out
 *   more than 2,000 MXN (T1.2, T1.4).
 *
 * A refusal is a problem whose `detail` is the row of its table; the session guard answers first.
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  cashMovementSchema,
  closeShiftSchema,
  currentShiftQuery,
  openShiftSchema,
  posProductsQuery,
  posSaleSchema,
  receiptQuery,
  shiftParams,
} from '../../../../lib/account/posTypes';
import type { CheckoutSecrets, PaymentsConfig } from '../config';
import { problem } from '../lib/problem';
import type { Db, Transactional } from '../services/db';
import {
  chooseLocation,
  refuseOrderStore,
  STORE_REFUSALS,
} from '../services/locations';
import {
  checkIdempotencyKey,
  type MutationAnswer,
} from '../services/idempotency';
import type { SessionUser } from '../services/identity';
import { posProducts, sellAtCounter } from '../services/posCheckout';
import { posReceipt } from '../services/posReceipt';
import {
  closeShift,
  currentShift,
  moveCash,
  openShift,
  pendingCashReturns,
  type PosActor,
} from '../services/posShifts';
import { refuse, runOnce } from './catalogMutation';

/** Dependencies of the routes. */
interface PosDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
  /** The secrets that seal a buyer's data; null while the checkout is not configured. */
  checkout: CheckoutSecrets | null;
  /** `PAYMENTS_MODE`: in `sandbox` the counter sales are test orders and can be purged (FC 097). */
  mode: PaymentsConfig['mode'];
}

/** HTTP status and title of each refusal of the till. */
const REFUSALS: Record<string, readonly [number, string]> = {
  ...STORE_REFUSALS,
  POS_SHIFT_ALREADY_OPEN: [409, 'A shift is already open'],
  PERMISSION_DENIED: [403, 'Permission denied'],
  SHIFT_NOT_OPEN_REJECT: [409, 'The shift is not open'],
  MISSING_DIFF_JUSTIFICATION_REJECT: [400, 'A difference needs a note'],
  SUPERVISOR_REQUIRED_FOR_LARGE_DIFF: [403, 'A supervisor must close it'],
  INSUFFICIENT_DRAWER_CASH_REJECT: [400, 'The drawer does not hold it'],
  SUPERVISOR_PERMISSION_REQUIRED: [403, 'A supervisor must take it out'],
  POS_PRODUCT_UNKNOWN: [400, 'A product does not exist or is retired'],
  INSUFFICIENT_STOCK_REJECT: [409, 'There is not enough stock'],
  STOCK_RESERVED_ONLINE_REJECT: [409, 'The units are reserved online'],
  POS_SHIFT_CLOSED_REJECT: [409, 'Open a shift before selling'],
  INVALID_POS_METHOD_REJECT: [400, 'Not a method of the counter'],
  INSUFFICIENT_TENDERED_REJECT: [400, 'The cash does not cover the total'],
  TERMINAL_AMOUNT_MISMATCH_REJECT: [400, 'The terminal charged another amount'],
  INVALID_VOUCHER_DATA_REJECT: [400, 'The voucher data is incomplete'],
};

/** A refusal as the answer of a mutation. */
function refusalOf(code: string): MutationAnswer {
  const [status, title] = REFUSALS[code];
  return { status, body: problem(status, title, code) };
}

/** The actor of a request: the guard set the user, no route here is public. */
function actorOf(request: FastifyRequest): PosActor {
  const user = request.user as SessionUser;
  return {
    userId: user.userId,
    roles: user.roles,
    supervisor: user.permissions.includes('pos:supervisor'),
    ip: request.ip,
  };
}

/** Runs a write once per `Idempotency-Key`, after the body is the contract's. */
function write<Body>(
  deps: PosDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  body: Body | undefined,
  run: (
    tx: Parameters<Parameters<typeof runOnce>[4]>[0],
    body: Body,
    actor: PosActor
  ) => Promise<MutationAnswer>
) {
  const key = checkIdempotencyKey(request.headers['idempotency-key']);
  if (key.code !== 'IDEMP_KEY_ACCEPTED') {
    return refuse(reply, 400, 'Idempotency-Key required', key.code);
  }
  if (body === undefined) {
    return refuse(reply, 400, 'Invalid request', 'INVALID_REQUEST');
  }
  const actor = actorOf(request);
  return runOnce(deps, request, reply, key.key, (tx) => run(tx, body, actor));
}

/** Answers a request about a store the person cannot reach, or that does not say which. */
function refuseReading(reply: FastifyReply, code: string) {
  return refuse(reply, ...REFUSALS[code], code);
}

/**
 * {@link write} in one store: the one the body names, or the only one of the person (T1.4). It is
 * chosen before the transaction, whose first statement must be a lock: MariaDB 11.8 refuses to
 * lock a row that changed after the transaction read anything.
 */
async function writeInStore<Body extends { locationId?: number }>(
  deps: PosDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  body: Body | undefined,
  run: (
    tx: Parameters<Parameters<typeof runOnce>[4]>[0],
    locationId: number,
    body: Body,
    actor: PosActor
  ) => Promise<MutationAnswer>
) {
  const store =
    body && (await chooseLocation(deps.db, actorOf(request), body.locationId));
  if (typeof store === 'string') return refuseReading(reply, store);
  return write(deps, request, reply, body, (tx, sent, actor) =>
    run(tx, store as number, sent, actor)
  );
}

/**
 * Registers the routes of the point of sale: the till and the sale.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
 */
export function registerPosRoutes(app: FastifyInstance, deps: PosDeps): void {
  app.get('/v1/admin/pos/shifts/current', async (request, reply) => {
    const query = currentShiftQuery.safeParse(request.query);
    if (!query.success) {
      return refuse(reply, 400, 'Invalid request', 'INVALID_REQUEST');
    }
    const store = await chooseLocation(
      deps.db,
      actorOf(request),
      query.data.locationId
    );
    if (typeof store === 'string') return refuseReading(reply, store);
    const shift = await currentShift(deps.db, store);
    return {
      shift,
      // FC 146: with the till closed nobody is about to count it.
      pendingCashReturnsCount:
        shift === null ? 0 : await pendingCashReturns(deps.db, store),
    };
  });

  app.post('/v1/admin/pos/shifts/open', async (request, reply) =>
    writeInStore(
      deps,
      request,
      reply,
      openShiftSchema.safeParse(request.body).data,
      async (tx, store, body, actor) => {
        const outcome = await openShift(
          tx,
          store,
          body.openingCashMxnCents,
          actor
        );
        return typeof outcome === 'string'
          ? refusalOf(outcome)
          : { status: 201, body: outcome };
      }
    )
  );

  app.post('/v1/admin/pos/shifts/movements', async (request, reply) =>
    write(
      deps,
      request,
      reply,
      cashMovementSchema.safeParse(request.body).data,
      async (tx, body, actor) => {
        const outcome = await moveCash(tx, body, actor);
        return typeof outcome === 'string'
          ? refusalOf(outcome)
          : { status: 201, body: outcome };
      }
    )
  );

  app.post('/v1/admin/pos/shifts/:id/close', async (request, reply) => {
    const params = shiftParams.safeParse(request.params);
    const body = closeShiftSchema.safeParse(request.body).data;
    return write(
      deps,
      request,
      reply,
      params.success && body ? { id: params.data.id, ...body } : undefined,
      async (tx, input, actor) => {
        const outcome = await closeShift(
          tx,
          input.id,
          input,
          actor,
          deps.now()
        );
        return typeof outcome === 'string'
          ? refusalOf(outcome)
          : { status: 200, body: outcome };
      }
    );
  });
  app.get('/v1/admin/pos/products', async (request, reply) => {
    const query = posProductsQuery.safeParse(request.query);
    if (!query.success) {
      return refuse(reply, 400, 'Invalid request', 'INVALID_REQUEST');
    }
    const store = await chooseLocation(
      deps.db,
      actorOf(request),
      query.data.locationId
    );
    if (typeof store === 'string') return refuseReading(reply, store);
    return posProducts(
      deps.db,
      store,
      query.data.q,
      query.data.families === 'true'
    );
  });

  app.post('/v1/admin/pos/checkout', async (request, reply) => {
    const { checkout: secrets } = deps;
    if (secrets === null) {
      return refuse(reply, 503, 'Checkout unavailable', 'SERVICE_UNAVAILABLE');
    }
    return writeInStore(
      deps,
      request,
      reply,
      posSaleSchema.safeParse(request.body).data,
      async (tx, locationId, body, actor) => {
        const outcome = await sellAtCounter(tx, body, {
          locationId,
          actor,
          secrets,
          mode: deps.mode,
          now: deps.now(),
        });
        if (typeof outcome === 'string') return refusalOf(outcome);
        if (body.customerEmail !== undefined) request.outboxQueued = true;
        return { status: 201, body: outcome };
      }
    );
  });
  app.get(
    '/v1/admin/pos/orders/:order_number/receipt',
    async (request, reply) => {
      const query = receiptQuery.safeParse(request.query);
      if (!query.success) {
        return refuse(reply, 400, 'Invalid request', 'INVALID_REQUEST');
      }
      const { order_number: orderNumber } = request.params as {
        order_number: string;
      };
      const outside = await refuseOrderStore(
        deps.db,
        actorOf(request),
        orderNumber
      );
      if (outside !== null) return refuseReading(reply, outside);
      const receipt = await posReceipt(
        deps.db,
        orderNumber,
        query.data.width === '58' ? 58 : 80,
        query.data.reprint === '1'
      );
      return receipt ?? refuse(reply, 404, 'Not found', 'ORDER_NOT_FOUND');
    }
  );
}
