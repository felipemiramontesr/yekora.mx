/**
 * FC 131 evidence of the gates of the transfers: the 16 rows of T1.1, the 16 of T1.2 and the 4 of
 * T1.3, each with the first condition that fails, and exactly one row that lets the step happen.
 */
import { describe, expect, it } from 'vitest';
import {
  decideCancellation,
  decideDispatch,
  decideReception,
} from './transferGates';

const bools = [true, false];
const four = bools.flatMap((a) =>
  bools.flatMap((b) =>
    bools.flatMap((c) => bools.map((d) => [a, b, c, d] as const))
  )
);

/** The code of the first condition that does not hold, or the one of the row where all do. */
const firstFailure = (
  held: readonly boolean[],
  codes: readonly string[],
  allowed: string
) => {
  const at = held.indexOf(false);
  return at === -1 ? allowed : codes[at];
};

describe('T1.1 · TransferDispatchAllowed(S, D, A, V), the 16 rows', () => {
  it.each(four)('S=%s D=%s A=%s V=%s', (...held) => {
    const [requested, storesActive, reachesOrigin, available] = held;
    expect(
      decideDispatch({ requested, storesActive, reachesOrigin, available })
    ).toBe(
      firstFailure(
        held,
        [
          'TRANSFER_STATUS_CONFLICT',
          'TRANSFER_LOCATION_INACTIVE',
          'LOCATION_ACCESS_FORBIDDEN',
          'TRANSFER_STOCK_INSUFFICIENT',
        ],
        'TRANSFER_DISPATCH_OK'
      )
    );
  });
});

describe('T1.2 · TransferReceiveAllowed(T, R, F, Q), the 16 rows', () => {
  it.each(four)('T=%s R=%s F=%s Q=%s', (...held) => {
    const [inTransit, reachesDestination, anotherPerson, countable] = held;
    expect(
      decideReception({
        inTransit,
        reachesDestination,
        anotherPerson,
        fault: countable ? null : 'TRANSFER_QUANTITY_INVALID',
      })
    ).toBe(
      firstFailure(
        held,
        [
          'TRANSFER_STATUS_CONFLICT',
          'LOCATION_ACCESS_FORBIDDEN',
          'TRANSFER_FOUR_EYES_REQUIRED',
          'TRANSFER_QUANTITY_INVALID',
        ],
        'TRANSFER_RECEIVE_OK'
      )
    );
  });
});

describe('T1.3 · TransferCancelAllowed(S, A), the 4 rows', () => {
  it.each([
    [true, true, 'TRANSFER_CANCEL_OK'],
    [false, true, 'TRANSFER_STATUS_CONFLICT'],
    [true, false, 'TRANSFER_NOT_FOUND'],
    [false, false, 'TRANSFER_NOT_FOUND'],
  ])('S=%s A=%s → %s', (requested, reachesEither, effect) => {
    expect(decideCancellation({ requested, reachesEither })).toBe(effect);
  });
});
