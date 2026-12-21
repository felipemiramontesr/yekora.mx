import { describe, expect, it } from 'vitest';
import { decideProductActionReady } from './productListGuard';

describe('T1.3 · ProductActionReadyGate(L, S, B), its 8 rows (FC 117)', () => {
  it.each([
    [true, true, true, 'PRODUCT_ACTION_ALLOWED'],
    [true, true, false, 'PRODUCT_EDITOR_OPEN'],
    [true, false, true, 'PRODUCT_MUTATION_IN_FLIGHT'],
    [true, false, false, 'PRODUCT_MUTATION_IN_FLIGHT'],
    [false, true, true, 'PRODUCT_LIST_RELOADING'],
    [false, true, false, 'PRODUCT_LIST_RELOADING'],
    [false, false, true, 'PRODUCT_LIST_RELOADING'],
    [false, false, false, 'PRODUCT_LIST_RELOADING'],
  ] as const)('L=%s S=%s B=%s → %s', (listReady, idle, closed, verdict) => {
    expect(decideProductActionReady({ listReady, idle, closed })).toBe(verdict);
  });
});
