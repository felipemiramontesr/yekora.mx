/**
 * `GET /v1/orders/:order_number` (FC 012 F2): the buyer's view of one order, for the return
 * pages. Access needs the order's token in `Authorization: Bearer <token>`; the token was handed
 * to the browser once and is stored only as an HMAC, compared in constant time. A missing,
 * wrong or unknown order or token gets the same 404, so the endpoint never tells which order
 * numbers exist (A01). No personal data leaves: only status, method, amounts and times.
 *
 * Expired reservations are released before reading, so a lapsed order reads EXPIRED.
 *
 * @module
 */
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  orderViewSchema,
  splitStatus,
} from '../../../../lib/checkout/checkoutTypes';
import type { PaymentsConfig } from '../config';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import { expireOverdueOrders } from '../services/checkout';
import { tokenHash } from '../services/checkoutCrypto';
import type { Db, Transactional } from '../services/db';
import { findOrder } from '../services/orderReads';

/** Dependencies of the order route. */
interface OrderDeps {
  /** Database with transactions (lazy expiry). */
  db: Db & Transactional;
  /** Checkout secrets (the token pepper). */
  payments: PaymentsConfig;
  /** Clock, injectable for tests. */
  now: () => Date;
}

interface OrderRow {
  id: number;
  order_number: string;
  status: string;
  method: string;
  items_total_mxn_cents: number;
  discount_mxn_cents: number | string;
  coupon_code: string | null;
  shipping_total_mxn_cents: number;
  total_mxn_cents: number;
  expires_at: Date;
  paid_at: Date | null;
  access_token_hash: Buffer;
}

/** Shape of a public order number; also the path parameter of the API contract (contract.ts). */
export const ORDER_NUMBER = /^YEK-\d{4}-[0-9A-Z]{8}$/;
/** The order access token header; also a header of the API contract (contract.ts). */
export const BEARER = /^Bearer ([\w-]{43})$/;

/**
 * Every order path (FC 028 T2.6a): read-only in this delivery, so each write method gets 405.
 * The order state machine with its writes belongs to FC 031.
 */
export const ORDER_PATHS = [
  '/v1/orders/:order_number',
  '/v1/account/orders',
  '/v1/account/orders/:order_number',
  '/v1/admin/orders',
  '/v1/admin/orders/:order_number',
] as const;

/** The methods that would write. */
export const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;

/**
 * Registers the 405 answer of every write on an order path. Public on purpose: the refusal
 * holds for anyone, before any session is looked at, and it reveals nothing.
 *
 * @param app - Fastify instance.
 */
export function registerOrderWriteRefusals(app: FastifyInstance): void {
  for (const url of ORDER_PATHS) {
    app.route({
      method: [...WRITE_METHODS],
      url,
      handler: (_request, reply) =>
        reply
          .code(405)
          .header('Allow', 'GET, HEAD')
          .type(PROBLEM_TYPE)
          .send(problem(405, 'Method not allowed', 'ORDERS_READ_ONLY')),
    });
  }
}

/**
 * One order by its public number for the account area and the panel, after releasing lapsed
 * reservations so it reads its true status.
 *
 * @param deps - Database with transactions and clock.
 * @param orderNumber - The path parameter, not yet validated.
 * @returns The order and its owner, or null when malformed or unknown.
 */
export async function lookUpOrder(
  deps: { db: Db & Transactional; now: () => Date },
  orderNumber: string
): ReturnType<typeof findOrder> {
  if (!ORDER_NUMBER.test(orderNumber)) return null;
  await expireOverdueOrders(deps.db, deps.now());
  return findOrder(deps.db, orderNumber);
}

/**
 * Registers the order status route.
 *
 * @param app - Fastify instance.
 * @param deps - Database, configuration and clock.
 */
export function registerOrderRoutes(
  app: FastifyInstance,
  deps: OrderDeps
): void {
  app.get(
    '/v1/orders/:order_number',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const notFound = () =>
        reply.code(404).type(PROBLEM_TYPE).send(problem(404, 'Not found'));
      const secrets = deps.payments.checkout;
      if (secrets === null) {
        return reply
          .code(503)
          .type(PROBLEM_TYPE)
          .send(problem(503, 'Payments unavailable', 'SERVICE_UNAVAILABLE'));
      }
      const { order_number: orderNumber } = request.params as {
        order_number: string;
      };
      const token = BEARER.exec(request.headers.authorization ?? '')?.[1];
      if (!ORDER_NUMBER.test(orderNumber) || token === undefined)
        return notFound();

      await expireOverdueOrders(deps.db, deps.now());
      const [row] = await deps.db.query<OrderRow>(
        'SELECT o.id, o.order_number, s.code AS status, m.code AS method, o.items_total_mxn_cents, o.discount_mxn_cents, o.coupon_code, o.shipping_total_mxn_cents, o.total_mxn_cents, o.expires_at, o.paid_at, o.access_token_hash FROM orders o JOIN order_statuses s ON s.id = o.status_id JOIN payment_methods m ON m.id = o.payment_method_id WHERE o.order_number = ? AND o.blocked_at IS NULL',
        [orderNumber]
      );
      if (
        row === undefined ||
        !timingSafeEqual(
          Buffer.from(row.access_token_hash),
          tokenHash(secrets.tokenPepper, token)
        )
      ) {
        return notFound();
      }
      // FC 111 T0.4: the products are read only after the token matched (A4, catalog data only).
      const lines = await deps.db.query<{
        sku: string;
        name_es: string;
        name_en: string;
        quantity: number;
        unit_price_mxn_cents: number | string;
        line_total_mxn_cents: number | string;
      }>(
        'SELECT i.sku, p.name_es, p.name_en, i.quantity, i.unit_price_mxn_cents, i.line_total_mxn_cents FROM order_items i JOIN products p ON p.id = i.product_id WHERE i.order_id = ? ORDER BY i.id',
        [row.id]
      );
      // Validated on the way out: the same contract the return pages parse.
      const { status, fulfillment } = splitStatus(row.status);
      return orderViewSchema.parse({
        orderNumber: row.order_number,
        status,
        fulfillment,
        method: row.method,
        itemsTotalMxnCents: Number(row.items_total_mxn_cents),
        discountMxnCents: Number(row.discount_mxn_cents),
        couponCode: row.coupon_code,
        shippingTotalMxnCents: Number(row.shipping_total_mxn_cents),
        totalMxnCents: Number(row.total_mxn_cents),
        expiresAt: new Date(row.expires_at).toISOString(),
        paidAt:
          row.paid_at === null ? null : new Date(row.paid_at).toISOString(),
        lines: lines.map((line) => ({
          sku: line.sku,
          nameEs: line.name_es,
          nameEn: line.name_en,
          quantity: Number(line.quantity),
          unitPriceMxnCents: Number(line.unit_price_mxn_cents),
          lineTotalMxnCents: Number(line.line_total_mxn_cents),
        })),
      });
    }
  );
}
