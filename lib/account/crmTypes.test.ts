import { describe, expect, it } from 'vitest';
import {
  CRM_RANGE_MAX_LTV_MXN_CENTS,
  CRM_RANGE_MAX_ORDERS,
  crmCustomerQuerySchema,
  crmNoteCreateSchema,
  crmTagCreateSchema,
  crmTagPatchSchema,
  judgeCrmRanges,
  segmentOf,
} from './crmTypes';

/** The cut of T0.1: $10,000.00 MXN or five paid orders. */
const VIP_LTV_MXN_CENTS = 1_000_000;
const VIP_ORDER_COUNT = 5;

describe('the CRM contract (FC 087)', () => {
  it('cuts the segments exactly as T0.1 says', () => {
    expect(segmentOf(VIP_LTV_MXN_CENTS, 1)).toBe('VIP');
    expect(segmentOf(0, VIP_ORDER_COUNT)).toBe('VIP');
    expect(segmentOf(VIP_LTV_MXN_CENTS - 1, VIP_ORDER_COUNT - 1)).toBe(
      'REPEAT'
    );
    expect(segmentOf(50_000, 2)).toBe('REPEAT');
    expect(segmentOf(50_000, 1)).toBe('NEW');
    expect(segmentOf(0, 0)).toBe('PROSPECT');
  });

  it('takes a tag with a slug of lower case, digits and dashes only', () => {
    expect(
      crmTagCreateSchema.parse({ slug: 'mayoreo-2026', name: '  Mayoreo ' })
        .name
    ).toBe('Mayoreo');
    for (const slug of ['A', 'con espacio', 'Mayúscula', 'x'.repeat(49)]) {
      expect(
        crmTagCreateSchema.safeParse({ slug, name: 'Mayoreo' }).success
      ).toBe(false);
    }
  });

  it('changes a tag only with something to change and never its slug', () => {
    expect(crmTagPatchSchema.safeParse({ isActive: false }).success).toBe(true);
    expect(crmTagPatchSchema.safeParse({}).success).toBe(false);
    expect(crmTagPatchSchema.safeParse({ slug: 'otra' }).success).toBe(false);
  });

  it('keeps a note between 3 and 1000 characters once trimmed', () => {
    expect(crmNoteCreateSchema.safeParse({ body: '  ok  ' }).success).toBe(
      false
    );
    expect(crmNoteCreateSchema.parse({ body: ' Llamó ' }).body).toBe('Llamó');
    expect(
      crmNoteCreateSchema.safeParse({ body: 'x'.repeat(1001) }).success
    ).toBe(false);
  });
});

describe('T1.5 · CrmMetricRangeGate(O, L) (FC 105 F3b)', () => {
  const badOrders = { minOrders: 5, maxOrders: 2 };
  const badLtv = { minLtvMxnCents: 900, maxLtvMxnCents: 100 };

  it.each([
    [false, false, 'REFUSE_INVALID_ORDER_RANGE'],
    [false, true, 'REFUSE_INVALID_ORDER_RANGE'],
    [true, false, 'REFUSE_INVALID_LTV_RANGE'],
    [true, true, 'APPLY_CRM_METRIC_RANGES'],
  ] as const)('O=%s · L=%s → %s', (orders, ltv, verdict) => {
    expect(
      judgeCrmRanges({
        ...(orders ? { minOrders: 2 } : badOrders),
        ...(ltv ? { maxLtvMxnCents: 100 } : badLtv),
      })
    ).toBe(verdict);
  });

  it('takes an end left out as valid, and refuses an end out of 0…cap or not whole', () => {
    expect(judgeCrmRanges({})).toBe('APPLY_CRM_METRIC_RANGES');
    expect(
      judgeCrmRanges({
        minOrders: 0,
        maxOrders: CRM_RANGE_MAX_ORDERS,
        minLtvMxnCents: CRM_RANGE_MAX_LTV_MXN_CENTS,
        maxLtvMxnCents: CRM_RANGE_MAX_LTV_MXN_CENTS,
      })
    ).toBe('APPLY_CRM_METRIC_RANGES');
    expect(judgeCrmRanges({ maxOrders: CRM_RANGE_MAX_ORDERS + 1 })).toBe(
      'REFUSE_INVALID_ORDER_RANGE'
    );
    expect(judgeCrmRanges({ minOrders: -1 })).toBe(
      'REFUSE_INVALID_ORDER_RANGE'
    );
    expect(judgeCrmRanges({ minOrders: 1.5 })).toBe(
      'REFUSE_INVALID_ORDER_RANGE'
    );
    expect(
      judgeCrmRanges({ minLtvMxnCents: CRM_RANGE_MAX_LTV_MXN_CENTS + 1 })
    ).toBe('REFUSE_INVALID_LTV_RANGE');
  });

  it('reads the ends from the query string and refuses the query when the gate does', () => {
    expect(
      crmCustomerQuerySchema.parse({ minOrders: '2', maxLtvMxnCents: '500' })
    ).toMatchObject({ minOrders: 2, maxLtvMxnCents: 500 });
    for (const query of [
      { minOrders: '5', maxOrders: '2' },
      { minLtvMxnCents: '9', maxLtvMxnCents: '1' },
      { maxOrders: String(CRM_RANGE_MAX_ORDERS + 1) },
      { minLtvMxnCents: '-1' },
      { minOrders: '1.5' },
      { minOrders: 'muchos' },
    ]) {
      expect(crmCustomerQuerySchema.safeParse(query).success).toBe(false);
    }
  });
});
