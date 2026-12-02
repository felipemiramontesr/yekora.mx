import { describe, expect, it } from 'vitest';
import {
  couponCreateSchema,
  couponPatchSchema,
  discountFits,
  normalizeCouponCode,
  promotionCreateSchema,
  promotionPatchSchema,
} from './pricingTypes';

const COUPON = {
  code: ' bienvenida10 ',
  discountType: 'PERCENT',
  discountValue: 10,
  minSubtotalMxnCents: 0,
  maxDiscountMxnCents: null,
  maxUses: null,
  maxUsesPerCustomer: 1,
  startsAt: '2026-12-05T06:00:00Z',
  endsAt: '2026-12-31T06:00:00Z',
};

describe('the pricing contract (FC 085)', () => {
  it('normalizes a typed code: trimmed and in upper case', () => {
    expect(normalizeCouponCode('  verano_10-a ')).toBe('VERANO_10-A');
    expect(couponCreateSchema.parse(COUPON).code).toBe('BIENVENIDA10');
  });

  it('refuses a code that cannot exist once normalized', () => {
    for (const code of ['ab', 'a b', '-ABC', 'X'.repeat(33)]) {
      expect(couponCreateSchema.safeParse({ ...COUPON, code }).success).toBe(
        false
      );
    }
  });

  it('fits a value to its type, as the database does', () => {
    expect([0, 1, 90, 91].map((v) => discountFits('PERCENT', v))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(
      [99, 100, 10_000_000, 10_000_001].map((v) => discountFits('FIXED_MXN', v))
    ).toEqual([false, true, true, false]);
    expect(
      couponCreateSchema.safeParse({ ...COUPON, discountValue: 95 }).success
    ).toBe(false);
  });

  it('demands a zone on every window (T2.11): local time is never taken as UTC', () => {
    const offer = {
      productId: 7,
      promoPriceMxnCents: 149000,
      startsAt: '2026-12-05T00:00:00-06:00',
      endsAt: '2026-12-31T00:00:00Z',
    };
    expect(promotionCreateSchema.safeParse(offer).success).toBe(true);
    expect(
      promotionCreateSchema.safeParse({
        ...offer,
        startsAt: '2026-12-05T00:00:00',
      }).success
    ).toBe(false);
  });

  it('refuses an empty change, and a change of the code', () => {
    expect(promotionPatchSchema.safeParse({}).success).toBe(false);
    expect(couponPatchSchema.safeParse({}).success).toBe(false);
    expect(couponPatchSchema.safeParse({ code: 'OTRO' }).success).toBe(false);
    expect(couponPatchSchema.safeParse({ isActive: false }).success).toBe(true);
  });
});
