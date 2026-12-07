/**
 * The wishlist and the stock alerts of the signed-in account (FC 093 F1): `/v1/account/wishlist`
 * and `/v1/account/stock-alerts`, guarded by `account:self`. The account is always the session's
 * (A01), every write runs once per `Idempotency-Key`, and the caps and the eligibility are judged
 * by the pure gates of `engagementGates` inside the transaction.
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  engagementListSchema,
  engagementParams,
  engagementSavedSchema,
} from '../../../../lib/account/engagementTypes';
import { problem } from '../lib/problem';
import type { Db, Transactional, TxQuery } from '../services/db';
import {
  addStockAlert,
  addWishlistItem,
  type EngagementRefusal,
  listStockAlerts,
  listWishlist,
  removeStockAlert,
  removeWishlistItem,
} from '../services/engagement';
import { checkIdempotencyKey } from '../services/idempotency';
import type { SessionUser } from '../services/identity';
import { refuse, runOnce } from './catalogMutation';

/** Dependencies of the routes. */
interface EngagementDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
}

/** What each refusal answers. */
const REFUSALS: Record<EngagementRefusal, [number, string]> = {
  PRODUCT_NOT_FOUND: [404, 'Product not found'],
  ENGAGEMENT_PRODUCT_INELIGIBLE: [409, 'This product cannot be saved that way'],
  ENGAGEMENT_CAP_REACHED: [409, 'The list is full'],
};

/** One resource: its two lists and its three verbs. */
interface Resource {
  path: string;
  list: (db: Db, userId: string) => ReturnType<typeof listWishlist>;
  add: (
    tx: TxQuery,
    userId: string,
    slug: string
  ) => ReturnType<typeof addWishlistItem>;
  remove: (tx: TxQuery, userId: string, slug: string) => Promise<void>;
}

const RESOURCES: readonly Resource[] = [
  {
    path: '/v1/account/wishlist',
    list: listWishlist,
    add: addWishlistItem,
    remove: removeWishlistItem,
  },
  {
    path: '/v1/account/stock-alerts',
    list: listStockAlerts,
    add: addStockAlert,
    remove: removeStockAlert,
  },
];

/** The key of a write, or the refusal already sent. */
function keyOf(request: FastifyRequest, reply: FastifyReply): string | null {
  const key = checkIdempotencyKey(request.headers['idempotency-key']);
  if (key.code === 'IDEMP_KEY_ACCEPTED') return key.key;
  refuse(reply, 400, 'Idempotency-Key required', key.code);
  return null;
}

/**
 * Registers the list, the addition and the removal of both resources.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
 */
export function registerEngagementRoutes(
  app: FastifyInstance,
  deps: EngagementDeps
): void {
  for (const resource of RESOURCES) {
    app.get(resource.path, async (request) =>
      engagementListSchema.parse({
        items: await resource.list(
          deps.db,
          (request.user as SessionUser).userId
        ),
      })
    );

    app.put(`${resource.path}/:slug`, async (request, reply) => {
      const key = keyOf(request, reply);
      if (key === null) return reply;
      const params = engagementParams.safeParse(request.params);
      if (!params.success) {
        return refuse(reply, 400, 'Invalid product', 'INVALID_REQUEST');
      }
      return runOnce(deps, request, reply, key, async (tx, userId) => {
        const verdict = await resource.add(tx, userId, params.data.slug);
        if (verdict !== 'ENGAGEMENT_WRITE_ALLOWED') {
          const [status, title] = REFUSALS[verdict];
          return { status, body: problem(status, title, verdict) };
        }
        return {
          status: 200,
          body: engagementSavedSchema.parse({ saved: true }),
        };
      });
    });

    app.delete(`${resource.path}/:slug`, async (request, reply) => {
      const key = keyOf(request, reply);
      if (key === null) return reply;
      const params = engagementParams.safeParse(request.params);
      if (!params.success) {
        return refuse(reply, 400, 'Invalid product', 'INVALID_REQUEST');
      }
      return runOnce(deps, request, reply, key, async (tx, userId) => {
        await resource.remove(tx, userId, params.data.slug);
        return { status: 204, body: null };
      });
    });
  }
}
