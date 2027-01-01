/**
 * The verified-purchase reviews (FC 094 F1): the public list of a product, the account's own
 * reviews and the moderation queue.
 *
 * - `GET /v1/catalog/products/:slug/reviews` is public: the published reviews of a product, newest
 *   first, by cursor, with an optional filter by stars and the summary of the whole product. Of a
 *   family, or of any of its variants, they are those of the whole family (FC 148).
 * - `GET|POST /v1/account/reviews` and `PATCH /v1/account/reviews/:id` are the account's own
 *   (`account:self`): the account is always the session's (A01), a write runs once per
 *   `Idempotency-Key`, the creation also needs the anti-bot answer, and what a review may say and
 *   who may write it is judged by the pure gates of `reviewGates`.
 * - `GET /v1/admin/reviews`, `PATCH /v1/admin/reviews/:id/moderate` and
 *   `POST /v1/admin/reviews/bulk-approve` (FC 125, up to 50 pending reviews at once) need
 *   `reviews:moderate`, which app.ts checks before anything here runs. A moderation never looks at
 *   the stars.
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  accountReviewsSchema,
  adminReviewsPageSchema,
  adminReviewsQuery,
  bulkApproveReviewsResponseSchema,
  bulkApproveReviewsSchema,
  moderateReviewSchema,
  productReviewsPageSchema,
  productReviewsParams,
  productReviewsQuery,
  reviewCreateSchema,
  reviewEditSchema,
  reviewIdParams,
  reviewSavedSchema,
} from '../../../../lib/account/reviewTypes';
import type { AuthSecrets } from '../config';
import { judgeListQuery, timeCursorSchema } from '../lib/keyset';
import { problem } from '../lib/problem';
import { checkChallenge } from '../services/botChallenge';
import type { Db, Transactional } from '../services/db';
import { checkIdempotencyKey } from '../services/idempotency';
import type { SessionUser } from '../services/identity';
import {
  bulkApproveReviews,
  createReview,
  editReview,
  moderateReview,
  ownReviews,
  publishedReviews,
  reviewQueue,
  type ReviewRefusal,
} from '../services/reviews';
import { refuse, runOnce } from './catalogMutation';

/** Dependencies of the routes. */
interface ReviewDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
  /** The identity secrets, which sign the anti-bot challenge; the guard answers 503 without them. */
  auth: AuthSecrets | null;
}

/** What each refusal answers. */
const REFUSALS: Record<ReviewRefusal, [number, string]> = {
  REVIEW_ORDER_NOT_OWNED: [404, 'Order line not found'],
  REVIEW_ORDER_NOT_DELIVERED: [409, 'The order has not been delivered'],
  REVIEW_LINE_REFUNDED: [409, 'The line was refunded'],
  REVIEW_PRODUCT_ALREADY_REVIEWED: [409, 'The product is already reviewed'],
  REVIEW_TEXT_LENGTH: [400, 'The text is too short or too long'],
  REVIEW_TEXT_NOT_PLAIN: [400, 'The text must be plain, without links'],
  REVIEW_NOT_FOUND: [404, 'Review not found'],
  REVIEW_EDIT_NOT_ALLOWED: [409, 'This review cannot be edited'],
  REVIEW_EDIT_WINDOW_CLOSED: [409, 'The edit window has closed'],
  REVIEW_MODERATION_FORBIDDEN: [403, 'Moderation not allowed'],
  REVIEW_INVALID_TRANSITION: [409, 'The review is not in a state for that'],
  REVIEW_REASON_REQUIRED: [400, 'A rejection needs a reason of the catalog'],
};

/** The public list: 120 a minute per address is far more than a person reads. */
const PUBLIC_LIMIT = {
  config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
};

/** A write of the account: 10 a minute per address. */
const WRITE_LIMIT = {
  config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
};

/** The refusal of a service, as the problem it answers. */
const refusal = (code: ReviewRefusal) => {
  const [status, title] = REFUSALS[code];
  return { status, body: problem(status, title, code) };
};

/** The key of a write, or the refusal already sent. */
function keyOf(request: FastifyRequest, reply: FastifyReply): string | null {
  const key = checkIdempotencyKey(request.headers['idempotency-key']);
  if (key.code === 'IDEMP_KEY_ACCEPTED') return key.key;
  refuse(reply, 400, 'Idempotency-Key required', key.code);
  return null;
}

/**
 * Registers the reviews routes.
 *
 * @param app - Fastify instance.
 * @param deps - Database, clock and the identity secrets.
 */
export function registerReviewRoutes(
  app: FastifyInstance,
  deps: ReviewDeps
): void {
  app.get(
    '/v1/catalog/products/:slug/reviews',
    PUBLIC_LIMIT,
    async (request, reply) => {
      const params = productReviewsParams.safeParse(request.params);
      const query = judgeListQuery(request.query, {
        query: productReviewsQuery,
        defaultLimit: 20,
        maxLimit: 50,
        cursor: timeCursorSchema,
      });
      if (!params.success) {
        return refuse(reply, 400, 'Invalid product', 'INVALID_REQUEST');
      }
      if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
      const page = await publishedReviews(deps.db, params.data.slug, {
        limit: query.limit,
        cursor: query.cursor,
        rating: query.filters.rating ?? null,
      });
      if (page === null) {
        return refuse(reply, 404, 'Product not found', 'PRODUCT_NOT_FOUND');
      }
      return productReviewsPageSchema.parse(page);
    }
  );

  app.get('/v1/account/reviews', async (request) =>
    accountReviewsSchema.parse(
      await ownReviews(deps.db, (request.user as SessionUser).userId)
    )
  );

  app.post('/v1/account/reviews', WRITE_LIMIT, async (request, reply) => {
    const key = keyOf(request, reply);
    if (key === null) return reply;
    const body = reviewCreateSchema.safeParse(request.body);
    if (!body.success) {
      return refuse(reply, 400, 'Invalid review', 'INVALID_REQUEST');
    }
    return runOnce(deps, request, reply, key, async (tx, userId) => {
      // Inside the once-only work: a repeated key answers again without spending a second challenge.
      const bot = await checkChallenge(
        deps.db,
        (deps.auth as AuthSecrets).secret,
        body.data.altcha,
        deps.now()
      );
      if (bot !== 'passed') {
        return {
          status: 400,
          body: problem(400, 'Anti-bot check failed', bot),
        };
      }
      const outcome = await createReview(tx, { ...body.data, userId });
      if (typeof outcome === 'string') return refusal(outcome);
      return { status: 201, body: reviewSavedSchema.parse(outcome) };
    });
  });

  app.patch('/v1/account/reviews/:id', WRITE_LIMIT, async (request, reply) => {
    const key = keyOf(request, reply);
    if (key === null) return reply;
    const params = reviewIdParams.safeParse(request.params);
    const body = reviewEditSchema.safeParse(request.body);
    if (!params.success || !body.success) {
      return refuse(reply, 400, 'Invalid review', 'INVALID_REQUEST');
    }
    return runOnce(deps, request, reply, key, async (tx, userId) => {
      const outcome = await editReview(
        tx,
        { ...body.data, userId, id: params.data.id },
        deps.now()
      );
      if (typeof outcome === 'string') return refusal(outcome);
      return { status: 200, body: reviewSavedSchema.parse(outcome) };
    });
  });

  app.get('/v1/admin/reviews', async (request, reply) => {
    const query = judgeListQuery(request.query, {
      query: adminReviewsQuery,
      defaultLimit: 20,
      maxLimit: 50,
      cursor: timeCursorSchema,
    });
    if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
    return adminReviewsPageSchema.parse(
      await reviewQueue(deps.db, {
        limit: query.limit,
        cursor: query.cursor,
        status: query.filters.status ?? null,
        q: query.filters.q,
        lang: query.filters.lang,
      })
    );
  });

  app.patch('/v1/admin/reviews/:id/moderate', async (request, reply) => {
    const key = keyOf(request, reply);
    if (key === null) return reply;
    const params = reviewIdParams.safeParse(request.params);
    const body = moderateReviewSchema.safeParse(request.body);
    if (!params.success || !body.success) {
      return refuse(reply, 400, 'Invalid moderation', 'INVALID_REQUEST');
    }
    return runOnce(deps, request, reply, key, async (tx, userId) => {
      const outcome = await moderateReview(
        tx,
        {
          ...body.data,
          id: params.data.id,
          actor: { userId, ip: request.ip },
        },
        deps.now()
      );
      if (typeof outcome === 'string') return refusal(outcome);
      return { status: 200, body: reviewSavedSchema.parse(outcome) };
    });
  });

  // FC 125 T1.3: the key first, then the batch; the permission was checked by app.ts.
  app.post('/v1/admin/reviews/bulk-approve', async (request, reply) => {
    const key = keyOf(request, reply);
    if (key === null) return reply;
    const body = bulkApproveReviewsSchema.safeParse(request.body);
    if (!body.success) {
      return refuse(reply, 400, 'Invalid batch', 'INVALID_REQUEST');
    }
    return runOnce(deps, request, reply, key, async (tx, userId) => {
      const outcome = await bulkApproveReviews(
        tx,
        { ids: body.data.ids, actor: { userId, ip: request.ip } },
        deps.now()
      );
      return {
        status: 200,
        body: bulkApproveReviewsResponseSchema.parse(outcome),
      };
    });
  });
}
