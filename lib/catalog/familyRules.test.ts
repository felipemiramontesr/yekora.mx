/**
 * FC 148 evidence, the same rows as its Lean proof: T1.1 (16), T1.2 (16), T1.3 (4) and T1.4 (16), with
 * the key and the name of a variant and the price of a family. T1.5 comes with the screen that reads
 * it (F4).
 */
import { describe, expect, it } from 'vitest';
import {
  canonicalVariantKeyByIds,
  compositeVariantName,
  familyPriceSummary,
  isBatchStockReceiveAllowed,
  isFamilyMemberValid,
  isFamilySlugRedirectValid,
  isFamilyWishlistAllowed,
  isVariantRetireAllowed,
  variantPairsOf,
} from './familyRules';

type Row = [boolean, boolean, boolean, boolean];

/** The 16 rows of a table of four inputs, from all false to all true. */
const ROWS = Array.from(
  { length: 16 },
  (_, n) => [8, 4, 2, 1].map((bit) => (n & bit) !== 0) as Row
);

const ALL = '0000000000000001';

describe('the gates of a family, row by row (FC 148)', () => {
  it.each([
    ['T1.1 · FamilyMemberValid', isFamilyMemberValid, ALL],
    ['T1.2 · FamilySlugRedirectValid', isFamilySlugRedirectValid, ALL],
    ['T1.4 · VariantRetireAllowed', isVariantRetireAllowed, '1101010101010101'],
    ['T1.5 · BatchStockReceiveAllowed', isBatchStockReceiveAllowed, ALL],
  ] as const)('%s', (_table, gate, expected) => {
    expect(ROWS.map((row) => (gate(...row) ? '1' : '0')).join('')).toBe(
      expected
    );
  });
});

describe('T1.3 · FamilyWishlistAllowed(F, S)', () => {
  it.each([
    [false, false, true],
    [false, true, true],
    [true, false, false],
    [true, true, true],
  ])('F %s, S %s → %s', (inFamily, chosen, allowed) => {
    expect(isFamilyWishlistAllowed(inFamily, chosen)).toBe(allowed);
  });
});

describe('the price of a family (T0.4)', () => {
  const variant = (
    priceMxnCents: number,
    regularPriceMxnCents: number | null = null,
    inStock = true
  ) => ({
    priceMxnCents,
    priceUsdCents: priceMxnCents / 20,
    regularPriceMxnCents,
    inStock,
  });

  it('is the one of its variants when all cost the same', () => {
    expect(familyPriceSummary([variant(1000), variant(1000)])).toEqual({
      priceMxnCents: 1000,
      priceUsdCents: 50,
      regularPriceMxnCents: null,
      isFrom: false,
    });
  });

  it('is «from» the lowest when they differ', () => {
    expect(
      familyPriceSummary([variant(1200), variant(1000), variant(1100)])
    ).toMatchObject({ priceMxnCents: 1000, priceUsdCents: 50, isFrom: true });
  });

  it('leaves out what is sold out, unless everything is', () => {
    const cheapButGone = variant(800, null, false);
    expect(familyPriceSummary([cheapButGone, variant(1000)])).toMatchObject({
      priceMxnCents: 1000,
      isFrom: false,
    });
    expect(
      familyPriceSummary([cheapButGone, variant(900, null, false)])
    ).toMatchObject({ priceMxnCents: 800, isFrom: true });
  });

  it('states an offer only when every variant has it', () => {
    expect(
      familyPriceSummary([variant(900, 1000), variant(900, 1000)])
    ).toMatchObject({ regularPriceMxnCents: 1000, isFrom: false });
    expect(
      familyPriceSummary([variant(900, 1000), variant(900)])
    ).toMatchObject({ regularPriceMxnCents: null, isFrom: false });
    expect(
      familyPriceSummary([variant(900, 1000), variant(1000)])
    ).toMatchObject({ regularPriceMxnCents: null, isFrom: true });
  });
});

describe('the key of a variant (T0.2)', () => {
  it('orders its axes by property, whatever the order they come in', () => {
    const size = { groupId: 12, valueId: 7 };
    const color = { groupId: 3, valueId: 40 };
    expect(canonicalVariantKeyByIds([size, color])).toBe('3:40|12:7');
    expect(canonicalVariantKeyByIds([color, size])).toBe('3:40|12:7');
    expect(variantPairsOf('3:40|12:7')).toEqual([color, size]);
  });

  it('is empty without axes', () => {
    expect(canonicalVariantKeyByIds([])).toBe('');
  });
});

describe('the name of a variant (D2)', () => {
  it('joins the family and its values', () => {
    expect(compositeVariantName('Bota', ['Negro', '26'])).toBe(
      'Bota — Negro, 26'
    );
  });

  it('takes 200 characters and not one more, counting each character once', () => {
    expect(compositeVariantName('á'.repeat(195), ['26'])).toHaveLength(200);
    expect(compositeVariantName('á'.repeat(196), ['26'])).toBeNull();
    expect(compositeVariantName('🏔'.repeat(195), ['26'])).not.toBeNull();
  });
});
