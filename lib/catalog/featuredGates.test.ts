/**
 * FC 144 T1.1, T1.2 and T1.3: every row of the three tables, 16 + 8 + 8 = 32, against the formula
 * of the contract.
 */
import { describe, expect, it } from 'vitest';
import {
  judgeAutoCandidate,
  judgeManualPin,
  judgePinWrite,
} from './featuredGates';

/** Every row of a table of that many inputs, ⊥ first, in the order of the contract. */
const rows = (inputs: number): boolean[][] =>
  Array.from({ length: 2 ** inputs }, (_, row) =>
    Array.from(
      { length: inputs },
      (__, input) => Math.floor(row / 2 ** (inputs - 1 - input)) % 2 === 1
    )
  );

describe('the gates of the featured products (FC 144)', () => {
  it.each(rows(4))(
    'T1.1 ManualPinEligible: F=%s S=%s V=%s C=%s',
    (f, s, v, c) => {
      expect(judgeManualPin(f, s, v, c)).toBe(
        [f, s, v, c].every(Boolean) ? 'MANUAL_PIN_PLACED' : 'MANUAL_PIN_SKIPPED'
      );
    }
  );

  it.each(rows(3))('T1.2 AutoCandidateEligible: S=%s U=%s C=%s', (s, u, c) => {
    expect(judgeAutoCandidate(s, u, c)).toBe(
      [s, !u, c].every(Boolean)
        ? 'AUTO_CANDIDATE_ELIGIBLE'
        : 'AUTO_CANDIDATE_SKIPPED'
    );
  });

  it.each(rows(3))('T1.3 ManualPinWriteValid: B=%s M=%s D=%s', (b, m, d) => {
    expect(judgePinWrite(b, m, d)).toBe(
      [b, m, d].every(Boolean) ? 'PIN_WRITE_ALLOWED' : 'PIN_WRITE_REJECTED'
    );
  });
});
