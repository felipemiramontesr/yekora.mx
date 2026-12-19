import { describe, expect, it } from 'vitest';
import {
  allocateLineDiscounts,
  couponCreateSchema,
  couponPatchSchema,
  couponWindowState,
  decideScopedCouponAmount,
  discountFits,
  normalizeCouponCode,
  promotionCreateSchema,
  promotionPatchSchema,
  validateCouponScope,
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

describe('the scope of a coupon in the contract (FC 113)', () => {
  it('takes a product, a discipline or none, when it is created and when it changes', () => {
    for (const scope of [
      {},
      { scopeProductId: 7 },
      { scopeProductId: null, scopeDiscipline: 'trail-running' },
    ]) {
      expect(
        couponCreateSchema.safeParse({ ...COUPON, ...scope }).success
      ).toBe(true);
    }
    expect(couponPatchSchema.safeParse({ scopeProductId: null }).success).toBe(
      true
    );
  });

  it('refuses what cannot be an id or a slug', () => {
    for (const scope of [
      { scopeProductId: 0 },
      { scopeDiscipline: 'Trail Running' },
      { scopeDiscipline: 'a'.repeat(41) },
    ]) {
      expect(
        couponCreateSchema.safeParse({ ...COUPON, ...scope }).success
      ).toBe(false);
    }
  });
});

describe('T1.1 · CouponScopeValidGate(X, V), its 4 rows', () => {
  it.each([
    [true, true, 'COUPON_SCOPE_ACCEPTED'],
    [true, false, 'COUPON_SCOPE_TARGET_INVALID'],
    [false, true, 'COUPON_SCOPE_CONFLICT'],
    [false, false, 'COUPON_SCOPE_CONFLICT'],
  ] as const)('X %s, V %s: %s', (exclusive, active, verdict) => {
    expect(validateCouponScope(exclusive, active)).toBe(verdict);
  });
});

describe('T1.2 · CouponWindowStateGate(A, S, E), its 8 rows', () => {
  it.each([
    [true, true, true, 'COUPON_STATE_ACTIVE'],
    [true, true, false, 'COUPON_STATE_EXPIRED'],
    [true, false, true, 'COUPON_STATE_SCHEDULED'],
    [true, false, false, 'COUPON_STATE_SCHEDULED'],
    [false, true, true, 'COUPON_STATE_RETIRED'],
    [false, true, false, 'COUPON_STATE_RETIRED'],
    [false, false, true, 'COUPON_STATE_RETIRED'],
    [false, false, false, 'COUPON_STATE_RETIRED'],
  ] as const)('A %s, S %s, E %s: %s', (enabled, started, notEnded, state) => {
    expect(couponWindowState(enabled, started, notEnded)).toBe(state);
  });
});

describe('T1.3 · CouponEligibleAmountGate(G, M, C), its 8 rows', () => {
  it.each([
    [true, true, true, 'COUPON_DISCOUNT_APPLIED', false],
    [true, true, false, 'COUPON_MIN_CHARGE_REJECT', false],
    [true, false, true, 'COUPON_MIN_SUBTOTAL_NOT_MET', false],
    [true, false, false, 'COUPON_MIN_SUBTOTAL_NOT_MET', false],
    [false, true, true, 'COUPON_MIN_SUBTOTAL_NOT_MET', true],
    [false, true, false, 'COUPON_MIN_SUBTOTAL_NOT_MET', true],
    [false, false, true, 'COUPON_MIN_SUBTOTAL_NOT_MET', true],
    [false, false, false, 'COUPON_MIN_SUBTOTAL_NOT_MET', true],
  ] as const)(
    'G %s, M %s, C %s: %s (scopeMismatch %s)',
    (covers, minimumMet, discounts, effect, scopeMismatch) => {
      expect(decideScopedCouponAmount(covers, minimumMet, discounts)).toEqual({
        effect,
        scopeMismatch,
      });
    }
  );
});

describe('allocateLineDiscounts (T2.4)', () => {
  const line = (totalMxnCents: number, eligible = true) => ({
    totalMxnCents,
    eligible,
  });

  it('gives a line out of the scope nothing, and the covered ones their share', () => {
    expect(
      allocateLineDiscounts([line(100000), line(100000, false)], 20000)
    ).toEqual([20000, 0]);
    expect(allocateLineDiscounts([line(30000), line(10000)], 4000)).toEqual([
      3000, 1000,
    ]);
  });

  it('hands the cents left to the largest remainders, and on a tie to the first line', () => {
    expect(allocateLineDiscounts([line(10), line(10), line(10)], 2)).toEqual([
      1, 1, 0,
    ]);
    // 100 over 1 + 2: 33.3 and 66.6, so the cent left is of the second.
    expect(allocateLineDiscounts([line(100), line(200)], 100)).toEqual([
      33, 67,
    ]);
  });

  it('is all zeros without a discount, or with nothing covered', () => {
    expect(allocateLineDiscounts([line(100), line(200)], 0)).toEqual([0, 0]);
    expect(allocateLineDiscounts([line(100, false)], 50)).toEqual([0]);
    expect(allocateLineDiscounts([], 0)).toEqual([]);
  });

  it('always adds up to the discount, and never takes more than a line costs, at any size', () => {
    for (let seed = 1; seed <= 500; seed += 1) {
      const lines = [1, 2, 3, 4].map((n) =>
        line(1 + ((seed * 7919 * n * n) % 99_000_000_000), (seed + n) % 3 !== 0)
      );
      const base = lines.reduce(
        (sum, one) => sum + (one.eligible ? one.totalMxnCents : 0),
        0
      );
      const discount = Math.floor((base * (seed % 91)) / 100);
      const parts = allocateLineDiscounts(lines, discount);
      expect(parts.reduce((sum, part) => sum + part, 0)).toBe(discount);
      parts.forEach((part, index) => {
        expect(part).toBeLessThanOrEqual(
          lines[index].eligible ? lines[index].totalMxnCents : 0
        );
      });
    }
  });
});
