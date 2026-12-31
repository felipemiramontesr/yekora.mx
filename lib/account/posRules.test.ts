/**
 * FC 146 evidence: every row of T1.1, T1.2, T1.3 and T1.5, written as the tables of the contract
 * read, not as the code computes them.
 */
import { describe, expect, it } from 'vitest';
import {
  arePosShiftTabsVisible,
  isCloseTillSubmitAllowed,
  isPosSellViewVisible,
  isPosSubmitAllowed,
} from './posRules';

const [F, T] = [false, true];

describe('the gates of the point of sale (FC 146)', () => {
  it.each([
    [F, F, F, F],
    [F, F, T, F],
    [F, T, F, F],
    [F, T, T, F],
    [T, F, F, T],
    [T, F, T, T],
    [T, T, F, F],
    [T, T, T, T],
  ])('T1.1 P=%s H=%s O=%s → %s', (sell, shift, open, shown) => {
    expect(isPosSellViewVisible(sell, shift, open)).toBe(shown);
  });

  it.each([
    [F, F, F],
    [F, T, F],
    [T, F, F],
    [T, T, T],
  ])('T1.2 H=%s O=%s → %s', (shift, open, shown) => {
    expect(arePosShiftTabsVisible(shift, open)).toBe(shown);
  });

  it.each([
    [F, F, F, F],
    [F, F, T, F],
    [F, T, F, F],
    [F, T, T, F],
    [T, F, F, T],
    [T, F, T, T],
    [T, T, F, F],
    [T, T, T, T],
  ])('T1.3 C=%s R=%s A=%s → %s', (counted, pending, accepted, allowed) => {
    expect(isCloseTillSubmitAllowed(counted, pending, accepted)).toBe(allowed);
  });

  it.each([
    [F, F, F],
    [F, T, F],
    [T, F, T],
    [T, T, F],
  ])('T1.5 V=%s B=%s → %s', (valid, busy, allowed) => {
    expect(isPosSubmitAllowed(valid, busy)).toBe(allowed);
  });
});
