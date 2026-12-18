/**
 * FC 110 F0 evidence: the 16 rows of T1.1 (WeightBracketsValidGate) and the 8 rows of T1.2
 * (StrategyActivationGate), the cases of a gap, an overlap, an open bracket before the last and
 * the cap of 20, and free shipping (A).
 */
import { describe, expect, it } from 'vitest';
import {
  decideStrategyActivation,
  isFreeShippingValid,
  shippingConfigRequestSchema,
  shippingWeightRulesRequestSchema,
  validateWeightBrackets,
} from './shippingAdminTypes';

/** T1.1 N: the most brackets a table may hold (`MAX_WEIGHT_BRACKETS`). */
const MAX_WEIGHT_BRACKETS = 20;

/** A bracket `[min, max)` at a rate. */
const bracket = (
  minWeightGrams: number,
  maxWeightGrams: number | null,
  rateMxnCents = 22800
) => ({ minWeightGrams, maxWeightGrams, rateMxnCents });

/**
 * A table built to hold or break each condition of T1.1: N with 2 brackets (21 when false), R by
 * an inverted first bracket, S by starting at 1 g, C by a 1 g gap before the last bracket.
 */
function table(n: boolean, r: boolean, s: boolean, c: boolean) {
  const count = n ? 2 : MAX_WEIGHT_BRACKETS + 1;
  const start = s ? 0 : 1;
  return Array.from({ length: count }, (_, index) => {
    const min = start + index * 1000 + (!c && index === count - 1 ? 1 : 0);
    const max = start + (index + 1) * 1000;
    if (!r && index === 0) return bracket(min, min);
    return bracket(min, max);
  });
}

describe('T1.1 · WeightBracketsValidGate(N, R, S, C)', () => {
  const rows = Array.from({ length: 16 }, (_, row) =>
    [8, 4, 2, 1].map((bit) => (row & bit) === 0)
  );

  it.each(rows)('N=%s R=%s S=%s C=%s', (n, r, s, c) => {
    let expected = 'WEIGHT_BRACKETS_ACCEPTED';
    if (!c) expected = 'WEIGHT_BRACKETS_CONTIGUITY_REJECT';
    if (!s) expected = 'WEIGHT_BRACKETS_START_REJECT';
    if (!r) expected = 'WEIGHT_BRACKET_RANGE_REJECT';
    if (!n) expected = 'WEIGHT_BRACKETS_COUNT_REJECT';
    expect(validateWeightBrackets(table(n, r, s, c))).toBe(expected);
  });

  it.each([
    [
      'the DHL eCommerce table, open above 2 kg',
      [bracket(0, 2000), bracket(2000, null, 29400)],
      'WEIGHT_BRACKETS_ACCEPTED',
    ],
    [
      'the DHL eCommerce table, closed at 5 kg',
      [bracket(0, 2000), bracket(2000, 5000, 29400)],
      'WEIGHT_BRACKETS_ACCEPTED',
    ],
    [
      'one bracket for every weight',
      [bracket(0, null)],
      'WEIGHT_BRACKETS_ACCEPTED',
    ],
    [
      'the most brackets',
      Array.from({ length: MAX_WEIGHT_BRACKETS }, (_, i) =>
        bracket(i * 100, (i + 1) * 100)
      ),
      'WEIGHT_BRACKETS_ACCEPTED',
    ],
    ['no bracket', [], 'WEIGHT_BRACKETS_COUNT_REJECT'],
    [
      'an open bracket before the last',
      [bracket(0, null), bracket(2000, 5000)],
      'WEIGHT_BRACKET_RANGE_REJECT',
    ],
    [
      'a bracket that ends below its start',
      [bracket(0, 2000), bracket(2000, 1500)],
      'WEIGHT_BRACKET_RANGE_REJECT',
    ],
    ['a negative rate', [bracket(0, 2000, -1)], 'WEIGHT_BRACKET_RANGE_REJECT'],
    ['a negative start', [bracket(-1, 2000)], 'WEIGHT_BRACKET_RANGE_REJECT'],
    [
      'a first bracket from 1 kg',
      [bracket(1000, 2000)],
      'WEIGHT_BRACKETS_START_REJECT',
    ],
    [
      'a gap',
      [bracket(0, 2000), bracket(2500, 5000)],
      'WEIGHT_BRACKETS_CONTIGUITY_REJECT',
    ],
    [
      'an overlap',
      [bracket(0, 2000), bracket(1500, 5000)],
      'WEIGHT_BRACKETS_CONTIGUITY_REJECT',
    ],
    [
      'brackets out of order',
      [bracket(0, 2000), bracket(5000, 8000), bracket(2000, 5000)],
      'WEIGHT_BRACKETS_CONTIGUITY_REJECT',
    ],
  ])('judges %s', (_name, rules, verdict) => {
    expect(validateWeightBrackets(rules)).toBe(verdict);
  });

  it('takes only whole grams within the guard, and no other field', () => {
    const parse = (rules: unknown) =>
      shippingWeightRulesRequestSchema.safeParse({ rules }).success;
    expect(parse([bracket(0, 2000)])).toBe(true);
    expect(parse([bracket(0.5, 2000)])).toBe(false);
    expect(parse([bracket(-1, 2000)])).toBe(false);
    expect(parse([bracket(0, 0)])).toBe(false);
    expect(parse([bracket(0, 1_000_001)])).toBe(false);
    expect(parse([bracket(0, 2000, -1)])).toBe(false);
    expect(parse([{ ...bracket(0, 2000), zoneId: 1 }])).toBe(false);
    expect(parse(Array.from({ length: 101 }, () => bracket(0, 1)))).toBe(false);
  });
});

describe('T1.2 · StrategyActivationGate(K, A, H)', () => {
  it.each([
    [true, true, true, 'SHIPPING_CONFIG_ACCEPTED'],
    [true, true, false, 'SHIPPING_STRATEGY_UNAVAILABLE'],
    [true, false, true, 'INVALID_REQUEST'],
    [true, false, false, 'INVALID_REQUEST'],
    [false, true, true, 'SHIPPING_STRATEGY_UNSUPPORTED'],
    [false, true, false, 'SHIPPING_STRATEGY_UNSUPPORTED'],
    [false, false, true, 'SHIPPING_STRATEGY_UNSUPPORTED'],
    [false, false, false, 'SHIPPING_STRATEGY_UNSUPPORTED'],
  ] as const)('K=%s A=%s H=%s → %s', (k, a, h, effect) => {
    expect(decideStrategyActivation(k, a, h)).toBe(effect);
  });

  it.each([
    [true, 50000, true],
    [true, 0, false],
    [true, null, false],
    [false, null, true],
    [false, 50000, true],
    [false, 0, true],
  ])(
    'free shipping on=%s with threshold %s holds: %s',
    (isFreeShippingActive, freeShippingThresholdMxnCents, valid) => {
      expect(
        isFreeShippingValid({
          strategyId: 4,
          isFreeShippingActive,
          freeShippingThresholdMxnCents,
        })
      ).toBe(valid);
    }
  );

  it('leaves free shipping to the gate: the schema checks the shape only', () => {
    expect(
      shippingConfigRequestSchema.safeParse({
        strategyId: 4,
        isFreeShippingActive: true,
        freeShippingThresholdMxnCents: null,
      }).success
    ).toBe(true);
  });
});
