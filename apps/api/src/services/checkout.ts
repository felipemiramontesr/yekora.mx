/**
 * Checkout core (FC 012 F2): turns a validated cart and buyer into a pending order with its
 * stock reserved and a hosted payment session, following the truth tables in order.
 *
 * T1.1 ClientPayloadValid ⟺ K ∧ A ∧ C, evaluated K → A → C:
 *   K the chosen method's processor and the checkout secrets are configured, else 503
 *     SERVICE_UNAVAILABLE before reading anything else;
 *   A contact and address pass the shared schema and the state is one of the 32 zones, else
 *     400 INVALID_SHIPPING_ADDRESS;
 *   C the privacy box is ticked, else 400 PRIVACY_CONSENT_REQUIRED.
 * Then the cart must be quotable (400 EMPTY_OR_UNAVAILABLE_CART), and
 * T1.2 SessionCreated ⟺ D ∧ P ∧ I, evaluated D → P → I:
 *   D the FC 011 quote to the address's state prices shipping, else 400
 *     UNSERVICEABLE_DESTINATION;
 *   P the quoted total equals the one the buyer saw, else 409 PRICE_CHANGED;
 *   I every line's stock is reserved atomically, else 409 INSUFFICIENT_STOCK and nothing kept.
 *
 * Expired reservations are released lazily, in their own transaction, before each checkout and
 * order lookup: no cron and no public endpoint. The order commits before the processor is
 * called (no transaction held across the network); if the processor then fails, a
 * compensating transaction cancels the order and returns its stock (503).
 *
 * @module
 */
import {
  CHECKOUT_RETURN_PATHS,
  type CheckoutRequest,
  checkoutRequestSchema,
  PAYMENT_METHOD_CODES,
} from '../../../../lib/checkout/checkoutTypes';
import type { CouponRefusal } from '../../../../lib/account/pricingTypes';
import { stateOfPostalCode } from '../../../../lib/cart/postalRanges';
import type { CheckoutSecrets, PaymentsConfig } from '../config';
import { createAddress } from './accountAddresses';
import { quoteCartToDestination } from './cartQuote';
import {
  emailHmac,
  encryptPii,
  newAccessToken,
  newOrderNumber,
  type PiiField,
  tokenHash,
} from './checkoutCrypto';
import type { Db, Transactional, TxQuery } from './db';
import type { CurrentRate } from './exchangeRate';
import { notifyStockAlertsAfterRestock } from './engagement';
import { lockOrderStock } from './inventoryLedger';
import { webWarehouseId } from './locations';
import { enqueueMail } from './outbox';
import type { PaymentMethodCode, PaymentProcessorPort } from './paymentPort';
import {
  judgeCoupon,
  linkedToScope,
  lockCoupon,
  releaseCoupons,
  reserveCoupon,
} from './pricing';
import type { StripeCardsPort } from './stripeAdapter';
import { ensureCustomer } from './stripeCustomer';
import type { ShippingRateProvider } from './shippingPort';

/** Processors by `payment_processors.code`. */
export type ProcessorCode = 'STRIPE' | 'MERCADO_PAGO';

/** Which processor collects each method (Ω, 112_AN). */
const PROCESSOR_OF: Record<PaymentMethodCode, ProcessorCode> = {
  CARD: 'STRIPE',
  OXXO: 'STRIPE',
  SPEI: 'MERCADO_PAGO',
  MERCADO_PAGO_BALANCE: 'MERCADO_PAGO',
};

/** Everything the checkout needs. */
export interface CheckoutDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Current FIX (cached). */
  rate: () => Promise<CurrentRate | null>;
  /** Shipping rates (FC 011). */
  shipping: ShippingRateProvider;
  /** Configured processors; a missing one makes its methods unavailable (K). */
  processors: Partial<Record<ProcessorCode, PaymentProcessorPort>>;
  /** The saved-cards client of Stripe, or null without a Stripe key (FC 054 T1.3). */
  cards?: StripeCardsPort | null;
  /** Mode, URLs and checkout secrets. */
  payments: PaymentsConfig;
  /** Clock, injectable for tests. */
  now: () => Date;
}

/** Machine codes of a refused checkout, one per cause (T1.1, T1.2). */
type RefusalCode =
  | 'INVALID_REQUEST'
  | 'SERVICE_UNAVAILABLE'
  | 'INVALID_SHIPPING_ADDRESS'
  | 'PRIVACY_CONSENT_REQUIRED'
  | 'EMPTY_OR_UNAVAILABLE_CART'
  | 'UNSERVICEABLE_DESTINATION'
  | 'PRICE_CHANGED'
  | 'INSUFFICIENT_STOCK'
  | CouponRefusal;

/** Outcome of one checkout attempt. */
type CheckoutOutcome =
  | {
      ok: true;
      session: {
        orderNumber: string;
        accessToken: string;
        redirectUrl: string;
        expiresAt: string;
        totalMxnCents: number;
      };
    }
  | { ok: false; status: 400 | 409 | 503; code: RefusalCode };

const refuse = (
  status: 400 | 409 | 503,
  code: RefusalCode
): CheckoutOutcome => ({ ok: false, status, code });

/** Rows changed by a write (mysql2 answers writes with a result header, not rows). */
function affected(result: unknown): number {
  return (result as { affectedRows: number }).affectedRows;
}

/**
 * Gives back what some pending orders reserved, each in its own store (FC 127), and answers the
 * alerts of the products that can be sold online again.
 */
async function releaseReservations(
  tx: TxQuery,
  orderIds: readonly number[]
): Promise<void> {
  await lockOrderStock(tx, orderIds);
  await tx.query(
    'UPDATE location_stock ls JOIN (SELECT o.location_id, i.product_id, SUM(i.quantity) AS units FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.id IN (?) GROUP BY o.location_id, i.product_id) r ON r.location_id = ls.location_id AND r.product_id = ls.product_id SET ls.reserved_stock = ls.reserved_stock - r.units',
    [orderIds]
  );
  await notifyStockAlertsAfterRestock(tx, { orderIds });
}

/**
 * Releases every pending reservation whose time is up: the orders become EXPIRED, their units
 * leave `reserved_stock` and their coupons give the use back (FC 085 T2.3), in one transaction
 * that locks exactly those orders.
 *
 * FC 099 T2.4: while a maintenance window counts nothing expires, so the buyers who could not pay
 * because the store was closed keep their order. The same statement reads the window, so the pause
 * costs no extra query.
 *
 * @param db - Database with transactions.
 * @param now - Current time.
 * @returns How many orders expired.
 */
export async function expireOverdueOrders(
  db: Transactional,
  now: Date
): Promise<number> {
  return db.transaction(async (tx) => {
    const overdue = await tx.query<{ id: number }>(
      'SELECT id FROM orders WHERE status_id = 1 AND expires_at < ? AND NOT EXISTS (SELECT 1 FROM store_maintenance m WHERE m.id = 1 AND m.active = 1 AND m.ends_at > ? LOCK IN SHARE MODE) FOR UPDATE',
      [now, now]
    );
    if (overdue.length === 0) return 0;
    const ids = overdue.map((row) => row.id);
    await releaseReservations(tx, ids);
    await tx.query(
      'UPDATE orders SET status_id = 3 WHERE id IN (?) AND status_id = 1',
      [ids]
    );
    await releaseCoupons(tx, ids);
    // FC 066 T2.4: each expired order queues its notice in the same transaction as its change.
    await Promise.all(
      ids.map((orderId) => enqueueMail(tx, { type: 'ORDER_EXPIRED', orderId }))
    );
    return ids.length;
  });
}

/** Reserves every line or none (T1.2 I); throws to roll the transaction back. */
class InsufficientStock extends Error {}

/** A coupon that no longer applies under lock (FC 085 T1.3); rolls the transaction back. */
class CouponRefused extends Error {
  constructor(readonly refusal: CouponRefusal | 'PRICE_CHANGED') {
    super(refusal);
  }
}

/**
 * Reserves the units of a checkout in the web warehouse, the only store the web sells from
 * (FC 127 T1.1). The products are already locked, by id; their stock is taken in that same order.
 */
async function reserveLines(
  tx: TxQuery,
  locationId: number,
  products: readonly LockedProduct[],
  lines: readonly { sku: string; quantity: number }[]
): Promise<void> {
  if (products.length !== lines.length) throw new InsufficientStock();
  const wanted = new Map(lines.map((line) => [line.sku, line.quantity]));
  // One transaction connection runs its queries in order, so the lines still reserve one after
  // another. Every line settles before the verdict, so the rollback never races a pending query.
  const reserved = await Promise.all(
    products.map(async (product) => {
      const quantity = wanted.get(product.sku);
      const result = await tx.query(
        'UPDATE location_stock SET reserved_stock = reserved_stock + ? WHERE location_id = ? AND product_id = ? AND stock - reserved_stock >= ?',
        [quantity, locationId, product.id, quantity]
      );
      return affected(result) === 1;
    })
  );
  if (reserved.includes(false)) throw new InsufficientStock();
}

/**
 * Cancels a pending order in the caller's transaction: it becomes CANCELLED, its units leave
 * `reserved_stock` (no movement of the ledger: a reservation is not stock), its coupon gives the
 * use back, and its notice is queued with the change (FC 066 T2.4, FC 085 T2.3). The notice names
 * no language: the dispatcher reads the account's preference or the order's own (FC 067 T1.1).
 *
 * @param tx - The caller's transaction.
 * @param orderId - `orders.id`.
 * @returns False, changing nothing, when the order was no longer pending.
 */
export async function cancelPendingOrder(
  tx: TxQuery,
  orderId: number
): Promise<boolean> {
  const result = await tx.query(
    'UPDATE orders SET status_id = 4 WHERE id = ? AND status_id = 1',
    [orderId]
  );
  if (affected(result) !== 1) return false;
  await releaseReservations(tx, [orderId]);
  await releaseCoupons(tx, [orderId]);
  await enqueueMail(tx, { type: 'ORDER_CANCELLED', orderId });
  return true;
}

/** Cancels an order whose payment session could not be created. */
async function cancelOrder(db: Transactional, orderId: number): Promise<void> {
  await db.transaction((tx) => cancelPendingOrder(tx, orderId));
}

function methodOf(body: unknown): PaymentMethodCode | null {
  const method = (body as { method?: unknown } | null)?.method;
  return PAYMENT_METHOD_CODES.find((code) => code === method) ?? null;
}

type Refusal = Extract<CheckoutOutcome, { ok: false }>;

/** A request that passed T1.1, with the processor that will collect it. */
interface Admitted {
  request: CheckoutRequest;
  method: PaymentMethodCode;
  processorCode: ProcessorCode;
  processor: PaymentProcessorPort;
  secrets: CheckoutSecrets;
}

/** T1.1 in order K → A → C (plus a well-formed method, needed to know the processor). */
function admit(deps: CheckoutDeps, body: unknown): Refusal | Admitted {
  const method = methodOf(body);
  if (method === null) return refuse(400, 'INVALID_REQUEST') as Refusal;
  // K: closed before anything else is read.
  const processorCode = PROCESSOR_OF[method];
  const processor = deps.processors[processorCode];
  const secrets = deps.payments.checkout;
  if (processor === undefined || secrets === null) {
    return refuse(503, 'SERVICE_UNAVAILABLE') as Refusal;
  }
  const parsed = checkoutRequestSchema.safeParse(body);
  if (!parsed.success) {
    const buyerData = parsed.error.issues.some((issue) =>
      ['customer', 'address'].includes(String(issue.path[0]))
    );
    return refuse(
      400,
      buyerData ? 'INVALID_SHIPPING_ADDRESS' : 'INVALID_REQUEST'
    ) as Refusal;
  }
  if (!parsed.data.privacyConsent) {
    return refuse(400, 'PRIVACY_CONSENT_REQUIRED') as Refusal;
  }
  return { request: parsed.data, method, processorCode, processor, secrets };
}

type Quote = Extract<
  Awaited<ReturnType<typeof quoteCartToDestination>>,
  { ok: true }
>['quote'];

/** Cart quotable, then T1.2 D → P, re-quoted to the checkout address's state. */
async function price(
  deps: CheckoutDeps,
  request: CheckoutRequest,
  lang: 'es-MX' | 'en'
): Promise<Refusal | Quote> {
  const quoted = await quoteCartToDestination(
    deps.db,
    request.items,
    await deps.rate(),
    lang,
    {
      stateCode: request.address.stateCode,
      postalCode: request.address.postalCode,
    },
    deps.shipping,
    request.couponCode
  );
  if (!quoted.ok) {
    return refuse(
      400,
      quoted.code === 'EMPTY_OR_UNAVAILABLE_CART'
        ? 'EMPTY_OR_UNAVAILABLE_CART'
        : 'INVALID_SHIPPING_ADDRESS'
    ) as Refusal;
  }
  const { shippingCode, totalMxnCents, coupon } = quoted.quote.summary;
  if (shippingCode !== 'STANDARD_RATE' && shippingCode !== 'FREE_SHIPPING') {
    return refuse(400, 'UNSERVICEABLE_DESTINATION') as Refusal;
  }
  // FC 085: a coupon that does not apply refuses with its reason, never a silent full price.
  if (coupon?.refusal) return refuse(409, coupon.refusal) as Refusal;
  if (totalMxnCents !== request.expectedTotalMxnCents) {
    return refuse(409, 'PRICE_CHANGED') as Refusal;
  }
  return quoted.quote;
}

/** What the order row needs besides the quote. */
interface NewOrder {
  orderNumber: string;
  accessToken: string;
  methodId: number;
  now: Date;
  expiresAt: Date;
  /** The signed-in buyer's account (FC 028 decision 1a), or null for a guest. */
  userId: string | null;
  /** The language of the page the buyer bought from, kept with the order (FC 067 T2.4). */
  locale: 'es-MX' | 'en';
}

/** A product of the order as its lock reads it: what a coupon may cover (FC 113). */
interface LockedProduct {
  id: number;
  sku: string;
  category_id: number;
}

/**
 * FC 085 T2.3: the coupon of a checkout, judged again under lock after the products, so two
 * buyers racing for its last use cannot both have it. The discount must be the one quoted;
 * otherwise the total changed under the buyer and the checkout is refused. What the coupon covers
 * is judged on the products as they are under lock (FC 113 T2.2).
 *
 * @returns The coupon to reserve with the discount of each line, or null without one.
 */
async function lockedCoupon(
  tx: TxQuery,
  quote: Quote,
  products: ReadonlyMap<string, LockedProduct>,
  emailHmacHex: string
): Promise<{
  couponId: number;
  code: string;
  discount: number;
  lineDiscounts: number[];
} | null> {
  const quoted = quote.summary.coupon;
  if (quoted === undefined) return null;
  // A quoted coupon carries its discount, and a coupon is never erased (T2.4): the code that
  // was quoted is still there to lock.
  const discount = quote.summary.discountMxnCents as number;
  const locked = (await lockCoupon(
    tx,
    quoted.code,
    emailHmacHex
  )) as NonNullable<Awaited<ReturnType<typeof lockCoupon>>>;
  // Read after the lock of the products: whoever edits their disciplines locks them first.
  const linked = await linkedToScope(
    tx,
    locked.row,
    [...products.values()].map((product) => Number(product.id))
  );
  const judgment = judgeCoupon(
    locked.row,
    quote.items.map((item) => {
      // Every line of a quote that reached here can be bought, so it has its product and its total.
      const product = products.get(item.sku) as LockedProduct;
      return {
        productId: Number(product.id),
        categoryId: Number(product.category_id),
        linkedToScope: linked.has(Number(product.id)),
        totalMxnCents: item.lineTotalMxnCents as number,
      };
    }),
    locked.customerUses
  );
  if (!judgment.ok) throw new CouponRefused(judgment.refusal);
  if (judgment.discountMxnCents !== discount) {
    throw new CouponRefused('PRICE_CHANGED');
  }
  return {
    couponId: judgment.couponId,
    code: judgment.code,
    discount,
    lineDiscounts: judgment.lineDiscountsMxnCents,
  };
}

/** T1.2 I and the order itself, in one transaction: every line reserved, or nothing kept. */
async function persist(
  deps: CheckoutDeps,
  admitted: Admitted,
  quote: Quote,
  order: NewOrder
): Promise<Refusal | number> {
  const { request, secrets } = admitted;
  const { customer, address } = request;
  const summary = quote.summary;
  const seal = (field: PiiField, value: string) =>
    encryptPii(secrets.piiKey, order.orderNumber, field, value);
  const buyerHmac = emailHmac(secrets.emailPepper, customer.email);
  try {
    return await deps.db.transaction(async (tx) => {
      // FC 085 T2.3, FC 127 T2.6: the products are locked first, in one fixed order, then their
      // stock in the web warehouse; the coupon is judged on them after.
      const locked = await tx.query<LockedProduct>(
        'SELECT id, sku, category_id FROM products WHERE sku IN (?) AND is_active = 1 ORDER BY id FOR UPDATE',
        [request.items.map((line) => line.sku)]
      );
      const locationId = await webWarehouseId(tx);
      await reserveLines(tx, locationId, locked, request.items);
      const productIds = new Map(
        locked.map((product) => [product.sku, product.id])
      );
      const coupon = await lockedCoupon(
        tx,
        quote,
        new Map(locked.map((product) => [product.sku, product])),
        buyerHmac.toString('hex')
      );
      const inserted = await tx.query(
        'INSERT INTO orders (location_id, order_number, user_id, status_id, payment_method_id, shipping_zone_id, items_base_mxn_cents, items_tax_mxn_cents, items_total_mxn_cents, shipping_base_mxn_cents, shipping_tax_mxn_cents, shipping_total_mxn_cents, total_mxn_cents, customer_name_enc, customer_email_enc, customer_phone_enc, shipping_address_enc, customer_email_hmac, access_token_hash, privacy_consent_at, expires_at, is_test, locale, coupon_id, coupon_code, discount_mxn_cents) SELECT ?, ?, ?, 1, ?, z.id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM shipping_zones z WHERE z.code = ?',
        [
          locationId,
          order.orderNumber,
          order.userId,
          order.methodId,
          summary.itemsBaseMxnCents,
          summary.itemsTaxMxnCents,
          summary.itemsTotalMxnCents,
          summary.shippingBaseMxnCents,
          summary.shippingTaxMxnCents,
          summary.shippingTotalMxnCents,
          summary.totalMxnCents,
          seal('customer_name', customer.name),
          seal('customer_email', customer.email),
          seal('customer_phone', customer.phone),
          seal('shipping_address', JSON.stringify(address)),
          buyerHmac,
          tokenHash(secrets.tokenPepper, order.accessToken),
          order.now,
          order.expiresAt,
          deps.payments.mode === 'sandbox' ? 1 : 0,
          order.locale,
          coupon?.couponId ?? null,
          coupon?.code ?? null,
          coupon?.discount ?? 0,
          address.stateCode,
        ]
      );
      const id = (inserted as unknown as { insertId: number }).insertId;
      if (coupon !== null) {
        await reserveCoupon(tx, {
          couponId: coupon.couponId,
          orderId: id,
          emailHmacHex: buyerHmac.toString('hex'),
          discountMxnCents: coupon.discount,
        });
      }
      // FC 051 T1.4: a signed-in buyer who asked to keep the address typed here gets it in their
      // book. The order keeps its own sealed copy either way (T2.5); a full book, or a postal code
      // that is not in the state it was typed with, saves nothing and never refuses the payment.
      if (
        order.userId !== null &&
        request.saveAddress === true &&
        stateOfPostalCode(address.postalCode) === address.stateCode
      ) {
        await createAddress(
          tx,
          secrets.piiKey,
          order.userId,
          { ...address, name: customer.name, phone: customer.phone },
          false
        );
      }
      // One multi-row insert: mysql2 expands `VALUES ?` from the nested array, escaping each value.
      // FC 113 T2.4: each line keeps the discount it took, so a refund never has to guess it.
      await tx.query(
        'INSERT INTO order_items (order_id, product_id, sku, quantity, unit_price_mxn_cents, line_base_mxn_cents, line_tax_mxn_cents, line_total_mxn_cents, discount_mxn_cents) VALUES ?',
        [
          quote.items.map((item, index) => [
            id,
            productIds.get(item.sku),
            item.sku,
            item.quantity,
            item.unitPriceMxnCents,
            item.lineBaseMxnCents,
            item.lineTaxMxnCents,
            item.lineTotalMxnCents,
            coupon?.lineDiscounts[index] ?? 0,
          ]),
        ]
      );
      // FC 071 T0.1: each line keeps, as a historical copy, whether its product allowed returns at
      // this moment; a later change of the product never rewrites it.
      await tx.query(
        'UPDATE order_items i JOIN products p ON p.id = i.product_id SET i.allows_return = p.allows_return WHERE i.order_id = ?',
        [id]
      );
      return id;
    });
  } catch (error) {
    if (error instanceof InsufficientStock) {
      return refuse(409, 'INSUFFICIENT_STOCK') as Refusal;
    }
    if (error instanceof CouponRefused) {
      return refuse(409, error.refusal) as Refusal;
    }
    throw error;
  }
}

/**
 * The Stripe customer a card payment is made as (FC 060 T1.1): every signed-in buyer paying by
 * card, whether or not they ask to keep the card, so the hosted page offers the one they keep. If
 * Stripe cannot give the customer, the buyer pays all the same as a guest: neither offering nor
 * keeping a card is ever a reason to refuse a purchase.
 *
 * @returns The customer id, or undefined for a guest, another method or without Stripe.
 */
async function customerForCard(
  deps: CheckoutDeps,
  admitted: Admitted,
  userId: string | null
): Promise<string | undefined> {
  const cards = deps.cards;
  if (userId === null || admitted.method !== 'CARD' || !cards) {
    return undefined;
  }
  try {
    return await ensureCustomer(deps.db, cards, userId);
  } catch {
    return undefined;
  }
}

/**
 * Runs one checkout: validation, quote, reservation, order and hosted session.
 *
 * @param deps - Database, rates, processors, configuration and clock.
 * @param body - The request body as received (validated here).
 * @param lang - Language of the return pages and product names.
 * @param userId - The signed-in buyer, whose account the order joins (FC 028 decision 1a);
 *   null for a guest, as every order was before.
 * @returns The session to redirect to, or the first refusal of the truth tables.
 */
export async function createCheckout(
  deps: CheckoutDeps,
  body: unknown,
  lang: 'es-MX' | 'en',
  userId: string | null = null
): Promise<CheckoutOutcome> {
  const admitted = admit(deps, body);
  if ('ok' in admitted) return admitted;
  const now = deps.now();
  await expireOverdueOrders(deps.db, now);
  const quote = await price(deps, admitted.request, lang);
  if ('ok' in quote) return quote;

  const [methodRow] = await deps.db.query<{ id: number; hold_minutes: number }>(
    'SELECT id, hold_minutes FROM payment_methods WHERE code = ? AND is_active = 1',
    [admitted.method]
  );
  if (methodRow === undefined) return refuse(503, 'SERVICE_UNAVAILABLE');
  const order: NewOrder = {
    orderNumber: newOrderNumber(now),
    accessToken: newAccessToken(),
    methodId: methodRow.id,
    now,
    expiresAt: new Date(
      now.getTime() + Number(methodRow.hold_minutes) * 60_000
    ),
    userId,
    locale: lang,
  };
  const orderId = await persist(deps, admitted, quote, order);
  if (typeof orderId !== 'number') return orderId;

  const paths = CHECKOUT_RETURN_PATHS[lang];
  const customerId = await customerForCard(deps, admitted, userId);
  const webhook =
    admitted.processorCode === 'STRIPE' ? 'stripe' : 'mercadopago';
  const total = quote.summary.totalMxnCents;
  try {
    const session = await admitted.processor.createSession({
      orderNumber: order.orderNumber,
      method: admitted.method,
      totalMxnCents: total,
      description: `Yēkora · ${order.orderNumber}`,
      expiresAt: order.expiresAt,
      now,
      successUrl: `${deps.payments.siteUrl}${paths.success}`,
      cancelUrl: `${deps.payments.siteUrl}${paths.cancel}`,
      notificationUrl: `${deps.payments.apiUrl}/v1/webhooks/${webhook}`,
      ...(customerId !== undefined && {
        customerId,
        saveCard: admitted.request.savePaymentMethod === true,
      }),
    });
    await deps.db.query(
      'UPDATE orders SET processor_reference = ? WHERE id = ?',
      [session.reference, orderId]
    );
    return {
      ok: true,
      session: {
        orderNumber: order.orderNumber,
        accessToken: order.accessToken,
        redirectUrl: session.redirectUrl,
        expiresAt: order.expiresAt.toISOString(),
        totalMxnCents: total,
      },
    };
  } catch {
    // The processor (or recording its reference) failed: give the stock back at once.
    await cancelOrder(deps.db, orderId);
    return refuse(503, 'SERVICE_UNAVAILABLE');
  }
}
