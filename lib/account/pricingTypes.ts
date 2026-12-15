/**
 * Pricing contract (FC 085, K-47 part B) shared by the API (`/v1/admin/pricing/*`), its client
 * and the console `{area}promociones/`: scheduled offers per product and discount coupons.
 *
 * Every amount is integer MXN cents with VAT included, as every price of the store. Every window
 * travels as ISO-8601 with an explicit zone (`Z` or `±HH:MM`) and is stored in UTC (T2.11): a
 * time without a zone is refused, because the server cannot know whose clock it was written on.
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
});

/** The coupon of a quote. */
export type AppliedCoupon = z.infer<typeof appliedCouponSchema>;
