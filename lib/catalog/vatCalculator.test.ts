import { describe, expect, it } from 'vitest';
import { netFromGross, splitVat } from './vatCalculator';

describe('the 16 % VAT of the store (FC 085 T2.1)', () => {
  it('splits a net price so base + tax is the price, for every cent up to $200.00', () => {
    for (let total = 0; total <= 20_000; total += 1) {
      const { base, tax } = splitVat(total);
      expect(base + tax).toBe(total);
      expect(Math.abs(tax - total * (16 / 116))).toBeLessThanOrEqual(0.5);
    }
  });

  it('adds 16 % to a price written before VAT, rounded to the cent', () => {
    expect(netFromGross(100_000)).toBe(116_000);
    expect(netFromGross(1)).toBe(1);
    expect(netFromGross(3)).toBe(3);
    expect(netFromGross(4)).toBe(5);
  });

  it('gives back the base it was built from (the console’s round trip)', () => {
    for (const gross of [100, 99_999, 128_448, 1_000_000]) {
      expect(splitVat(netFromGross(gross)).base).toBe(gross);
    }
  });
});
