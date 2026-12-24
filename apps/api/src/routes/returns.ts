/**
 * The returns of the store (FC 071 F1, K-80): the buyer's request and the board of the panel.
 *
 * - `POST /v1/account/orders/:order_number/returns` (`account:self`): the buyer asks to return
 *   units of one of their delivered orders. Another account's order is a 403 DATA_DOMAIN_FORBIDDEN
 *   (T1.1 O); the rows of the table decide the rest (409 for a missing delivery, an expired window
 *   or a product that cannot be returned, 400 for units that cannot come back). One `Idempotency-Key`
 *   per request.
 * - `GET /v1/admin/returns` (`returns:view`): the board, newest first, optionally of one stage.
 * - `POST /v1/admin/returns/:id/prepare` (`returns:prepare`): the operator sets the amount and
 *   whether the units go back to the shelf. One `Idempotency-Key`.
 * - `POST /v1/admin/returns/:id/confirm` (`returns:confirm`): another operator executes the
 *   refund (T1.2). It takes no `Idempotency-Key`: the stage machine and the idempotency key sent
 *   to the processor already make a repeated call safe, and a refused or failed attempt must be
 *   retryable at once.
 *
 * The guard of app.ts has already checked the session, the authenticator and the permission. The
 * staff then only reaches the requests of its stores (FC 127 T1.3), and a counter sale is returned
 * in the store that sold it (P1).
 *
 * @module
 */
import type { FastifyInstance } from 'fastify';
import {
  posReturnRequestSchema,
  returnConfirmRequestSchema,
  returnListQuery,
  returnParams,
  returnPrepareRequestSchema,
  returnRequestSchema,
  type ReturnView,
} from '../../../../lib/account/returnTypes';
import { judgeListQuery, timeCursorSchema } from '../lib/keyset';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import type { ProcessorCode } from '../services/checkout';
import { judgeBlockedReading } from '../services/blockedAccess';
import type { Db, Transactional } from '../services/db';
import type { SessionUser } from '../services/identity';
import {
  checkIdempotencyKey,
  type MutationAnswer,
} from '../services/idempotency';
import type { PaymentProcessorPort } from '../services/paymentPort';
import {
  answerRefundFailure,
  confirmReturn,
  listReturns,
  prepareReturn,
  readProcessorRefunded,
  RETURN_REFUSALS,
  type ReturnRefusal,
  requestReturn,
  refuseReturnStore,
} from '../services/returnsService';
import {
  chooseLocation,
  chooseLocations,
  STORE_REFUSALS,
} from '../services/locations';
import { refuse, runOnce } from './catalogMutation';
import { ORDER_NUMBER } from './orders';
import { orderSearchOf } from '../services/orderReads';

/** The order's search with the language of the screen, or null without words. */
const withLang = <Search extends object>(
  search: Search | null,
  lang: 'es-MX' | 'en' | undefined
) => (search === null ? null : { ...search, lang });

/** Dependencies of the returns routes. */
interface ReturnsDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
  /** The processors whose secrets are configured; a return is refunded through the one that took the payment. */
  processors: Partial<Record<ProcessorCode, PaymentProcessorPort>>;
  /** The key and pepper of the buyers' data, so the board finds a buyer kept encrypted (FC 105 F2), or null. */
  secrets: { piiKey: Buffer; emailPepper: string } | null;
  /** Whether cash may replace a cancelled card (FC 126): off until the bank authorizes it in writing. */
  cancelledCardCash: boolean;
}

/** A refusal of the services as the answer of a mutation. */
function refusalOf(code: ReturnRefusal): MutationAnswer {
  const [status, title] = RETURN_REFUSALS[code];
  return { status, body: problem(status, title, code) };
}

/** The request with whether the exception of a cancelled card may be offered on it (FC 126 T1.3). */
const withException = (view: ReturnView, enabled: boolean): ReturnView => ({
  ...view,
  cancelledCardExceptionAllowed: enabled && view.fullOrderOnly === true,
});

/**
 * Registers the four routes of the returns.
 *
 * @param app - Fastify instance.
 * @param deps - Database, clock and the processors.
 */
export function registerReturnRoutes(
  app: FastifyInstance,
  deps: ReturnsDeps
): void {
  app.post(
    '/v1/account/orders/:order_number/returns',
    async (request, reply) => {
      const key = checkIdempotencyKey(request.headers['idempotency-key']);
      if (key.code !== 'IDEMP_KEY_ACCEPTED') {
        return refuse(reply, 400, 'Idempotency-Key required', key.code);
      }
      const { order_number: orderNumber } = request.params as {
        order_number: string;
      };
      const body = returnRequestSchema.safeParse(request.body);
      if (!ORDER_NUMBER.test(orderNumber) || !body.success) {
        return refuse(reply, 400, 'Invalid request', 'RETURN_PAYLOAD_INVALID');
      }
      return runOnce(deps, request, reply, key.key, async (tx, userId) => {
        const outcome = await requestReturn(
          tx,
          { orderNumber, userId, request: body.data, now: deps.now() },
          { userId, ip: request.ip }
        );
        return typeof outcome === 'string'
          ? refusalOf(outcome)
          : { status: 201, body: outcome };
      });
    }
  );

  // FC 076 F3: the staff asks for the return of a counter sale; the rest of the flow is the same.
  app.post('/v1/admin/returns/pos', async (request, reply) => {
    const key = checkIdempotencyKey(request.headers['idempotency-key']);
    if (key.code !== 'IDEMP_KEY_ACCEPTED') {
      return refuse(reply, 400, 'Idempotency-Key required', key.code);
    }
    const body = posReturnRequestSchema.safeParse(request.body);
    if (!body.success) {
      return refuse(reply, 400, 'Invalid request', 'RETURN_PAYLOAD_INVALID');
    }
    const { orderNumber, locationId, ...asked } = body.data;
    // Before the transaction, whose first statement must be a lock (FC 127 T2.6).
    const store = await chooseLocation(
      deps.db,
      request.user as SessionUser,
      locationId
    );
    if (typeof store === 'string') {
      return refuse(reply, ...STORE_REFUSALS[store], store);
    }
    return runOnce(deps, request, reply, key.key, async (tx, userId) => {
      const outcome = await requestReturn(
        tx,
        {
          orderNumber,
          userId,
          request: asked,
          now: deps.now(),
          counterLocationId: store,
        },
        { userId, ip: request.ip }
      );
      return typeof outcome === 'string'
        ? refusalOf(outcome)
        : { status: 201, body: outcome };
    });
  });

  app.get('/v1/admin/returns', async (request, reply) => {
    const query = judgeListQuery(request.query, {
      query: returnListQuery,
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
    const reading = await judgeBlockedReading(
      deps.db,
      request,
      query.filters,
      '*'
    );
    if (reading.refused !== null) {
      return refuse(reply, ...reading.refused);
    }
    const page = await listReturns(
      deps.db,
      {
        locationIds,
        status: query.filters.status ?? null,
        channel: query.filters.channel ?? null,
        includeBlocked: reading.include,
        limit: query.limit,
        cursor: query.cursor,
      },
      withLang(
        orderSearchOf(query.filters.q, query.filters.lang, deps.secrets),
        query.filters.lang
      )
    );
    return {
      ...page,
      items: page.items.map((view) =>
        withException(view, deps.cancelledCardCash)
      ),
    };
  });

  app.post('/v1/admin/returns/:id/prepare', async (request, reply) => {
    const key = checkIdempotencyKey(request.headers['idempotency-key']);
    if (key.code !== 'IDEMP_KEY_ACCEPTED') {
      return refuse(reply, 400, 'Idempotency-Key required', key.code);
    }
    const params = returnParams.safeParse(request.params);
    const body = returnPrepareRequestSchema.safeParse(request.body);
    if (!params.success || !body.success) {
      return refuse(reply, 400, 'Invalid request', 'RETURN_PAYLOAD_INVALID');
    }
    const outside = await refuseReturnStore(
      deps.db,
      request.user as SessionUser,
      params.data.id
    );
    if (outside !== null) {
      return refuse(reply, ...STORE_REFUSALS[outside], outside);
    }
    // T2.2: the cap counts what the processor already refunded, read before the transaction.
    const processorRefundedCents = await readProcessorRefunded(
      deps,
      params.data.id
    );
    if (typeof processorRefundedCents !== 'number') {
      // FC 109: the board learns what the processor said, and the trail keeps it.
      const failed = await answerRefundFailure(
        deps.db,
        params.data.id,
        processorRefundedCents,
        { userId: (request.user as SessionUser).userId, ip: request.ip }
      );
      return reply.code(failed.status).type(PROBLEM_TYPE).send(failed.body);
    }
    return runOnce(deps, request, reply, key.key, async (tx, userId) => {
      const outcome = await prepareReturn(
        tx,
        params.data.id,
        { ...body.data, processorRefundedCents },
        { userId, ip: request.ip },
        deps.now()
      );
      return typeof outcome === 'string'
        ? refusalOf(outcome)
        : { status: 200, body: withException(outcome, deps.cancelledCardCash) };
    });
  });

  app.post('/v1/admin/returns/:id/confirm', async (request, reply) => {
    const params = returnParams.safeParse(request.params);
    const body = returnConfirmRequestSchema.safeParse(request.body ?? {});
    if (!params.success || !body.success) {
      return refuse(reply, 400, 'Invalid request', 'RETURN_PAYLOAD_INVALID');
    }
    const user = request.user as SessionUser;
    const outside = await refuseReturnStore(deps.db, user, params.data.id);
    if (outside !== null) {
      return refuse(reply, ...STORE_REFUSALS[outside], outside);
    }
    const { cancelledCardException, ...sent } = body.data;
    const answer = await confirmReturn(
      deps,
      params.data.id,
      {
        userId: user.userId,
        canConfirm: user.permissions.includes('returns:confirm'),
        manualReference: sent.manualReference ?? null,
        refundMethod: sent.refundMethod ?? null,
        exception:
          cancelledCardException === true
            ? {
                enabled: deps.cancelledCardCash,
                authorized: user.permissions.includes(
                  'returns:override_cancelled_card'
                ),
                terminalRejectionRef: sent.terminalRejectionRef ?? '',
                exceptionReason: sent.exceptionReason ?? '',
                signedReceiptFolio: sent.signedReceiptFolio ?? '',
              }
            : null,
      },
      request.ip
    );
    if (answer.status >= 400) reply.type(PROBLEM_TYPE);
    return reply.code(answer.status).send(answer.body);
  });
}
