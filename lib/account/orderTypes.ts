/**
 * Read-only order contract of the account area and the panel (FC 028 F1, T2.6), shared by the
 * browser and the API like the checkout's (ADR 0008). It depends on Zod and the checkout
 * contract only, so the API bundle can import it.
 *
 * An order is shown with its whole life cycle: status, method, amounts, times, the lines as
 * sold and the payment events the reconciliation recorded. No personal data travels here: the
 * buyer's name, e-mail, phone and address stay encrypted in the database (YekoraALE).
 *
 * @module
 */
import { z } from 'zod';
import { cursorFields, cursorPage, searchFields } from './cursorPage';
import { locationQueryField, locationRowField } from './locationTypes';
import { blockedAccessFields } from './retentionTypes';
import { ORDER_STATUS_CODES, orderViewSchema } from '../checkout/checkoutTypes';

/** One order in a list: the buyer's view plus when it was placed and whether it was a test. */
const orderSummarySchema = orderViewSchema.omit({ lines: true }).extend({
  /** When the order was placed, ISO 8601. */
  createdAt: z.string(),
  /** True for sandbox purchases (purged before go-live). */
  isTest: z.boolean(),
  /** The store of the order, in the panel only (FC 127). */
  ...locationRowField,
});

/** A summary of one order. */
export type OrderSummary = z.infer<typeof orderSummarySchema>;

/** One page of orders, newest first, continued by cursor (FC 084). */
export const orderPageSchema = cursorPage(orderSummarySchema);

/** One line as sold: SKU and prices copied at purchase time. */
const orderLineSchema = z.object({
  sku: z.string(),
  /** Catalog name of the product, per language (FC 111 A4); optional for older answers (Q03). */
  nameEs: z.string().optional(),
  nameEn: z.string().optional(),
  quantity: z.number().int().positive(),
  unitPriceMxnCents: z.number().int().positive(),
  lineTotalMxnCents: z.number().int().positive(),
  /** Whether this line may be returned: the value it sold with (FC 073 T2.5), not the product's now. */
  allowsReturn: z.boolean(),
  /** Units already asked back, in every request (FC 073): what is left to return is `quantity` minus this. */
  returnedQuantity: z.number().int().min(0),
});

/** One payment notification and what the reconciliation decided about it. */
const paymentEventSchema = z.object({
  processor: z.enum(['STRIPE', 'MERCADO_PAGO']),
  eventType: z.string(),
  processorStatus: z.string().nullable(),
  amountMxnCents: z.number().int().nonnegative().nullable(),
  /** The transition it applied, or null when it changed nothing. */
  resultingStatus: z.enum(ORDER_STATUS_CODES).nullable(),
  /** A mismatch or a late payment, flagged for review. */
  isAlert: z.boolean(),
  /** When the API received it, ISO 8601. */
  receivedAt: z.string(),
});

/** One order with its lines and its payment events, in the order they happened. */
export const orderDetailSchema = orderSummarySchema.extend({
  lines: z.array(orderLineSchema),
  paymentEvents: z.array(paymentEventSchema),
  /** The parcel (FC 068): who carries it and under which tracking number, null until it ships. */
  carrier: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  trackingUrl: z.string().nullable(),
  /** When it left and when it arrived, ISO 8601, null while they have not happened. */
  shippedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  /**
   * Where it was sold (FC 142): only an online purchase may be revoked within five business days.
   * Optional, so older answers still parse (Q03); the buyer's page reads its absence as online.
   */
  channel: z.enum(['online', 'pos']).optional(),
});

/** The detail of one order. */
export type OrderDetail = z.infer<typeof orderDetailSchema>;

/** Paging of an order list: 20 per page by default, 50 at most (the route sets the default). */
const paging = cursorFields(50);

/** Query of `GET /v1/account/orders`. */
export const accountOrdersQuery = z.strictObject({
  ...paging,
  ...searchFields,
});

/**
 * Query of `GET /v1/admin/orders`: paging, optionally one status, and, for the owner alone, the
 * blocked orders of deleted accounts with the legal reason to read them (FC 095 T1.2).
 */
export const adminOrdersQuery = z.strictObject({
  ...paging,
  ...searchFields,
  status: z.enum(ORDER_STATUS_CODES).optional(),
  ...blockedAccessFields,
  ...locationQueryField,
});

/** Query of `GET /v1/admin/orders/:order_number`: only what reads a blocked order. */
export const adminOrderQuery = z.strictObject(blockedAccessFields);
