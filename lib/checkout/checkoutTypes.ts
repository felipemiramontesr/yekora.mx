/**
 * Checkout contract shared by the browser and the API route (FC 012, ADR 0008: one set of Zod
 * schemas for both ends). It depends on Zod and the cart contract only, so the API bundle can
 * import it.
 *
 * The browser sends the cart lines, the chosen payment method, the buyer's contact and
 * shipping address, the privacy consent and the total it showed. The server re-quotes
 * everything; the total is only compared (409 PRICE_CHANGED when it moved), never charged.
 * Address validity includes the state being one of the 32 shipping zones (T1.1 A).
 *
 * @module
 */
import { z } from 'zod';
import { cartLinesSchema } from '../cart/cartTypes';
import { MEXICAN_STATES } from '../cart/mxStates';

/** Methods the buyer picks in the checkout (Ω, 112_AN): card and OXXO by Stripe, the rest by Mercado Pago. */
export const PAYMENT_METHOD_CODES = [
  'CARD',
  'OXXO',
  'SPEI',
  'MERCADO_PAGO_BALANCE',
] as const;

/**
 * The methods an order may carry: the checkout's, plus the counter's (FC 076), which the checkout
 * never offers nor accepts.
 */
const ORDER_METHOD_CODES = [
  ...PAYMENT_METHOD_CODES,
  'POS_CASH',
  'POS_CARD_MANUAL',
] as const;

const STATE_CODES = new Set(MEXICAN_STATES.map((state) => state.code));

const text = (max: number) => z.string().trim().min(1).max(max);

/** Buyer's contact (personal data: stored only encrypted). */
export const customerSchema = z.strictObject({
  name: z.string().trim().min(3).max(120),
  // Trimmed first, then checked as an e-mail (Zod 4 format schema).
  email: z.string().trim().pipe(z.email().max(254)),
  phone: z.string().regex(/^\d{10}$/, 'Phone must be 10 digits'),
});

/** Mexican shipping address; the state must be one of the 32 zones (T1.1 A). */
export const shippingAddressSchema = z.strictObject({
  street: text(120),
  exteriorNumber: text(20),
  interiorNumber: z.string().trim().max(20).optional(),
  neighborhood: text(120),
  municipality: text(120),
  stateCode: z
    .string()
    .refine((code) => STATE_CODES.has(code), 'Unknown Mexican state'),
  postalCode: z.string().regex(/^\d{5}$/, 'Postal code must be 5 digits'),
  references: z.string().trim().max(200).optional(),
});

/** Body of `POST /v1/checkout`. */
export const checkoutRequestSchema = z.strictObject({
  items: cartLinesSchema,
  method: z.enum(PAYMENT_METHOD_CODES),
  customer: customerSchema,
  address: shippingAddressSchema,
  privacyConsent: z.boolean(),
  /**
   * A signed-in buyer who typed a new address asks to keep it in their book of addresses (FC 051
   * T1.4). Ignored for a guest and when the account already holds five.
   */
  saveAddress: z.boolean().optional(),
  /**
   * A signed-in buyer paying by card asks Stripe to keep it for later purchases (FC 054 T1.3).
   * Ignored for a guest and for any other method.
   */
  savePaymentMethod: z.boolean().optional(),
  /** Total with shipping the buyer saw, MXN cents: compared, never charged. */
  expectedTotalMxnCents: z.number().int().nonnegative(),
  /**
   * FC 085: the coupon the buyer applied in the cart, judged again here under lock. A coupon
   * that no longer applies refuses the checkout with its reason: never a silent full price.
   */
  couponCode: z.string().max(64).optional(),
});

/** A validated checkout request. */
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;

/** Answer of `POST /v1/checkout` (201). */
export const checkoutSessionSchema = z.object({
  orderNumber: z.string(),
  /** Order access token: kept by the browser for the return page, never sent to a processor. */
  accessToken: z.string(),
  /** Hosted payment page (Stripe or Mercado Pago). */
  redirectUrl: z.url(),
  /** End of the stock reservation, ISO 8601. */
  expiresAt: z.string(),
  totalMxnCents: z.number().int().positive(),
});

/** The six order statuses a client already knows (FSM of FC 012, `order_statuses`). */
export const ORDER_STATUS_CODES = [
  'PENDING_PAYMENT',
  'PAID',
  'EXPIRED',
  'CANCELLED',
  'REFUNDED',
  'NEEDS_REVIEW',
] as const;

/** The three steps of the fulfillment of a paid order (FC 068, `order_statuses` 7, 8 and 9). */
export const FULFILLMENT_CODES = ['PREPARING', 'SHIPPED', 'DELIVERED'] as const;

/** One of the six statuses a client knows. */
type OrderStatusCode = (typeof ORDER_STATUS_CODES)[number];

/** One step of the fulfillment. */
type FulfillmentCode = (typeof FULFILLMENT_CODES)[number];

/**
 * Splits the status of the database into what the API has always answered and what FC 068 adds.
 * An order being prepared, shipped or delivered has been paid, so its `status` stays `PAID` and
 * its step travels apart as `fulfillment`: a new answer property, which ADR 0014 allows, instead
 * of three new values of a closed enum, which would break a web bundle cached before the change.
 *
 * @param code - `order_statuses.code`, any of the nine.
 * @returns The status a client knows and the fulfillment step, or null before the order has one.
 */
export function splitStatus(code: string): {
  status: OrderStatusCode;
  fulfillment: FulfillmentCode | null;
} {
  const step = FULFILLMENT_CODES.find((candidate) => candidate === code);
  return step === undefined
    ? { status: code as OrderStatusCode, fulfillment: null }
    : { status: 'PAID', fulfillment: step };
}

/** Answer of `GET /v1/orders/:order_number`: status, method, amounts and times, no personal data. */
/**
 * One product the buyer bought, as the return pages list it (FC 111 A4): the SKU, the catalog
 * name in both languages, and the quantity and prices copied at purchase time. Catalog data
 * only: no personal data travels here (T0.3).
 */
const orderViewLineSchema = z.object({
  sku: z.string(),
  nameEs: z.string(),
  nameEn: z.string(),
  quantity: z.number().int().positive(),
  unitPriceMxnCents: z.number().int().positive(),
  lineTotalMxnCents: z.number().int().positive(),
});

/** The buyer's view of one order, as the return pages read it. */
export const orderViewSchema = z.object({
  orderNumber: z.string(),
  status: z.enum(ORDER_STATUS_CODES),
  method: z.enum(ORDER_METHOD_CODES),
  /** What the products cost after the discount, VAT included. */
  itemsTotalMxnCents: z.number().int().nonnegative(),
  /**
   * What the coupon took off the products (FC 141). Optional: the site and the API are published
   * in parallel, so an older answer without it still parses (Q03).
   */
  discountMxnCents: z.number().int().nonnegative().optional(),
  /** The coupon of the order, or null without one (FC 141); absent in older answers (Q03). */
  couponCode: z.string().nullish(),
  shippingTotalMxnCents: z.number().int().nonnegative(),
  totalMxnCents: z.number().int().positive(),
  /** End of the payment window, ISO 8601. */
  expiresAt: z.string(),
  /** When the payment was settled, ISO 8601, or null. */
  paidAt: z.string().nullable(),
  /**
   * Where a paid order is in its fulfillment (FC 068): being prepared, shipped or delivered, or
   * null before that. Its `status` stays `PAID` meanwhile.
   */
  fulfillment: z.enum(FULFILLMENT_CODES).nullable().optional(),
  /** The products bought (FC 111 A4); optional, so older answers still parse (Q03). */
  lines: z.array(orderViewLineSchema).optional(),
});

/** The buyer's view of one order. */
export type OrderView = z.infer<typeof orderViewSchema>;

/** How the summary of an order reads its products and its discount. */
interface OrderBreakdown {
  /** The products before the discount: the sum of the lines the buyer sees. */
  grossMxnCents: number;
  /** What was taken off, or 0 when the summary shows no discount row (T1.1). */
  discountMxnCents: number;
  /** The coupon the row names, or null when it only says «Descuento» (T1.2). */
  code: string | null;
}

/**
 * The products and the discount of an order as its summary shows them (FC 141 T1.1, T1.2). The
 * lines keep their full price and the stored total is already net, so without this the two did not
 * add up for the buyer. The order pages and the order e-mail all read it from here.
 *
 * @param order - The net total of the products, the discount and the coupon, as the API sends them.
 * @returns The gross total, the discount and the code to name.
 */
export function orderBreakdown(
  order: Pick<
    OrderView,
    'itemsTotalMxnCents' | 'discountMxnCents' | 'couponCode'
  >
): OrderBreakdown {
  const discountMxnCents = order.discountMxnCents ?? 0;
  return {
    grossMxnCents: order.itemsTotalMxnCents + discountMxnCents,
    discountMxnCents,
    code: order.couponCode || null,
  };
}

/** Where the processors send the buyer back, per language (pages of FC 012 F3). */
export const CHECKOUT_RETURN_PATHS = {
  'es-MX': { success: '/checkout/exito/', cancel: '/checkout/cancelado/' },
  en: { success: '/en/checkout/success/', cancel: '/en/checkout/cancel/' },
} as const;
