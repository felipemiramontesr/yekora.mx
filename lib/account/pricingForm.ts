/**
 * What the console's forms take (FC 085): amounts typed in pesos, limits that may stay empty, and
 * the terms of a coupon once every one of them fits the rules the API and the database keep.
 *
 * @module
 */
import { discountFits, type DiscountType } from './pricingTypes';

/**
 * Cents of an amount typed in pesos (`1490`, `1490.50`), or null when it is not one.
 *
 * @param typed - The amount as typed.
 * @returns The cents, or null.
 */
export function pesosToCents(typed: string): number | null {
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(typed.trim())) return null;
  return Math.round(Number(typed.trim()) * 100);
}

/** A whole number typed in a field that may stay empty: null when empty, NaN when not a number. */
function optionalWhole(typed: string): number | null {
  if (typed.trim() === '') return null;
  return /^\d{1,9}$/.test(typed.trim()) ? Number(typed.trim()) : Number.NaN;
}

/** The terms of a coupon as the form holds them, typed. */
export interface CouponDraft {
  code: string;
  discountType: DiscountType;
  value: string;
  minSubtotal: string;
  maxDiscount: string;
  maxUses: string;
  maxUsesPerCustomer: string;
}

/**
 * The terms the API takes, or null while the draft is not complete: a value that fits its type, a
 * minimum in pesos, an optional cap in pesos and optional limits that are whole and above zero.
 *
 * @param draft - The terms as typed.
 * @returns The terms, or null.
 */
export function couponTermsOf(draft: CouponDraft) {
  const value =
    draft.discountType === 'PERCENT'
      ? optionalWhole(draft.value)
      : pesosToCents(draft.value);
  const minSubtotal = pesosToCents(draft.minSubtotal);
  const maxDiscount =
    draft.maxDiscount.trim() === '' ? null : pesosToCents(draft.maxDiscount);
  const maxUses = optionalWhole(draft.maxUses);
  const maxUsesPerCustomer = optionalWhole(draft.maxUsesPerCustomer);
  const valid =
    value !== null &&
    discountFits(draft.discountType, value) &&
    minSubtotal !== null &&
    (draft.maxDiscount.trim() === '' || maxDiscount !== null) &&
    ![maxUses, maxUsesPerCustomer].some(
      (limit) => Number.isNaN(limit) || limit === 0
    );
  if (!valid) return null;
  return {
    discountType: draft.discountType,
    discountValue: value,
    minSubtotalMxnCents: minSubtotal,
    maxDiscountMxnCents: maxDiscount,
    maxUses,
    maxUsesPerCustomer,
  };
}
