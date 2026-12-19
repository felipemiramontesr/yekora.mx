/**
 * Pricing client (FC 085): what `{area}promociones/` asks `/v1/admin/pricing/*`. Only a session
 * with `pricing:read` gets a list and only one with `pricing:write` creates or changes an offer or
 * a coupon; the API decides, this client only carries the request.
 *
 * Every request carries credentials (the session cookie) and every write an `Idempotency-Key`.
 * Answers are checked against the same schemas the API uses (lib/account/pricingTypes.ts). Like
 * the other clients it never throws: offline, a timeout, an answer outside the contract or a
 * refusal become a typed reason, the refusal by its machine code (the problem's `detail`).
 *
 * @module
 */
import {
  type CouponCreate,
  type CouponPatch,
  couponPageSchema,
  couponSchema,
  type PromotionCreate,
  type PromotionPatch,
  promotionPageSchema,
  promotionSchema,
} from '@/lib/account/pricingTypes';
import { consoleRequests, type TransportFailure } from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the console explains by name. */
const CODES = [
  'PRODUCT_NOT_FOUND',
  'PROMOTION_NOT_FOUND',
  'COUPON_NOT_FOUND',
  'INVALID_WINDOW',
  'PROMO_PRICE_NOT_LOWER',
  'PROMO_OVERLAP_REJECT',
  'COUPON_CODE_EXISTS',
  'COUPON_SCOPE_CONFLICT',
  'COUPON_SCOPE_TARGET_INVALID',
  'PRICING_VALIDATION_ERROR',
  'INVALID_CURSOR',
  'PERMISSION_DENIED',
] as const;

/** Why a request gave no usable answer. */
export type PricingFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** One list request with its filters, and one write (POST or PATCH) with its key. */
const { list, write } = consoleRequests(CODES, TIMEOUT_MS);

/**
 * The filters of a list of the console: only the active ones, what was searched (FC 105 F2; the
 * language goes only with words) and where the previous page ended.
 */
interface SearchedFilters {
  /** Only the active ones. */
  activeOnly?: boolean;
  /** What the person searched. */
  q?: string;
  /** The language of the screen, so a state is found as it reads. */
  lang?: string;
  /** Where the previous page ended. */
  cursor?: string;
}

/**
 * One page of offers, newest first.
 *
 * @param filters - See {@link SearchedFilters}.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listPromotions(
  filters: SearchedFilters,
  fetchImpl: typeof fetch = fetch
) {
  return list(
    '/v1/admin/pricing/promotions',
    {
      activeOnly: filters.activeOnly ? 'true' : undefined,
      q: filters.q,
      lang: filters.q ? filters.lang : undefined,
      cursor: filters.cursor,
    },
    promotionPageSchema,
    fetchImpl
  );
}

/**
 * One page of coupons, newest first.
 *
 * @param filters - See {@link SearchedFilters}.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listCoupons(
  filters: SearchedFilters,
  fetchImpl: typeof fetch = fetch
) {
  return list(
    '/v1/admin/pricing/coupons',
    {
      activeOnly: filters.activeOnly ? 'true' : undefined,
      q: filters.q,
      lang: filters.q ? filters.lang : undefined,
      cursor: filters.cursor,
    },
    couponPageSchema,
    fetchImpl
  );
}

/**
 * Creates an offer.
 *
 * @param offer - The product, the price and the window in UTC.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The offer, or why it was refused.
 */
export function createPromotion(
  offer: PromotionCreate,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    '/v1/admin/pricing/promotions',
    offer,
    idempotencyKey,
    promotionSchema,
    fetchImpl
  );
}

/**
 * Changes or retires an offer.
 *
 * @param id - The offer.
 * @param patch - What changes.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The offer, or why it was refused.
 */
export function patchPromotion(
  id: number,
  patch: PromotionPatch,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'PATCH',
    `/v1/admin/pricing/promotions/${id}`,
    patch,
    idempotencyKey,
    promotionSchema,
    fetchImpl
  );
}

/**
 * Creates a coupon.
 *
 * @param coupon - The code, the discount, its limits and its window in UTC.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The coupon, or why it was refused.
 */
export function createCoupon(
  coupon: CouponCreate,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    '/v1/admin/pricing/coupons',
    coupon,
    idempotencyKey,
    couponSchema,
    fetchImpl
  );
}

/**
 * Changes or retires a coupon; its code never changes.
 *
 * @param id - The coupon.
 * @param patch - What changes.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The coupon, or why it was refused.
 */
export function patchCoupon(
  id: number,
  patch: CouponPatch,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'PATCH',
    `/v1/admin/pricing/coupons/${id}`,
    patch,
    idempotencyKey,
    couponSchema,
    fetchImpl
  );
}
