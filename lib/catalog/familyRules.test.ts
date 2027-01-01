/**
 * FC 148 evidence, the same rows as its Lean proof: T1.1 (16), T1.2 (16) and T1.4 (16), with the key
 * and the name of a variant. T1.3 and T1.5 come with the screens that read them (F2 and F4).
 */
import { describe, expect, it } from 'vitest';
import {
  canonicalVariantKeyByIds,
  compositeVariantName,
  isFamilyMemberValid,
  isFamilySlugRedirectValid,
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
  ] as const)('%s', (_table, gate, expected) => {
    expect(ROWS.map((row) => (gate(...row) ? '1' : '0')).join('')).toBe(
      expected
    );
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
