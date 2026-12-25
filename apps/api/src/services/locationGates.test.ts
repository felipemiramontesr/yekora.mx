/**
 * FC 131 evidence of the gates of the stores: the 16 rows of T1.4 (who confirms a return received
 * in a store and sold in another) and the 16 of T1.5 (which store may be switched off). The rows
 * of FC 127 are in locations.test.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  decideCrossStoreConfirmation,
  decideDeactivation,
} from './locationGates';

const bools = [true, false];
const four = bools.flatMap((a) =>
  bools.flatMap((b) =>
    bools.flatMap((c) => bools.map((d) => [a, b, c, d] as const))
  )
);

describe('T1.4 · CrossStoreReturnConfirmAllowed(M, O, R, F), the 16 rows', () => {
  /** The rows, as M O R F, where the person works in the store that has to pay. */
  const REACHED = ['1111', '1101', '0111', '0011'];

  it.each(four)(
    'M=%s O=%s R=%s F=%s',
    (terminal, reachesOrigin, reachesReceiver, anotherPerson) => {
      const row = [terminal, reachesOrigin, reachesReceiver]
        .map(Number)
        .join('');
      let effect = 'LOCATION_ACCESS_FORBIDDEN';
      if (REACHED.includes(`${row}1`)) {
        effect = anotherPerson
          ? 'CROSS_RETURN_CONFIRM_OK'
          : 'DUAL_CONTROL_VIOLATION_REJECT';
      }
      expect(
        decideCrossStoreConfirmation({
          terminal,
          reachesOrigin,
          reachesReceiver,
          anotherPerson,
        })
      ).toBe(effect);
    }
  );
});

describe('T1.5 · LocationDeactivateAllowed(W, H, T, P), the 16 rows', () => {
  it.each(four)('W=%s H=%s T=%s P=%s', (web, openTill, inTransit, pending) => {
    let effect = 'LOCATION_HAS_ACTIVE_OPERATIONS';
    if (web) effect = 'WEB_FULFILLMENT_LOCATION_REQUIRED';
    else if (![openTill, inTransit, pending].includes(true)) {
      effect = 'LOCATION_DEACTIVATE_OK';
    }
    expect(decideDeactivation({ web, openTill, inTransit, pending })).toBe(
      effect
    );
  });
});
