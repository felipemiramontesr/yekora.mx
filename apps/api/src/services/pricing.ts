/**
 * Scheduled offers and discount coupons (FC 085, K-47 part B).
 *
 * The server is the only authority on price (T0.1): the effective price of a product is its offer
 * in force, read in the same statement as the product wherever a price is read (catalog, quote,
 * checkout, point of sale), so there is never one query per product. This module keeps what the
 * places share: the judgment of a coupon (T1.2 then T1.3), its reservation, release and
 * confirmation, and the console's lists and writes (T1.1).
 *
 * Every window is UTC and is judged against `UTC_TIMESTAMP()` (T2.11). Every write that can race
 * another locks in one fixed order: the product first, then its offers; the products of a
 * checkout first, then its coupon (T2.3).
 *
 * @module
 */
import {
  allocateLineDiscounts,
  type Coupon,
  type CouponCreate,
  type CouponPatch,
  type CouponRefusal,
  decideScopedCouponAmount,
  discountFits,
  type DiscountType,
  MIN_CHARGE_MXN_CENTS,
  type Promotion,
  type PromotionCreate,
  type PromotionPatch,
  validateCouponScope,
} from '../../../../lib/account/pricingTypes';
import { pageOf } from '../lib/keyset';
import { labelledSearchOf } from '../lib/searchLabels';
import { recordAudit } from './audit';
import type { Db, TxQuery } from './db';

/** A coupon as the judgment reads it, with whether now is inside its window. */
export interface CouponRow {
  id: number;
  code: string;
  discount_type: DiscountType;
  discount_value: number;
  min_subtotal_mxn_cents: number;
  max_discount_mxn_cents: number | null;
  max_uses: number | null;
  max_uses_per_customer: number | null;
  used_count: number;
  is_active: number;
  /** 1 when `starts_at <= UTC_TIMESTAMP() < ends_at`, computed by the database. */
  in_window: number;
  /** FC 113: the only product, or the only discipline, it covers; both null for the whole order. */
  scope_product_id: number | null;
  scope_category_id: number | null;
}

/** A coupon that may be applied, with the discount it gives. */
interface CouponGrant {
  ok: true;
  couponId: number;
  code: string;
  discountMxnCents: number;
  clippedToFloor: boolean;
  /** The discount of each line judged, in their order; they add up to the discount (T2.4). */
  lineDiscountsMxnCents: number[];
}

/** The judgment of a coupon: granted, or the first refusal. */
type CouponJudgment =
  | CouponGrant
  | {
      ok: false;
      refusal: CouponRefusal;
      /** FC 113 T1.3: present when nothing in the cart is covered by the coupon. */
      scopeMismatch?: true;
    };

/** A line that can be bought, as the judgment reads it: what it is and what it adds up to. */
export interface CouponLine {
  productId: number;
  /** Its main discipline. */
  categoryId: number;
  /** Whether it also belongs to the discipline the coupon covers (FC 114 T2.3). */
  linkedToScope?: boolean;
  totalMxnCents: number;
}

/**
 * Whether a coupon covers a line (FC 113): its product, any of its disciplines (FC 114 T2.3), or
 * the whole order.
 */
function covers(row: CouponRow, line: CouponLine): boolean {
  if (row.scope_product_id !== null) {
    return line.productId === Number(row.scope_product_id);
  }
  return (
    row.scope_category_id === null ||
    line.categoryId === Number(row.scope_category_id) ||
    line.linkedToScope === true
  );
}

/** The total of some lines, in cents. */
const totalOf = (lines: readonly CouponLine[]) =>
  lines.reduce((sum, line) => sum + line.totalMxnCents, 0);

/**
 * Judges a coupon against the lines it would discount (pure). In order: E it exists; A it is
 * active; W now is inside its window; then T1.3 of FC 113 over what the coupon covers, with the
 * limits of use judged between the minimum and the floor, as they always were (T0.1):
 *
 * - G it covers the whole order or something in the cart; M what it covers reaches its minimum.
 * - The global limit has room, and the buyer's limit too (skipped while the buyer is not known
 *   yet, as in the cart).
 * - C the discount, lowered so the whole order keeps the minimum charge of $10.00, is above zero.
 *
 * The discount is the percentage of what it covers (rounded to the cent) or the fixed amount,
 * never above what it covers nor above the coupon's ceiling, then clipped to the floor.
 *
 * @param row - The coupon read, or undefined when the code does not exist.
 * @param lines - The purchasable lines at their effective price.
 * @param customerUses - Uses of the buyer not released yet, or null when unknown.
 * @returns The grant with the discount of each line, or the first refusal.
 */
export function judgeCoupon(
  row: CouponRow | undefined,
  lines: readonly CouponLine[],
  customerUses: number | null
): CouponJudgment {
  if (row === undefined) return { ok: false, refusal: 'COUPON_NOT_FOUND' };
  if (Number(row.is_active) !== 1) {
    return { ok: false, refusal: 'COUPON_INACTIVE' };
  }
  if (Number(row.in_window) !== 1) {
    return { ok: false, refusal: 'COUPON_EXPIRED_OR_NOT_STARTED' };
  }
  const covered = lines.filter((line) => covers(row, line));
  const eligible = totalOf(covered);
  const ceiling = ceilingOf(row, eligible);
  const discount = Math.min(
    ceiling,
    Math.max(0, totalOf(lines) - MIN_CHARGE_MXN_CENTS)
  );
  const wholeOrder =
    row.scope_product_id === null && row.scope_category_id === null;
  const { effect, scopeMismatch } = decideScopedCouponAmount(
    wholeOrder || eligible > 0,
    eligible >= Number(row.min_subtotal_mxn_cents),
    discount > 0
  );
  if (effect === 'COUPON_MIN_SUBTOTAL_NOT_MET') {
    return {
      ok: false,
      refusal: effect,
      ...(scopeMismatch && { scopeMismatch }),
    };
  }
  const spent = spentLimit(row, customerUses);
  if (spent !== null) return { ok: false, refusal: spent };
  if (effect === 'COUPON_MIN_CHARGE_REJECT') {
    return { ok: false, refusal: effect };
  }
  return {
    ok: true,
    couponId: Number(row.id),
    code: row.code,
    discountMxnCents: discount,
    clippedToFloor: discount < ceiling,
    lineDiscountsMxnCents: allocateLineDiscounts(
      lines.map((line) => ({
        totalMxnCents: line.totalMxnCents,
        eligible: covers(row, line),
      })),
      discount
    ),
  };
}

/** The discount of a coupon over what it covers, before the floor of the order. */
function ceilingOf(row: CouponRow, eligible: number): number {
  const raw =
    row.discount_type === 'PERCENT'
      ? Math.round((eligible * Number(row.discount_value)) / 100)
      : Number(row.discount_value);
  return Math.min(
    raw,
    eligible,
    row.max_discount_mxn_cents === null
      ? raw
      : Number(row.max_discount_mxn_cents)
  );
}

/** The limit of use a coupon has spent, the global one first; null while both have room. */
function spentLimit(
  row: CouponRow,
  customerUses: number | null
): CouponRefusal | null {
  if (row.max_uses !== null && Number(row.used_count) >= Number(row.max_uses)) {
    return 'COUPON_USAGE_LIMIT_REACHED';
  }
  if (
    customerUses !== null &&
    row.max_uses_per_customer !== null &&
    customerUses >= Number(row.max_uses_per_customer)
  ) {
    return 'COUPON_CUSTOMER_LIMIT_REACHED';
  }
  return null;
}

/**
 * Reads a coupon by its normalized code, with whether now is inside its window.
 *
 * @param db - Database port.
 * @param code - The normalized code.
 * @returns The coupon, or undefined.
 */
export async function readCoupon(
  db: Pick<Db, 'query'>,
  code: string
): Promise<CouponRow | undefined> {
  const [row] = await db.query<CouponRow>(
    'SELECT id, code, discount_type, discount_value, min_subtotal_mxn_cents, max_discount_mxn_cents, max_uses, max_uses_per_customer, used_count, is_active, (starts_at <= UTC_TIMESTAMP() AND ends_at > UTC_TIMESTAMP()) AS in_window, scope_product_id, scope_category_id FROM coupons WHERE code = ?',
    [code]
  );
  return row;
}

/**
 * Which of some products are linked to the discipline a coupon covers (FC 114 T2.3). With the main
 * discipline of each line this is `category_id = scope OR EXISTS (product_categories)`; only a
 * coupon by discipline reads anything.
 *
 * @param db - Database port, or the checkout's transaction once it has locked the products.
 * @param row - The coupon, or undefined when the code does not exist.
 * @param productIds - The products of the cart.
 * @returns The ids of the linked ones.
 */
export async function linkedToScope(
  db: Pick<Db, 'query'>,
  row: CouponRow | undefined,
  productIds: readonly number[]
): Promise<ReadonlySet<number>> {
  const scope = row?.scope_category_id ?? null;
  if (scope === null || productIds.length === 0) return new Set();
  const links = await db.query<{ product_id: number }>(
    'SELECT product_id FROM product_categories WHERE category_id = ? AND product_id IN (?)',
    [scope, productIds]
  );
  return new Set(links.map((link) => Number(link.product_id)));
}

/**
 * Locks a coupon for a checkout (T2.3), after the checkout has locked its products, and counts
 * the uses of this buyer that are not released.
 *
 * @param tx - The checkout's transaction.
 * @param code - The normalized code.
 * @param emailHmacHex - The buyer's e-mail HMAC, hex.
 * @returns The locked coupon and the buyer's uses, or undefined when the code does not exist.
 */
export async function lockCoupon(
  tx: TxQuery,
  code: string,
  emailHmacHex: string
): Promise<{ row: CouponRow; customerUses: number } | undefined> {
  const [row] = await tx.query<CouponRow>(
    'SELECT id, code, discount_type, discount_value, min_subtotal_mxn_cents, max_discount_mxn_cents, max_uses, max_uses_per_customer, used_count, is_active, (starts_at <= UTC_TIMESTAMP() AND ends_at > UTC_TIMESTAMP()) AS in_window, scope_product_id, scope_category_id FROM coupons WHERE code = ? FOR UPDATE',
    [code]
  );
  if (row === undefined) return undefined;
  const [uses] = await tx.query<{ n: number | string }>(
    "SELECT COUNT(*) AS n FROM coupon_redemptions WHERE coupon_id = ? AND customer_email_hmac = ? AND status IN ('RESERVED', 'COMMITTED')",
    [row.id, emailHmacHex]
  );
  return { row, customerUses: Number(uses.n) };
}

/**
 * Reserves one use of a coupon for an order (T2.3): the count grows and the use is RESERVED, in
 * the checkout's transaction, which already holds the coupon's lock.
 *
 * @param tx - The checkout's transaction.
 * @param use - The coupon, the order, the buyer's e-mail HMAC (hex) and the discount.
 */
export async function reserveCoupon(
  tx: TxQuery,
  use: {
    couponId: number;
    orderId: number;
    emailHmacHex: string;
    discountMxnCents: number;
  }
): Promise<void> {
  await tx.query(
    'UPDATE coupons SET used_count = used_count + 1 WHERE id = ?',
    [use.couponId]
  );
  await tx.query(
    "INSERT INTO coupon_redemptions (coupon_id, order_id, customer_email_hmac, discount_mxn_cents, status) VALUES (?, ?, ?, ?, 'RESERVED')",
    [use.couponId, use.orderId, use.emailHmacHex, use.discountMxnCents]
  );
}

/**
 * Gives back the uses of orders that will never be paid (T2.3): expired, cancelled or purged
 * from the sandbox. Each coupon's count drops by its released uses, then the uses become
 * RELEASED, in the caller's transaction. An order without a coupon changes nothing.
 *
 * @param tx - The caller's transaction.
 * @param orderIds - The orders that leave.
 */
export async function releaseCoupons(
  tx: TxQuery,
  orderIds: readonly number[]
): Promise<void> {
  await tx.query(
    "UPDATE coupons c JOIN (SELECT coupon_id, COUNT(*) AS n FROM coupon_redemptions WHERE order_id IN (?) AND status = 'RESERVED' GROUP BY coupon_id) r ON r.coupon_id = c.id SET c.used_count = c.used_count - r.n",
    [orderIds]
  );
  await tx.query(
    "UPDATE coupon_redemptions SET status = 'RELEASED' WHERE order_id IN (?) AND status = 'RESERVED'",
    [orderIds]
  );
}

/**
 * Confirms the use of a coupon once its order is paid (T2.3): RESERVED becomes COMMITTED.
 *
 * @param tx - The payment's transaction.
 * @param orderId - The paid order.
 */
export async function commitCoupon(
  tx: TxQuery,
  orderId: number
): Promise<void> {
  await tx.query(
    "UPDATE coupon_redemptions SET status = 'COMMITTED' WHERE order_id = ? AND status = 'RESERVED'",
    [orderId]
  );
}

/** What became of the coupon of a late payment that an operator approved (FC 086 T2.2). */
interface Recommitted {
  /** The order had a coupon, and its use is COMMITTED now. */
  couponRecommitted: boolean;
  /** The coupon's count grew back: only for a use that had been released, and only with room. */
  couponCountIncremented: boolean;
}

/**
 * Spends for good the coupon of an order paid late and approved by an operator (FC 086 T2.2).
 * The order expired or was cancelled, so its use was released and the count went down. The use
 * becomes COMMITTED anyway, since what was charged is charged; the count grows back only while
 * the coupon has room (`ck_coupons_used`), and otherwise the overrun is left for the audit entry.
 * The coupon is locked after the order and its products, as every other path does.
 *
 * @param tx - The approval's transaction, which holds the order and its products.
 * @param orderId - The approved order.
 * @returns Whether there was a coupon and whether its count grew.
 */
export async function recommitCoupon(
  tx: TxQuery,
  orderId: number
): Promise<Recommitted> {
  const [use] = await tx.query<{
    id: number;
    coupon_id: number;
    status: string;
  }>(
    'SELECT id, coupon_id, status FROM coupon_redemptions WHERE order_id = ? FOR UPDATE',
    [orderId]
  );
  if (use === undefined) {
    return { couponRecommitted: false, couponCountIncremented: false };
  }
  const [coupon] = await tx.query<{
    max_uses: number | null;
    used_count: number;
  }>('SELECT max_uses, used_count FROM coupons WHERE id = ? FOR UPDATE', [
    use.coupon_id,
  ]);
  const room =
    coupon.max_uses === null ||
    Number(coupon.used_count) < Number(coupon.max_uses);
  const counted = use.status === 'RELEASED' && room;
  if (counted) {
    await tx.query(
      'UPDATE coupons SET used_count = used_count + 1 WHERE id = ?',
      [use.coupon_id]
    );
  }
  await tx.query(
    "UPDATE coupon_redemptions SET status = 'COMMITTED' WHERE id = ?",
    [use.id]
  );
  return { couponRecommitted: true, couponCountIncremented: counted };
}

/** Who writes, for the row and its audit entry. */
interface Actor {
  userId: string;
  ip: string | null;
}

/** Why a write of the console changed nothing. */
export type PricingRefusal =
  | 'PRODUCT_NOT_FOUND'
  | 'PROMOTION_NOT_FOUND'
  | 'COUPON_NOT_FOUND'
  | 'INVALID_WINDOW'
  | 'PROMO_PRICE_NOT_LOWER'
  | 'PROMO_OVERLAP_REJECT'
  | 'COUPON_CODE_EXISTS'
  | 'COUPON_SCOPE_CONFLICT'
  | 'COUPON_SCOPE_TARGET_INVALID'
  | 'PRICING_VALIDATION_ERROR';

/** An offer as it is stored. */
interface PromotionRow {
  id: number;
  product_id: number;
  sku: string;
  name_es: string;
  name_en: string;
  price_mxn_cents: number;
  promo_price_mxn_cents: number;
  starts_at: Date;
  ends_at: Date;
  is_active: number;
  created_at: Date;
}

const iso = (value: Date) => new Date(value).toISOString();

function promotionOf(row: PromotionRow): Promotion {
  return {
    id: Number(row.id),
    productId: Number(row.product_id),
    sku: row.sku,
    nameEs: row.name_es,
    nameEn: row.name_en,
    regularPriceMxnCents: Number(row.price_mxn_cents),
    promoPriceMxnCents: Number(row.promo_price_mxn_cents),
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    isActive: Number(row.is_active) === 1,
    createdAt: iso(row.created_at),
  };
}

/** The language of a search. */
type SearchLang = 'es-MX' | 'en';

/**
 * One page of offers, newest first (T2.5: by cursor, no OFFSET). `q` finds the SKU, either name
 * and the state the card shows («Activa», «Retirada») (FC 105 F2).
 *
 * @param db - Database port.
 * @param query - Product, only the active ones, the search, page size and where the previous page
 *   ended.
 * @returns The page.
 */
export async function listPromotions(
  db: Db,
  query: {
    productId?: number;
    activeOnly: boolean;
    q?: string;
    lang?: SearchLang;
    limit: number;
    cursor: { t: string; i: number } | null;
  }
) {
  const found = labelledSearchOf(
    query.q,
    query.lang,
    (words) => words.account.pricing.states.promotion
  );
  const like = found?.pattern ?? null;
  const productId = query.productId ?? null;
  const at = query.cursor === null ? null : new Date(query.cursor.t);
  const id = query.cursor?.i ?? null;
  const rows = await db.query<PromotionRow>(
    String.raw`SELECT pp.id, pp.product_id, p.sku, p.name_es, p.name_en, p.price_mxn_cents, pp.promo_price_mxn_cents, pp.starts_at, pp.ends_at, pp.is_active, pp.created_at FROM product_promotions pp JOIN products p ON p.id = pp.product_id WHERE (? IS NULL OR pp.product_id = ?) AND (? = 0 OR pp.is_active = 1) AND (? IS NULL OR p.sku LIKE ? ESCAPE '\\' OR p.name_es LIKE ? ESCAPE '\\' OR p.name_en LIKE ? ESCAPE '\\' OR CAST(pp.is_active AS CHAR) IN (?)) AND (? IS NULL OR pp.created_at < ? OR (pp.created_at = ? AND pp.id < ?)) ORDER BY pp.created_at DESC, pp.id DESC LIMIT ?`,
    [
      productId,
      productId,
      query.activeOnly ? 1 : 0,
      like,
      like,
      like,
      like,
      found?.codes ?? [''],
      at,
      at,
      at,
      id,
      query.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, query.limit, (row) => ({
    t: iso(row.created_at),
    i: Number(row.id),
  }));
  return { items: page.map(promotionOf), ...rest };
}

/** The offer's terms once a change is merged, judged by T1.1 W → L → O. */
async function judgePromotion(
  tx: TxQuery,
  terms: {
    productId: number;
    price: number;
    startsAt: Date;
    endsAt: Date;
    regular: number;
    exceptId: number;
  }
): Promise<PricingRefusal | null> {
  if (terms.endsAt.getTime() <= terms.startsAt.getTime()) {
    return 'INVALID_WINDOW';
  }
  if (terms.price >= terms.regular) return 'PROMO_PRICE_NOT_LOWER';
  const overlap = await tx.query<{ id: number }>(
    'SELECT id FROM product_promotions WHERE product_id = ? AND is_active = 1 AND id <> ? AND starts_at < ? AND ends_at > ? FOR UPDATE',
    [terms.productId, terms.exceptId, terms.endsAt, terms.startsAt]
  );
  return overlap.length > 0 ? 'PROMO_OVERLAP_REJECT' : null;
}

/** Locks a product and reads its regular price (T1.1 P); undefined when it does not exist. */
async function lockProduct(
  tx: TxQuery,
  productId: number
): Promise<number | undefined> {
  const [product] = await tx.query<{ price_mxn_cents: number }>(
    'SELECT price_mxn_cents FROM products WHERE id = ? FOR UPDATE',
    [productId]
  );
  return product === undefined ? undefined : Number(product.price_mxn_cents);
}

/** Reads one offer with its product, for the answer of a write. */
async function readPromotion(tx: TxQuery, id: number): Promise<Promotion> {
  const [row] = await tx.query<PromotionRow>(
    'SELECT pp.id, pp.product_id, p.sku, p.name_es, p.name_en, p.price_mxn_cents, pp.promo_price_mxn_cents, pp.starts_at, pp.ends_at, pp.is_active, pp.created_at FROM product_promotions pp JOIN products p ON p.id = pp.product_id WHERE pp.id = ?',
    [id]
  );
  return promotionOf(row);
}

/**
 * Creates an offer (T1.1 in order P → W → L → O), audited. The product is locked first, so two
 * offers of the same product are judged one after the other and never overlap.
 *
 * @param tx - The write's transaction.
 * @param body - The validated offer.
 * @param actor - Who writes.
 * @returns The offer, or the first refusal.
 */
export async function createPromotion(
  tx: TxQuery,
  body: PromotionCreate,
  actor: Actor
): Promise<Promotion | PricingRefusal> {
  const regular = await lockProduct(tx, body.productId);
  if (regular === undefined) return 'PRODUCT_NOT_FOUND';
  const startsAt = new Date(body.startsAt);
  const endsAt = new Date(body.endsAt);
  const refusal = await judgePromotion(tx, {
    productId: body.productId,
    price: body.promoPriceMxnCents,
    startsAt,
    endsAt,
    regular,
    exceptId: 0,
  });
  if (refusal !== null) return refusal;
  const inserted = await tx.query(
    'INSERT INTO product_promotions (product_id, promo_price_mxn_cents, starts_at, ends_at, created_by) VALUES (?, ?, ?, ?, ?)',
    [body.productId, body.promoPriceMxnCents, startsAt, endsAt, actor.userId]
  );
  const id = (inserted as unknown as { insertId: number }).insertId;
  const promotion = await readPromotion(tx, id);
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'PROMOTION_COMMITTED',
    entityType: 'pricing',
    entityId: `promotion:${id}`,
    before: null,
    after: termsOfPromotion(promotion),
    ip: actor.ip,
  });
  return promotion;
}

/** What the audit keeps of an offer: its terms, never who bought. */
function termsOfPromotion(promotion: Promotion) {
  return {
    productId: promotion.productId,
    promoPriceMxnCents: promotion.promoPriceMxnCents,
    startsAt: promotion.startsAt,
    endsAt: promotion.endsAt,
    isActive: promotion.isActive,
  };
}

/**
 * Changes an offer: its price, its window or whether it is active, audited. An offer that stays
 * or becomes active is judged again by T1.1 W → L → O against the others of its product;
 * retiring one is always allowed.
 *
 * @param tx - The write's transaction.
 * @param id - The offer.
 * @param patch - The validated change.
 * @param actor - Who writes.
 * @returns The offer, or the first refusal.
 */
export async function patchPromotion(
  tx: TxQuery,
  id: number,
  patch: PromotionPatch,
  actor: Actor
): Promise<Promotion | PricingRefusal> {
  const [owner] = await tx.query<{ product_id: number }>(
    'SELECT product_id FROM product_promotions WHERE id = ?',
    [id]
  );
  if (owner === undefined) return 'PROMOTION_NOT_FOUND';
  const regular = (await lockProduct(tx, Number(owner.product_id))) as number;
  const before = await readPromotion(tx, id);
  const merged = {
    price: patch.promoPriceMxnCents ?? before.promoPriceMxnCents,
    startsAt: new Date(patch.startsAt ?? before.startsAt),
    endsAt: new Date(patch.endsAt ?? before.endsAt),
    isActive: patch.isActive ?? before.isActive,
  };
  const refusal = merged.isActive
    ? await judgePromotion(tx, {
        productId: before.productId,
        price: merged.price,
        startsAt: merged.startsAt,
        endsAt: merged.endsAt,
        regular,
        exceptId: id,
      })
    : null;
  if (refusal !== null) return refusal;
  if (merged.endsAt.getTime() <= merged.startsAt.getTime()) {
    return 'INVALID_WINDOW';
  }
  await tx.query(
    'UPDATE product_promotions SET promo_price_mxn_cents = ?, starts_at = ?, ends_at = ?, is_active = ? WHERE id = ?',
    [merged.price, merged.startsAt, merged.endsAt, merged.isActive ? 1 : 0, id]
  );
  const after = await readPromotion(tx, id);
  await recordAudit(tx, {
    userId: actor.userId,
    action: merged.isActive ? 'PROMOTION_COMMITTED' : 'PROMOTION_RETIRED',
    entityType: 'pricing',
    entityId: `promotion:${id}`,
    before: termsOfPromotion(before),
    after: termsOfPromotion(after),
    ip: actor.ip,
  });
  return after;
}

/** A coupon as it is stored. */
interface StoredCoupon {
  id: number;
  code: string;
  discount_type: DiscountType;
  discount_value: number;
  min_subtotal_mxn_cents: number;
  max_discount_mxn_cents: number | null;
  max_uses: number | null;
  max_uses_per_customer: number | null;
  used_count: number;
  starts_at: Date;
  ends_at: Date;
  is_active: number;
  created_at: Date;
  scope_product_id: number | null;
  scope_product_sku: string | null;
  scope_discipline: string | null;
}

const orNull = (value: number | null) =>
  value === null ? null : Number(value);

function couponOf(row: StoredCoupon): Coupon {
  return {
    id: Number(row.id),
    code: row.code,
    discountType: row.discount_type,
    discountValue: Number(row.discount_value),
    minSubtotalMxnCents: Number(row.min_subtotal_mxn_cents),
    maxDiscountMxnCents: orNull(row.max_discount_mxn_cents),
    maxUses: orNull(row.max_uses),
    maxUsesPerCustomer: orNull(row.max_uses_per_customer),
    usedCount: Number(row.used_count),
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    isActive: Number(row.is_active) === 1,
    createdAt: iso(row.created_at),
    scopeProductId: orNull(row.scope_product_id),
    scopeProductSku: row.scope_product_sku,
    scopeDiscipline: row.scope_discipline,
  };
}

/**
 * One page of coupons, newest first (T2.5: by cursor, no OFFSET). `q` finds the code, the type of
 * discount and the state the card shows («Porcentaje», «Programado») (FC 105 F2): the same four
 * states of T1.2 (FC 113 T2.3), so «activo» never brings a coupon that has not started.
 *
 * @param db - Database port.
 * @param query - Only the active ones, the search, page size and where the previous page ended.
 * @returns The page.
 */
export async function listCoupons(
  db: Db,
  query: {
    activeOnly: boolean;
    q?: string;
    lang?: SearchLang;
    limit: number;
    cursor: { t: string; i: number } | null;
  }
) {
  const types = labelledSearchOf(query.q, query.lang, (words) => ({
    PERCENT: words.account.pricing.typePercent,
    FIXED_MXN: words.account.pricing.typeFixed,
  }));
  const states = labelledSearchOf(
    query.q,
    query.lang,
    (words) => words.account.pricing.states.coupon
  );
  const like = types?.pattern ?? null;
  const at = query.cursor === null ? null : new Date(query.cursor.t);
  const id = query.cursor?.i ?? null;
  const rows = await db.query<StoredCoupon>(
    String.raw`SELECT id, code, discount_type, discount_value, min_subtotal_mxn_cents, max_discount_mxn_cents, max_uses, max_uses_per_customer, used_count, starts_at, ends_at, is_active, created_at, scope_product_id, (SELECT p.sku FROM products p WHERE p.id = coupons.scope_product_id) AS scope_product_sku, (SELECT c.slug FROM categories c WHERE c.id = coupons.scope_category_id) AS scope_discipline FROM coupons WHERE (? = 0 OR is_active = 1) AND (? IS NULL OR CONVERT(code USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '\\' OR discount_type IN (?) OR CASE WHEN is_active = 0 THEN 'COUPON_STATE_RETIRED' WHEN starts_at > UTC_TIMESTAMP() THEN 'COUPON_STATE_SCHEDULED' WHEN ends_at <= UTC_TIMESTAMP() THEN 'COUPON_STATE_EXPIRED' ELSE 'COUPON_STATE_ACTIVE' END IN (?)) AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT ?`,
    [
      query.activeOnly ? 1 : 0,
      like,
      like,
      types?.codes ?? [''],
      states?.codes ?? [''],
      at,
      at,
      at,
      id,
      query.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, query.limit, (row) => ({
    t: iso(row.created_at),
    i: Number(row.id),
  }));
  return { items: page.map(couponOf), ...rest };
}

/** Reads one coupon, optionally locked, for a write. */
async function readStoredCoupon(
  tx: TxQuery,
  id: number
): Promise<Coupon | undefined> {
  const [row] = await tx.query<StoredCoupon>(
    'SELECT id, code, discount_type, discount_value, min_subtotal_mxn_cents, max_discount_mxn_cents, max_uses, max_uses_per_customer, used_count, starts_at, ends_at, is_active, created_at, scope_product_id, (SELECT p.sku FROM products p WHERE p.id = coupons.scope_product_id) AS scope_product_sku, (SELECT c.slug FROM categories c WHERE c.id = coupons.scope_category_id) AS scope_discipline FROM coupons WHERE id = ? FOR UPDATE',
    [id]
  );
  return row === undefined ? undefined : couponOf(row);
}

/** What the audit keeps of a coupon: its terms and how often it was used. */
function termsOfCoupon(coupon: Coupon) {
  return {
    code: coupon.code,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    minSubtotalMxnCents: coupon.minSubtotalMxnCents,
    maxDiscountMxnCents: coupon.maxDiscountMxnCents,
    maxUses: coupon.maxUses,
    maxUsesPerCustomer: coupon.maxUsesPerCustomer,
    usedCount: coupon.usedCount,
    startsAt: coupon.startsAt,
    endsAt: coupon.endsAt,
    isActive: coupon.isActive,
    scopeProductId: coupon.scopeProductId,
    scopeProductSku: coupon.scopeProductSku,
    scopeDiscipline: coupon.scopeDiscipline,
  };
}

/** What a coupon covers, as a write names it. */
type CouponScope = Pick<Coupon, 'scopeProductId' | 'scopeDiscipline'>;

/**
 * Whether a product may be the scope of a coupon, locking it. The product is locked before any
 * coupon, in the order the checkout uses (T2.3): its foreign key would lock it after the coupon,
 * and two writes could wait for each other.
 */
async function productActive(tx: TxQuery, id: number): Promise<boolean> {
  const [product] = await tx.query<{ is_active: number }>(
    'SELECT is_active FROM products WHERE id = ? FOR UPDATE',
    [id]
  );
  return Number(product?.is_active) === 1;
}

/** Whether a discipline may be the scope of a coupon. */
async function disciplineActive(tx: TxQuery, slug: string): Promise<boolean> {
  const [category] = await tx.query<{ is_active: number }>(
    'SELECT is_active FROM categories WHERE slug = ?',
    [slug]
  );
  return Number(category?.is_active) === 1;
}

/** T1.1 of FC 113 over a scope; null when it is accepted. */
async function refusedScope(
  scope: CouponScope,
  productIsActive: boolean,
  tx: TxQuery
): Promise<'COUPON_SCOPE_CONFLICT' | 'COUPON_SCOPE_TARGET_INVALID' | null> {
  const verdict = validateCouponScope(
    scope.scopeProductId === null || scope.scopeDiscipline === null,
    (scope.scopeProductId === null || productIsActive) &&
      (scope.scopeDiscipline === null ||
        (await disciplineActive(tx, scope.scopeDiscipline)))
  );
  return verdict === 'COUPON_SCOPE_ACCEPTED' ? null : verdict;
}

/**
 * Creates a coupon, audited. Its code is already normalized; a code that exists is refused, and
 * so is a scope that names two things or something that is not active (FC 113 T1.1).
 *
 * @param tx - The write's transaction.
 * @param body - The validated coupon.
 * @param actor - Who writes.
 * @returns The coupon, or the first refusal.
 */
export async function createCoupon(
  tx: TxQuery,
  body: CouponCreate,
  actor: Actor
): Promise<Coupon | PricingRefusal> {
  const startsAt = new Date(body.startsAt);
  const endsAt = new Date(body.endsAt);
  if (endsAt.getTime() <= startsAt.getTime()) return 'INVALID_WINDOW';
  const scope: CouponScope = {
    scopeProductId: body.scopeProductId ?? null,
    scopeDiscipline: body.scopeDiscipline ?? null,
  };
  const refused = await refusedScope(
    scope,
    scope.scopeProductId !== null &&
      (await productActive(tx, scope.scopeProductId)),
    tx
  );
  if (refused !== null) return refused;
  const [taken] = await tx.query<{ id: number }>(
    'SELECT id FROM coupons WHERE code = ? FOR UPDATE',
    [body.code]
  );
  if (taken !== undefined) return 'COUPON_CODE_EXISTS';
  const inserted = await tx.query(
    'INSERT INTO coupons (code, discount_type, discount_value, min_subtotal_mxn_cents, max_discount_mxn_cents, max_uses, max_uses_per_customer, starts_at, ends_at, created_by, scope_product_id, scope_category_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT c.id FROM categories c WHERE c.slug = ?))',
    [
      body.code,
      body.discountType,
      body.discountValue,
      body.minSubtotalMxnCents,
      body.maxDiscountMxnCents,
      body.maxUses,
      body.maxUsesPerCustomer,
      startsAt,
      endsAt,
      actor.userId,
      scope.scopeProductId,
      scope.scopeDiscipline,
    ]
  );
  const id = (inserted as unknown as { insertId: number }).insertId;
  const coupon = (await readStoredCoupon(tx, id)) as Coupon;
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'COUPON_CREATED',
    entityType: 'pricing',
    entityId: `coupon:${id}`,
    before: null,
    after: termsOfCoupon(coupon),
    ip: actor.ip,
  });
  return coupon;
}

/**
 * Changes a coupon, audited: every term but its code. The result must still fit the rules the
 * database keeps (the value for its type, a window that ends after it starts, a limit not below
 * the uses already made), so a bad change is refused before it is written.
 *
 * T1.1 of FC 113 is judged only when the scope changes (T2.1): a coupon whose product or
 * discipline was retired can still be retired, or have its dates changed.
 *
 * @param tx - The write's transaction.
 * @param id - The coupon.
 * @param patch - The validated change.
 * @param actor - Who writes.
 * @returns The coupon, or the first refusal.
 */
export async function patchCoupon(
  tx: TxQuery,
  id: number,
  patch: CouponPatch,
  actor: Actor
): Promise<Coupon | PricingRefusal> {
  const productIsActive =
    typeof patch.scopeProductId === 'number' &&
    (await productActive(tx, patch.scopeProductId));
  const before = await readStoredCoupon(tx, id);
  if (before === undefined) return 'COUPON_NOT_FOUND';
  const merged = { ...before, ...patch };
  if (
    new Date(merged.endsAt).getTime() <= new Date(merged.startsAt).getTime()
  ) {
    return 'INVALID_WINDOW';
  }
  if (
    !discountFits(merged.discountType, merged.discountValue) ||
    (merged.maxUses !== null && merged.maxUses < before.usedCount)
  ) {
    return 'PRICING_VALIDATION_ERROR';
  }
  if (
    merged.scopeProductId !== before.scopeProductId ||
    merged.scopeDiscipline !== before.scopeDiscipline
  ) {
    const refused = await refusedScope(merged, productIsActive, tx);
    if (refused !== null) return refused;
  }
  await tx.query(
    'UPDATE coupons SET discount_type = ?, discount_value = ?, min_subtotal_mxn_cents = ?, max_discount_mxn_cents = ?, max_uses = ?, max_uses_per_customer = ?, starts_at = ?, ends_at = ?, is_active = ?, scope_product_id = ?, scope_category_id = (SELECT c.id FROM categories c WHERE c.slug = ?) WHERE id = ?',
    [
      merged.discountType,
      merged.discountValue,
      merged.minSubtotalMxnCents,
      merged.maxDiscountMxnCents,
      merged.maxUses,
      merged.maxUsesPerCustomer,
      new Date(merged.startsAt),
      new Date(merged.endsAt),
      merged.isActive ? 1 : 0,
      merged.scopeProductId,
      merged.scopeDiscipline,
      id,
    ]
  );
  const after = (await readStoredCoupon(tx, id)) as Coupon;
  await recordAudit(tx, {
    userId: actor.userId,
    action: after.isActive ? 'COUPON_UPDATED' : 'COUPON_RETIRED',
    entityType: 'pricing',
    entityId: `coupon:${id}`,
    before: termsOfCoupon(before),
    after: termsOfCoupon(after),
    ip: actor.ip,
  });
  return after;
}
