import { describe, expect, it } from 'vitest';
import {
  boardActionsOf,
  canRequestReturn,
  isCounterLineSelectable,
  isCrossStoreMoveAllowed,
  isTerminalSelectionAllowed,
  isWholeSale,
  returnableUnits,
  revocationWindowEndsAt,
  showsManualReference,
  withinReturnWindow,
  withinRevocationWindow,
} from './returnRules';

const DELIVERED_AT = '2026-10-01T12:00:00.000Z';
const DAY_MS = 24 * 60 * 60 * 1000;
const at = (days: number, extraMs = 0) =>
  new Date(new Date(DELIVERED_AT).getTime() + days * DAY_MS + extraMs);

const LINE = { quantity: 2, returnedQuantity: 0 };
const order = (
  overrides: Partial<Parameters<typeof canRequestReturn>[0]> = {}
) => ({
  fulfillment: 'DELIVERED' as const,
  deliveredAt: DELIVERED_AT,
  lines: [LINE],
  ...overrides,
});

describe('the window of 30 natural days (FC 073 T2.4)', () => {
  it('is open until the delivery moment plus 30 days, inclusive', () => {
    expect(withinReturnWindow(DELIVERED_AT, at(0))).toBe(true);
    expect(withinReturnWindow(DELIVERED_AT, at(30))).toBe(true);
    expect(withinReturnWindow(DELIVERED_AT, at(30, 1))).toBe(false);
  });

  it('is closed without a delivery', () => {
    expect(withinReturnWindow(null, at(0))).toBe(false);
    expect(withinReturnWindow(undefined, at(0))).toBe(false);
  });
});

describe('the units a line can still return (FC 073 T1.1 R, Q)', () => {
  it.each([
    [{ quantity: 3, returnedQuantity: 0 }, 3],
    [{ quantity: 3, returnedQuantity: 2 }, 1],
    [{ quantity: 3, returnedQuantity: 3 }, 0],
    [{ quantity: 3, returnedQuantity: 5 }, 0],
  ])('%j gives %i', (line, units) => {
    expect(returnableUnits(line)).toBe(units);
  });
});

describe('the button of the order page (FC 073 T1.1)', () => {
  it('shows only when delivered, inside the window and with units to return', () => {
    expect(canRequestReturn(order(), at(10))).toBe(true);
  });

  it.each([
    ['not delivered', order({ fulfillment: 'SHIPPED' }), 10],
    ['no step yet', order({ fulfillment: null }), 10],
    ['no fulfillment field', order({ fulfillment: undefined }), 10],
    ['window over', order(), 61],
    ['no delivery date', order({ deliveredAt: null }), 10],
    [
      'everything already asked',
      order({ lines: [{ ...LINE, returnedQuantity: 2 }] }),
      10,
    ],
    ['no lines', order({ lines: [] }), 10],
  ])('hides when %s', (_case, subject, days) => {
    expect(canRequestReturn(subject, at(days))).toBe(false);
  });

  it('shows for a final sale too: a defect always brings it back (FC 142 T1.1 L)', () => {
    const finalSale = { ...LINE, allowsReturn: false };
    expect(canRequestReturn(order({ lines: [finalSale] }), at(10))).toBe(true);
  });

  it('shows when only one of the lines still has units', () => {
    const lines = [
      { ...LINE, returnedQuantity: 2 },
      { ...LINE, quantity: 1 },
    ];
    expect(canRequestReturn(order({ lines }), at(10))).toBe(true);
  });
});

describe('the steps the board offers (FC 073 T1.2a A, S and T1.2b A, S)', () => {
  const STAGES = ['REQUESTED', 'PREPARED', 'REFUNDING', 'REFUNDED'] as const;
  const BOTH = { canPrepare: true, canConfirm: true };
  const NONE = { canPrepare: false, canConfirm: false };

  it.each([
    ['REQUESTED', true, null],
    ['PREPARED', false, 'confirm'],
    ['REFUNDING', false, 'retry'],
    ['REFUNDED', false, null],
  ] as const)(
    '%s with both permissions: prepare=%s confirm=%s',
    (stage, prepare, confirm) => {
      expect(boardActionsOf(stage, BOTH)).toEqual({ prepare, confirm });
    }
  );

  it('offers nothing in any stage without permission', () => {
    for (const stage of STAGES) {
      expect(boardActionsOf(stage, NONE)).toEqual({
        prepare: false,
        confirm: null,
      });
    }
  });

  it('keeps each permission to its own step', () => {
    expect(
      boardActionsOf('REQUESTED', { canPrepare: true, canConfirm: false })
    ).toEqual({ prepare: true, confirm: null });
    expect(
      boardActionsOf('PREPARED', { canPrepare: true, canConfirm: false })
    ).toEqual({ prepare: false, confirm: null });
    expect(
      boardActionsOf('PREPARED', { canPrepare: false, canConfirm: true })
    ).toEqual({ prepare: false, confirm: 'confirm' });
    expect(
      boardActionsOf('REQUESTED', { canPrepare: false, canConfirm: true })
    ).toEqual({ prepare: false, confirm: null });
  });
});

describe('the folio of the receipt a client signs (FC 126 T1.3)', () => {
  it('names the order and the return', async () => {
    const { signedReceiptFolioOf } = await import('./returnRules');
    expect(signedReceiptFolioOf('YEK-2026-ABCD1234', 5)).toBe(
      'EXCEP-YEK-2026-ABCD1234-5'
    );
  });
});

describe('the closing moment of the window (FC 073 T2.4)', () => {
  it('is the delivery moment plus 30 natural days', async () => {
    const { returnWindowEndsAt } = await import('./returnRules');
    expect(returnWindowEndsAt(DELIVERED_AT).toISOString()).toBe(
      '2026-10-31T12:00:00.000Z'
    );
  });
});

describe('the manual reference of a confirmation (FC 109 T1.2: (¬C ∧ M) ∨ (C ∧ T))', () => {
  it.each([
    [false, 'MERCADO_PAGO', 'TERMINAL', true],
    [false, 'MERCADO_PAGO', '', true],
    [false, 'STRIPE', 'TERMINAL', false],
    [false, 'STRIPE', '', false],
    [true, 'MERCADO_PAGO', 'TERMINAL', true],
    [true, 'MERCADO_PAGO', 'CASH', false],
    [true, 'LOCAL', 'TERMINAL', true],
    [true, 'LOCAL', 'CASH', false],
    [false, undefined, '', false],
  ] as const)(
    'C=%s processor=%s method=%j → %s',
    (counter, processor, method, shown) => {
      expect(showsManualReference(counter, processor, method)).toBe(shown);
    }
  );
});

describe('the business days of Mexico (FC 142 T1.3)', () => {
  /** Whether a day counts: a delivery on it ends later than one on the day before. */
  const counts = (date: string) => {
    const noon = Date.parse(`${date}T18:00:00.000Z`);
    const [before, on] = [noon - DAY_MS, noon].map((moment) =>
      revocationWindowEndsAt(new Date(moment).toISOString()).getTime()
    );
    return on > before;
  };

  it.each([
    ['I, New Year', '2027-01-01'],
    ['II, the first Monday of February', '2027-02-01'],
    ['III, the third Monday of March', '2027-03-15'],
    ['IV, Labour Day', '2028-05-01'],
    ['V, Independence Day', '2027-09-16'],
    ['VI, the third Monday of November', '2027-11-15'],
    ['VII, the change of the presidency', '2030-10-01'],
    ['VIII, Christmas', '2028-12-25'],
  ])('rests on %s', (_name, date) => {
    expect(counts(date)).toBe(false);
  });

  it.each([
    ['the date the first holiday of February was moved from', '2027-02-05'],
    ['the second Monday of February', '2027-02-08'],
    ['the second Monday of March', '2027-03-08'],
    ['a Tuesday of the third week of November', '2027-11-16'],
    ['October 1st without a change of the presidency', '2029-10-01'],
    ['October 1st of a year before the reform', '2018-10-01'],
    ['a Monday of a month without holidays', '2027-06-07'],
  ])('works on %s', (_name, date) => {
    expect(counts(date)).toBe(true);
  });

  it.each([
    ['an ordinary week', '2027-01-10', '2027-01-15'],
    ['Christmas and New Year in between', '2026-12-24', '2027-01-04'],
    ['a weekend and a holiday on Monday', '2027-01-29', '2027-02-08'],
    ['a delivery on a Saturday', '2027-06-05', '2027-06-11'],
  ])('ends after five business days across %s', (_case, delivered, last) => {
    const end = revocationWindowEndsAt(`${delivered}T18:00:00.000Z`);
    expect(end.getTime()).toBe(Date.parse(`${last}T23:59:59.999-06:00`));
  });

  it('takes the delivery day from Mexico City, not from UTC', () => {
    // 23:30 of Sunday the 10th in Mexico City is already Monday the 11th in UTC.
    expect(revocationWindowEndsAt('2027-01-11T05:30:00.000Z')).toEqual(
      revocationWindowEndsAt('2027-01-10T18:00:00.000Z')
    );
    expect(revocationWindowEndsAt('2027-01-11T06:00:00.000Z')).toEqual(
      new Date('2027-01-18T23:59:59.999-06:00')
    );
  });

  it('always ends inside the window of 30 natural days', () => {
    for (let day = 0; day < 366; day += 1) {
      const delivered = at(day);
      expect(
        withinReturnWindow(
          delivered.toISOString(),
          revocationWindowEndsAt(delivered.toISOString())
        )
      ).toBe(true);
    }
  });

  it('is open to the last millisecond, and closed without a delivery (V)', () => {
    const delivered = '2027-01-10T18:00:00.000Z';
    const end = revocationWindowEndsAt(delivered).getTime();
    expect(withinRevocationWindow(delivered, new Date(end))).toBe(true);
    expect(withinRevocationWindow(delivered, new Date(end + 1))).toBe(false);
    expect(withinRevocationWindow(null, new Date(end))).toBe(false);
    expect(withinRevocationWindow(undefined, new Date(end))).toBe(false);
  });
});

/** The rows of a table of `size` inputs, ⊥ first and the last input fastest, as the contract lists them. */
const table = (size: number) =>
  Array.from({ length: 2 ** size }, (_, row) =>
    Array.from(
      { length: size },
      (_, at) => ((row >> (size - 1 - at)) & 1) === 1
    )
  );

describe('what the counter may choose of an order (FC 145)', () => {
  it.each(table(4))(
    'T1.2 · D %s, W %s, R %s, E %s',
    (delivered, withinWindow, left, eligible) => {
      expect(
        isCounterLineSelectable(
          { channel: 'pos', delivered, withinWindow, withinRevocation: true },
          { allowsReturn: eligible, remainingQuantity: left ? 1 : 0 },
          'CHANGED_MIND'
        )
      ).toBe(delivered && withinWindow && left && eligible);
    }
  );

  it('T1.2 E follows the reason and the channel of a final sale (FC 142)', () => {
    const judge = (
      reason: string,
      channel: 'online' | 'pos',
      withinRevocation: boolean
    ) =>
      isCounterLineSelectable(
        { channel, delivered: true, withinWindow: true, withinRevocation },
        { allowsReturn: false, remainingQuantity: 1 },
        reason
      );
    expect(judge('DEFECT', 'pos', false)).toBe(true);
    expect(judge('CHANGED_MIND', 'pos', true)).toBe(false);
    expect(judge('CHANGED_MIND', 'online', true)).toBe(true);
    expect(judge('CHANGED_MIND', 'online', false)).toBe(false);
    expect(judge('', 'pos', true)).toBe(false);
  });

  it.each(table(2))('T1.4 · T %s, F %s', (terminal, whole) => {
    expect(isTerminalSelectionAllowed(terminal, whole)).toBe(
      !terminal || whole
    );
  });

  it('T1.4 F is every line with the units bought, and none given back before', () => {
    const lines = [
      { sku: 'A', quantity: 2, returnedQuantity: 0 },
      { sku: 'B', quantity: 1, returnedQuantity: 0 },
    ];
    const all = [
      { sku: 'A', quantity: 2 },
      { sku: 'B', quantity: 1 },
    ];
    expect(isWholeSale(lines, all)).toBe(true);
    expect(isWholeSale(lines, all.slice(0, 1))).toBe(false);
    expect(isWholeSale(lines, [{ sku: 'A', quantity: 1 }, all[1]])).toBe(false);
    // What is left is not the whole sale once a piece came back.
    expect(
      isWholeSale(
        [{ ...lines[0], returnedQuantity: 1 }, lines[1]],
        [{ sku: 'A', quantity: 1 }, all[1]]
      )
    ).toBe(false);
  });

  it.each(table(2))('T1.5 · Q %s, O %s', (requested, elsewhere) => {
    expect(isCrossStoreMoveAllowed(requested, elsewhere)).toBe(
      requested && elsewhere
    );
  });
});
