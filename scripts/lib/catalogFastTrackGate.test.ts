/** FC 116 T1.1 evidence: the 16 rows, ⊤ first, as the FC writes them. */
import { describe, expect, it } from 'vitest';
import {
  type CatalogFastTrackCode,
  decideCatalogFastTrack,
} from './catalogFastTrackGate';

/** The effect of one row: the first fact that fails, in the order E → C → A → S. */
function expected(
  e: boolean,
  c: boolean,
  a: boolean,
  s: boolean
): CatalogFastTrackCode {
  if (!e) return 'FAST_TRACK_NOT_REQUESTED';
  if (!c) return 'FAST_TRACK_COMMIT_UNCERTIFIED';
  if (!a) return 'FAST_TRACK_API_NOT_RELEASED';
  if (!s) return 'FAST_TRACK_STALE_COMMIT';
  return 'FAST_TRACK_ALLOWED';
}

const ROWS = Array.from({ length: 16 }, (_, row) =>
  [8, 4, 2, 1].map((bit) => (row & bit) === 0)
) as [boolean, boolean, boolean, boolean][];

describe('T1.1 · CatalogFastTrackGate(E, C, A, S)', () => {
  it.each(ROWS)('E=%s C=%s A=%s S=%s', (e, c, a, s) => {
    expect(
      decideCatalogFastTrack({
        dispatchCatalogOnly: e,
        commitCertified: c,
        apiReleased: a,
        headIsCurrent: s,
      })
    ).toBe(expected(e, c, a, s));
  });

  it('allows one row of sixteen', () => {
    expect(
      ROWS.filter((row) => expected(...row) === 'FAST_TRACK_ALLOWED')
    ).toEqual([[true, true, true, true]]);
  });
});
