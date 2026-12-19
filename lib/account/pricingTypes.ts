/**
 * Pricing contract (FC 085, K-47 part B) shared by the API (`/v1/admin/pricing/*`), its client
 * and the console `{area}promociones/`: scheduled offers per product and discount coupons.
 *
 * Every amount is integer MXN cents with VAT included, as every price of the store. Every window
 * travels as ISO-8601 with an explicit zone (`Z` or `±HH:MM`) and is stored in UTC (T2.11): a
 * time without a zone is refused, because the server cannot know whose clock it was written on.
 *
 * FC 113: a coupon may cover one product or one discipline. The three gates that decide it live
 * here, pure, so the API and the console can never answer differently: {@link validateCouponScope}
 * (T1.1), {@link couponWindowState} (T1.2) and {@link decideScopedCouponAmount} (T1.3).
 *
 * @module
 */
import { z } from 'zod';
import { cursorFields, cursorPage, searchFields } from './cursorPage';

/** The smallest charge the processor takes, so a coupon never lowers the items below it. */
export const MIN_CHARGE_MXN_CENTS = 1000;

/** How a coupon discounts: a whole percentage or a fixed amount in cents. */
export const DISCOUNT_TYPES = ['PERCENT', 'FIXED_MXN'] as const;

/** One kind of discount. */
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

/** A coupon code once normalized: upper case, digits, dash or underscore, 3 to 32 characters. */
export const COUPON_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;

/** Why a coupon is not applied (T1.2, then T1.3), in the order it is judged. */
const COUPON_REFUSALS = [
  'COUPON_NOT_FOUND',
  'COUPON_INACTIVE',
  'COUPON_EXPIRED_OR_NOT_STARTED',
  'COUPON_MIN_SUBTOTAL_NOT_MET',
  'COUPON_USAGE_LIMIT_REACHED',
  'COUPON_CUSTOMER_LIMIT_REACHED',
  'COUPON_MIN_CHARGE_REJECT',
] as const;

/** One refusal of a coupon. */
export type CouponRefusal = (typeof COUPON_REFUSALS)[number];

/**
 * The code as the buyer typed it, normalized: trimmed and in upper case. What does not fit the
 * pattern after that cannot exist, so it reads as not found.
 *
 * @param typed - The code typed in the cart.
 * @returns The normalized code.
 */
export function normalizeCouponCode(typed: string): string {
  return typed.trim().toUpperCase();
}

/** An instant with its zone (T2.11): `2026-12-02T18:00:00.000Z` or `2026-12-02T12:00-06:00`. */
const zonedInstant = z.iso.datetime({ offset: true });

/** Cents of a price: a positive integer up to 100 million pesos. */
const priceCents = z.number().int().positive().max(1_000_000_000);

/** Body of `POST /v1/admin/pricing/promotions`. */
export const promotionCreateSchema = z.strictObject({
  productId: z.number().int().positive(),
  promoPriceMxnCents: priceCents,
  startsAt: zonedInstant,
  endsAt: zonedInstant,
});

/** A new offer as it is sent. */
export type PromotionCreate = z.infer<typeof promotionCreateSchema>;

/** Body of `PATCH /v1/admin/pricing/promotions/:id`: the price, the window or retiring it. */
export const promotionPatchSchema = z
  .strictObject({
    promoPriceMxnCents: priceCents.optional(),
    startsAt: zonedInstant.optional(),
    endsAt: zonedInstant.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0);

/** A change of an offer as it is sent. */
export type PromotionPatch = z.infer<typeof promotionPatchSchema>;

/** One offer as the console shows it. */
export const promotionSchema = z.object({
  id: z.number().int().positive(),
  productId: z.number().int().positive(),
  sku: z.string(),
  nameEs: z.string(),
  nameEn: z.string(),
  regularPriceMxnCents: z.number().int().nonnegative(),
  promoPriceMxnCents: z.number().int().positive(),
  startsAt: z.string(),
  endsAt: z.string(),
  isActive: z.boolean(),
  createdAt: z.string(),
});

/** One offer. */
export type Promotion = z.infer<typeof promotionSchema>;

/** One page of offers. */
export const promotionPageSchema = cursorPage(promotionSchema);

/** Query of `GET /v1/admin/pricing/promotions`. */
export const promotionQuerySchema = z.strictObject({
  ...cursorFields(100),
  ...searchFields,
  productId: z.coerce.number().int().positive().optional(),
  activeOnly: z.enum(['true', 'false']).optional(),
});

/**
 * What a coupon covers (FC 113 T1.1): one product, one discipline by its slug, or neither for the
 * whole order. Never both: the gate says so by name, so the schema lets both through to it.
 */
const couponScope = {
  scopeProductId: z.number().int().positive().nullable().optional(),
  scopeDiscipline: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(40)
    .nullable()
    .optional(),
};

/** The limits of a coupon that may be left empty: null means «no limit». */
const optionalLimit = z.number().int().positive().nullable();

/** Body of `POST /v1/admin/pricing/coupons`. The code is normalized before it is judged. */
export const couponCreateSchema = z
  .strictObject({
    code: z
      .string()
      .transform(normalizeCouponCode)
      .pipe(z.string().regex(COUPON_CODE_PATTERN)),
    discountType: z.enum(DISCOUNT_TYPES),
    discountValue: z.number().int().positive(),
    minSubtotalMxnCents: z.number().int().nonnegative().max(1_000_000_000),
    maxDiscountMxnCents: optionalLimit,
    maxUses: optionalLimit,
    maxUsesPerCustomer: optionalLimit,
    startsAt: zonedInstant,
    endsAt: zonedInstant,
    ...couponScope,
  })
  .refine((coupon) => discountFits(coupon.discountType, coupon.discountValue));

/** A new coupon as it is sent. */
export type CouponCreate = z.infer<typeof couponCreateSchema>;

/** Body of `PATCH /v1/admin/pricing/coupons/:id`: everything but the code, which never changes. */
export const couponPatchSchema = z
  .strictObject({
    discountType: z.enum(DISCOUNT_TYPES).optional(),
    discountValue: z.number().int().positive().optional(),
    minSubtotalMxnCents: z
      .number()
      .int()
      .nonnegative()
      .max(1_000_000_000)
      .optional(),
    maxDiscountMxnCents: optionalLimit.optional(),
    maxUses: optionalLimit.optional(),
    maxUsesPerCustomer: optionalLimit.optional(),
    startsAt: zonedInstant.optional(),
    endsAt: zonedInstant.optional(),
    isActive: z.boolean().optional(),
    ...couponScope,
  })
  .refine((patch) => Object.keys(patch).length > 0);

/** A change of a coupon as it is sent. */
export type CouponPatch = z.infer<typeof couponPatchSchema>;

/**
 * Whether a value fits its kind of discount (the same rule as `ck_coupons_value`): a percentage
 * from 1 to 90, or from $1.00 to $100,000.00 in cents.
 *
 * @param type - The kind of discount.
 * @param value - The percentage or the cents.
 * @returns True when the database would accept it.
 */
export function discountFits(type: DiscountType, value: number): boolean {
  return type === 'PERCENT'
    ? value >= 1 && value <= 90
    : value >= 100 && value <= 10_000_000;
}

/** One coupon as the console shows it. */
export const couponSchema = z.object({
  id: z.number().int().positive(),
  code: z.string(),
  discountType: z.enum(DISCOUNT_TYPES),
  discountValue: z.number().int().positive(),
  minSubtotalMxnCents: z.number().int().nonnegative(),
  maxDiscountMxnCents: z.number().int().positive().nullable(),
  maxUses: z.number().int().positive().nullable(),
  maxUsesPerCustomer: z.number().int().positive().nullable(),
  usedCount: z.number().int().nonnegative(),
  startsAt: z.string(),
  endsAt: z.string(),
  isActive: z.boolean(),
  createdAt: z.string(),
  /** FC 113: the only product it covers, with its SKU to show; null when it is not by product. */
  scopeProductId: z.number().int().positive().nullable(),
  scopeProductSku: z.string().nullable(),
  /** FC 113: the slug of the only discipline it covers; null when it is not by discipline. */
  scopeDiscipline: z.string().nullable(),
});

/** One coupon. */
export type Coupon = z.infer<typeof couponSchema>;

/** One page of coupons. */
export const couponPageSchema = cursorPage(couponSchema);

/** Query of `GET /v1/admin/pricing/coupons`. */
export const couponQuerySchema = z.strictObject({
  ...cursorFields(100),
  ...searchFields,
  activeOnly: z.enum(['true', 'false']).optional(),
});

/** What the cart and the checkout say about the coupon they were given. */
export const appliedCouponSchema = z.object({
  code: z.string(),
  /** Null when it was applied; otherwise why not. */
  refusal: z.enum(COUPON_REFUSALS).nullable(),
  discountMxnCents: z.number().int().nonnegative(),
  /** True when the discount was lowered so the items keep the minimum charge. */
  clippedToFloor: z.boolean(),
  /**
   * FC 113 T1.3: true when the refusal is because nothing in the cart is covered by the coupon.
   * It is a flag and not one more refusal, so a client of the closed list never breaks (T0.1).
   */
  scopeMismatch: z.boolean().optional(),
});

/** The coupon of a quote. */
export type AppliedCoupon = z.infer<typeof appliedCouponSchema>;

/** What T1.1 says of the scope of a coupon. */
type CouponScopeVerdict =
  | 'COUPON_SCOPE_ACCEPTED'
  | 'COUPON_SCOPE_CONFLICT'
  | 'COUPON_SCOPE_TARGET_INVALID';

/**
 * T1.1 · CouponScopeValidGate(X, V), in order.
 *
 * @param exclusive - X: it does not name a product and a discipline at once.
 * @param targetActive - V: what it names exists and is active, or it names nothing.
 * @returns Accepted only with X ∧ V; otherwise the first condition that fails.
 */
export function validateCouponScope(
  exclusive: boolean,
  targetActive: boolean
): CouponScopeVerdict {
  if (!exclusive) return 'COUPON_SCOPE_CONFLICT';
  return targetActive ? 'COUPON_SCOPE_ACCEPTED' : 'COUPON_SCOPE_TARGET_INVALID';
}

/** The state a coupon is shown in (T1.2). */
export type CouponState =
  | 'COUPON_STATE_ACTIVE'
  | 'COUPON_STATE_SCHEDULED'
  | 'COUPON_STATE_EXPIRED'
  | 'COUPON_STATE_RETIRED';

/**
 * T1.2 · CouponWindowStateGate(A, S, E), in order. A coupon that has not started is never shown
 * as active, which is what misled the store before (A2 of 1042_AN).
 *
 * @param enabled - A: nobody retired it.
 * @param started - S: its window has started.
 * @param notEnded - E: its window has not ended.
 * @returns Active only with A ∧ S ∧ E.
 */
export function couponWindowState(
  enabled: boolean,
  started: boolean,
  notEnded: boolean
): CouponState {
  if (!enabled) return 'COUPON_STATE_RETIRED';
  if (!started) return 'COUPON_STATE_SCHEDULED';
  return notEnded ? 'COUPON_STATE_ACTIVE' : 'COUPON_STATE_EXPIRED';
}

/** What T1.3 says of the amount of a coupon. */
interface CouponAmountVerdict {
  effect:
    | 'COUPON_DISCOUNT_APPLIED'
    | 'COUPON_MIN_SUBTOTAL_NOT_MET'
    | 'COUPON_MIN_CHARGE_REJECT';
  /** True only when nothing in the cart is covered by the coupon. */
  scopeMismatch: boolean;
}

/**
 * T1.3 · CouponEligibleAmountGate(G, M, C), in order.
 *
 * @param covers - G: the coupon covers the whole order, or something in the cart is covered.
 * @param minimumMet - M: what it covers reaches its minimum.
 * @param discounts - C: the discount is still above zero after its caps and the minimum charge.
 * @returns Applied only with G ∧ M ∧ C; otherwise the refusal, and whether it is for the scope.
 */
export function decideScopedCouponAmount(
  covers: boolean,
  minimumMet: boolean,
  discounts: boolean
): CouponAmountVerdict {
  if (!covers || !minimumMet) {
    return { effect: 'COUPON_MIN_SUBTOTAL_NOT_MET', scopeMismatch: !covers };
  }
  return {
    effect: discounts ? 'COUPON_DISCOUNT_APPLIED' : 'COUPON_MIN_CHARGE_REJECT',
    scopeMismatch: false,
  };
}

/**
 * Splits the discount of an order among the lines it covers (T2.4), in proportion to their totals.
 * The cents that do not divide go to the largest remainders, and on a tie to the first line, so
 * the parts always add up to the discount exactly. A line that is not covered takes 0.
 *
 * BigInt because a total times a discount may pass what a number holds exactly.
 *
 * @param lines - The lines of the order, each with its total and whether the coupon covers it.
 * @param discountMxnCents - The discount, never above what the covered lines add up to.
 * @returns The discount of each line, in the same order.
 */
export function allocateLineDiscounts(
  lines: readonly { totalMxnCents: number; eligible: boolean }[],
  discountMxnCents: number
): number[] {
  const weights = lines.map((line) => (line.eligible ? line.totalMxnCents : 0));
  const base = weights.reduce((sum, weight) => sum + weight, 0);
  if (base === 0 || discountMxnCents === 0) return lines.map(() => 0);
  const shares = weights.map((weight, index) => {
    const product = BigInt(weight) * BigInt(discountMxnCents);
    return {
      index,
      cents: Number(product / BigInt(base)),
      rest: Number(product % BigInt(base)),
    };
  });
  const left =
    discountMxnCents - shares.reduce((sum, share) => sum + share.cents, 0);
  const rounded = new Set(
    shares
      .toSorted((a, b) => b.rest - a.rest || a.index - b.index)
      .slice(0, left)
      .map((share) => share.index)
  );
  return shares.map(
    (share) => share.cents + (rounded.has(share.index) ? 1 : 0)
  );
}
