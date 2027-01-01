/**
 * FC 147 T1.1 to T1.4: every row of the four tables, 16 each, 64 in all, against the result the
 * contract writes for it.
 */
import { describe, expect, it } from 'vitest';
import {
  isFacetGroupRoleTransitionValid,
  isProductFacetSelectionValid,
  isProductTypeFacetLinkValid,
  isPropertyPubliclyVisible,
} from './productTypeRules';

type Gate = (a: boolean, b: boolean, c: boolean, d: boolean) => boolean;

/** Each gate with its sixteen results, 0 0 0 0 first, copied from the Lean proof. */
const TABLES: [string, Gate, string][] = [
  [
    'T1.1 ProductTypeFacetLinkValid(E, A, D, R)',
    isProductTypeFacetLinkValid,
    '0000000000001110',
  ],
  [
    'T1.2 ProductFacetSelectionValid(A, V, R, D)',
    isProductFacetSelectionValid,
    '0000000000000001',
  ],
  [
    'T1.3 FacetGroupRoleTransitionValid(X, D, M, Q)',
    isFacetGroupRoleTransitionValid,
    '1111101011000000',
  ],
  [
    'T1.4 PropertyPubliclyVisible(A, V, D, E)',
    isPropertyPubliclyVisible,
    '0000000000001101',
  ],
];

describe.each(TABLES)('%s', (_name, gate, results) => {
  it.each([...results].map((result, row) => [row, result === '1'] as const))(
    'row %i is %s',
    (row, expected) => {
      const bit = (weight: number) => Math.floor(row / weight) % 2 === 1;
      expect(gate(bit(8), bit(4), bit(2), bit(1))).toBe(expected);
    }
  );
});
