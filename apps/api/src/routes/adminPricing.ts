/**
 * The pricing API (FC 085): `/v1/admin/pricing/*`, scheduled offers and discount coupons.
 *
 * The guard of app.ts checks the session, the authenticator and the permission first (T2.4:
 * `pricing:read` to look, `pricing:write` to change). Then:
 *
 * - `GET /v1/admin/pricing/promotions` and `GET /v1/admin/pricing/coupons` list, newest first,
 *   by cursor (T2.5).
 * - `POST` creates and `PATCH /:id` changes an offer or a coupon, once per UUIDv4
 *   `Idempotency-Key`, audited; an offer by T1.1 in order P → W → L → O.
 *   A coupon may cover one product or one discipline (FC 113 T1.1).
 * - `DELETE` answers 405 `PRICING_DELETE_FORBIDDEN`: an offer or a coupon is retired with
 *   `isActive: false`, never erased, so every order keeps the terms it was sold under.
 *
 * Windows carry an explicit zone and are stored in UTC (T2.11): the schemas refuse a time
 * without one, and that refusal reads as `INVALID_WINDOW`.
 *
 * @module
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  couponCreateSchema,
  couponPatchSchema,
  couponQuerySchema,
  promotionCreateSchema,
  promotionPatchSchema,
  promotionQuerySchema,
} from '../../../../lib/account/pricingTypes';
import { judgeListQuery, timeCursorSchema } from '../lib/keyset';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import type { Db, Transactional, TxQuery } from '../services/db';
import {
  createCoupon,
  createPromotion,
  listCoupons,
  listPromotions,
  patchCoupon,
  patchPromotion,
  type PricingRefusal,
} from '../services/pricing';
import { refuse, runOnce } from './catalogMutation';

/** Dependencies of the pricing console. */
interface AdminPricingDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
}

/** Status and title of each refusal of a write. */
const REFUSALS: Readonly<Record<PricingRefusal, readonly [number, string]>> = {
  PRODUCT_NOT_FOUND: [404, 'Not found'],
  PROMOTION_NOT_FOUND: [404, 'Not found'],
  COUPON_NOT_FOUND: [404, 'Not found'],
  INVALID_WINDOW: [400, 'Invalid window'],
  PROMO_PRICE_NOT_LOWER: [400, 'Offer not below the regular price'],
  PROMO_OVERLAP_REJECT: [409, 'Overlapping offer'],
  COUPON_CODE_EXISTS: [409, 'Coupon code already exists'],
  COUPON_SCOPE_CONFLICT: [400, 'Coupon scope names two things'],
  COUPON_SCOPE_TARGET_INVALID: [422, 'Coupon scope is not active'],
  PRICING_VALIDATION_ERROR: [400, 'Invalid request'],
};

/** The paths whose rows are retired, never erased, each with the methods it does answer. */
const UNDELETABLE_PATHS = [
  { url: '/v1/admin/pricing/promotions', allow: 'GET, HEAD, POST' },
  { url: '/v1/admin/pricing/promotions/:id', allow: 'PATCH' },
  { url: '/v1/admin/pricing/coupons', allow: 'GET, HEAD, POST' },
  { url: '/v1/admin/pricing/coupons/:id', allow: 'PATCH' },
] as const;

/** The key of a write: a UUIDv4, so two attempts cannot collide by accident. */
const writeKey = z.uuidv4();

/** The id of an offer or a coupon in the path. */
const idParam = z.strictObject({ id: z.coerce.number().int().positive() });

/** A write of the console: what it does in the transaction, given the body and who acts. */
type Write<Body> = (
  tx: TxQuery,
  body: Body,
  actor: { userId: string; ip: string | null }
) => Promise<object | PricingRefusal>;

/**
 * Whether a refused body failed only on a window (a missing zone, T2.11): then the refusal says
 * so, instead of the generic one.
 */
function windowIssue(error: z.ZodError): boolean {
  return error.issues.some((issue) =>
    ['startsAt', 'endsAt'].includes(String(issue.path[0]))
  );
}

/**
 * Registers the pricing routes.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
 */
export function registerAdminPricingRoutes(
  app: FastifyInstance,
  deps: AdminPricingDeps
): void {
  /** Validates a write and runs it once under its key; created answers 201, changed 200. */
  function write<Body>(
    schema: z.ZodType<Body>,
    created: boolean,
    run: (id: number) => Write<Body>
  ) {
    return async (
      request: FastifyRequest,
      reply: Parameters<typeof refuse>[0]
    ) => {
      const key = writeKey.safeParse(request.headers['idempotency-key']);
      if (!key.success) {
        return refuse(
          reply,
          400,
          'Idempotency-Key required',
          'IDEMP_KEY_INVALID'
        );
      }
      const params = created
        ? { success: true as const, data: { id: 0 } }
        : idParam.safeParse(request.params);
      const body = schema.safeParse(request.body);
      if (!params.success || !body.success) {
        const code =
          !body.success && windowIssue(body.error)
            ? 'INVALID_WINDOW'
            : 'PRICING_VALIDATION_ERROR';
        return refuse(reply, 400, 'Invalid request', code);
      }
      return runOnce(deps, request, reply, key.data, async (tx, userId) => {
        const outcome = await run(params.data.id)(tx, body.data, {
          userId,
          ip: request.ip,
        });
        if (typeof outcome !== 'string') {
          return { status: created ? 201 : 200, body: outcome };
        }
        const [status, title] = REFUSALS[outcome];
        return { status, body: problem(status, title, outcome) };
      });
    };
  }

  app.get('/v1/admin/pricing/promotions', async (request, reply) => {
    const query = judgeListQuery(request.query, {
      query: promotionQuerySchema,
      defaultLimit: 50,
      maxLimit: 100,
      cursor: timeCursorSchema,
    });
    if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
    return listPromotions(deps.db, {
      productId: query.filters.productId,
      activeOnly: query.filters.activeOnly === 'true',
      q: query.filters.q,
      lang: query.filters.lang,
      limit: query.limit,
      cursor: query.cursor,
    });
  });

  app.get('/v1/admin/pricing/coupons', async (request, reply) => {
    const query = judgeListQuery(request.query, {
      query: couponQuerySchema,
      defaultLimit: 50,
      maxLimit: 100,
      cursor: timeCursorSchema,
    });
    if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
    return listCoupons(deps.db, {
      activeOnly: query.filters.activeOnly === 'true',
      q: query.filters.q,
      lang: query.filters.lang,
      limit: query.limit,
      cursor: query.cursor,
    });
  });

  app.post(
    '/v1/admin/pricing/promotions',
    write(promotionCreateSchema, true, () => createPromotion)
  );
  app.patch(
    '/v1/admin/pricing/promotions/:id',
    write(
      promotionPatchSchema,
      false,
      (id) => (tx, body, actor) => patchPromotion(tx, id, body, actor)
    )
  );
  app.post(
    '/v1/admin/pricing/coupons',
    write(couponCreateSchema, true, () => createCoupon)
  );
  app.patch(
    '/v1/admin/pricing/coupons/:id',
    write(
      couponPatchSchema,
      false,
      (id) => (tx, body, actor) => patchCoupon(tx, id, body, actor)
    )
  );

  // Public on purpose, like the ledger: the refusal holds for anyone and says nothing.
  for (const { url, allow } of UNDELETABLE_PATHS) {
    app.route({
      method: 'DELETE',
      url,
      handler: (_request, reply) =>
        reply
          .code(405)
          .header('Allow', allow)
          .type(PROBLEM_TYPE)
          .send(problem(405, 'Method not allowed', 'PRICING_DELETE_FORBIDDEN')),
    });
  }
}
