/**
 * FC 071 evidence of the returns: the gate of four eyes (T1.2, T2.1), the balance of the order
 * (T2.2), the condition of the stock (T2.3), intent → call → close with the processor (T2.4) and
 * the link with the refund webhook of FC 069.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Db, Transactional } from './db';
import {
  PaymentProcessorError,
  type PaymentProcessorPort,
} from './paymentPort';
import { decideConfirmation } from './returnsEligibility';
import {
  confirmReturn,
  findReturnToMove,
  isReturnRefund,
  listBuyerReturns,
  listReturns,
  prepareReturn,
  readProcessorRefunded,
  reassignReturn,
  refuseReturnConfirmation,
  refuseReturnStore,
  requestReturn,
  RETURN_REFUSALS,
} from './returnsService';

const NOW = new Date('2026-11-23T18:00:00.000Z');
const DELIVERED = new Date('2026-11-01T12:00:00.000Z');
/** The store of the orders, and another one. */
const CENTRE = 4;
const NORTH = 7;
const ACTOR = { userId: 'user-1', ip: '203.0.113.9' };

/** What the fake database answers; every test sets what it needs. */
interface Scenario {
  order: Record<string, unknown> | null;
  lines: Record<string, unknown>[];
  row: Record<string, unknown> | null;
  rows: Record<string, unknown>[];
  committed: number;
  /** What the requests already REFUNDED here add up to (the part of the processor's total that is ours). */
  ours: number;
  /** The order's processor and payment, as the read of the processor needs them. */
  target: Record<string, unknown> | null;
  prep: Record<string, unknown> | null;
  begin: Record<string, unknown> | null;
  fin: Record<string, unknown>;
  orderNow: Record<string, unknown>;
  counts: { known: number; inFlight: number };
  /** What the sale kept of the returned tent (FC 113): overrides its row. */
  copies: Record<string, unknown>;
  /** What a prepared terminal sale leaves out: its lines not whole, and its other requests (FC 126). */
  gaps: { missing: string; others: string };
  /** The stores switched off since the person chose one (FC 131 C2). */
  off: number[];
  /** Whether a line of the request was sold as a final sale (FC 142 T1.2 N). */
  finalSale: boolean;
}

const VIEW_ROW = {
  id: 5,
  order_number: 'YEK-2026-ABCD1234',
  status: 'REQUESTED',
  reason: 'DEFECT',
  comment: null,
  refund_mxn_cents: null,
  restock: null,
  created_at: NOW,
  prepared_at: null,
  confirmed_at: null,
};

function scenario(over: Partial<Scenario> = {}): Scenario {
  return {
    order: {
      id: 7,
      user_id: 'buyer-1',
      status_id: 9,
      delivered_at: DELIVERED,
      channel: 'online',
    },
    lines: [
      { id: 11, sku: 'TENT', quantity: 2, allows_return: 1, returned: 0 },
      { id: 12, sku: 'LAMP', quantity: 1, allows_return: 0, returned: '0' },
    ],
    row: VIEW_ROW,
    rows: [VIEW_ROW],
    committed: 0,
    ours: 0,
    target: { processor_code: 'STRIPE', payment_resource_id: 'cs_test_1' },
    prep: { order_id: 7, status: 'REQUESTED', total_mxn_cents: '200000' },
    begin: null,
    fin: { status: 'REFUNDING', restock: 1 },
    orderNow: { status_id: 9, total_mxn_cents: '200000' },
    counts: { known: 0, inFlight: 0 },
    copies: {},
    gaps: { missing: '0', others: '0' },
    off: [],
    finalSale: false,
    ...over,
  };
}

/** A failure of Stripe as the adapter raises it: the status and its sanitized tokens (FC 109). */
function stripeFailure(
  httpStatus: number | null,
  type: string | null = null,
  code: string | null = null
): PaymentProcessorError {
  return new PaymentProcessorError(
    httpStatus === null
      ? 'Stripe: network or timeout'
      : `Stripe: HTTP ${httpStatus}`,
    httpStatus,
    { httpStatus, type, code, param: null }
  );
}

/** A database that answers from the scenario and keeps what was written. */
function fakeDb(s: Scenario) {
  const log: { sql: string; params: readonly unknown[] }[] = [];
  const routes: [string, (p: readonly unknown[]) => unknown][] = [
    [
      'SELECT id, location_id, user_id, status_id, delivered_at, (SELECT m.code',
      () => (s.order ? [{ location_id: CENTRE, ...s.order }] : []),
    ],
    [
      'SELECT id FROM store_locations WHERE id IN',
      (p) =>
        (p[0] as number[])
          .filter((id) => !s.off.includes(id))
          .map((id) => ({ id })),
    ],
    ['SELECT i.id, i.sku', () => s.lines],
    [
      'SELECT EXISTS(SELECT 1 FROM order_return_items',
      () => [{ found: s.finalSale ? '1' : '0' }],
    ],
    ['INSERT INTO order_returns', () => ({ insertId: 5 })],
    ['INSERT INTO order_return_items', () => ({ affectedRows: 1 })],
    ['INSERT INTO audit_log', () => ({ affectedRows: 1 })],
    ['INSERT INTO outbox_events', () => ({ affectedRows: 1 })],
    [
      'SELECT ri.return_id',
      () => [
        {
          return_id: 5,
          sku: 'TENT',
          quantity: '1',
          unit_price_mxn_cents: 185000,
          sold_quantity: 2,
          item_discount_mxn_cents: null,
          prior_quantity: '0',
          ...s.copies,
        },
        {
          return_id: 6,
          sku: 'LAMP',
          quantity: 1,
          unit_price_mxn_cents: '35000',
          sold_quantity: 1,
          item_discount_mxn_cents: null,
          prior_quantity: 0,
        },
      ],
    ],
    [
      'SELECT r.id, o.order_number, r.status',
      (p) => {
        if (p.length !== 1) return s.rows;
        return s.row ? [s.row] : [];
      },
    ],
    [
      "SELECT COALESCE(SUM(refund_mxn_cents), 0) AS n FROM order_returns WHERE order_id = ? AND status = 'REFUNDED'",
      () => [{ n: String(s.ours) }],
    ],
    ['SELECT COALESCE(SUM', () => [{ n: String(s.committed) }]],
    [
      'SELECT p.code AS processor_code, o.payment_resource_id',
      () => (s.target ? [s.target] : []),
    ],
    ['SELECT (SELECT COUNT(*) FROM order_items', () => [s.gaps]],
    ['SELECT r.order_id, r.status', () => (s.prep ? [s.prep] : [])],
    [
      'SELECT r.order_id, r.location_id, o.order_number',
      () => (s.begin ? [{ location_id: CENTRE, ...s.begin }] : []),
    ],
    [
      'SELECT location_id FROM order_returns',
      () => (s.row ? [{ location_id: CENTRE }] : []),
    ],
    [
      'SELECT l.id, l.code',
      () =>
        [CENTRE, NORTH].map((id) => ({
          id,
          is_active: 1,
          member: id === CENTRE ? 1 : 0,
        })),
    ],
    ['SELECT status, restock FROM order_returns', () => [s.fin]],
    // The alerts of a restocked product (FC 093): no unit was out of stock here.
    ['SELECT DISTINCT r.location_id', () => []],
    ['SELECT i.product_id, ls.stock', () => []],
    ['SELECT status_id, total_mxn_cents FROM orders', () => [s.orderNow]],
    [
      'SELECT COUNT(*) AS n FROM order_returns WHERE order_id = ? AND processor_refund_id',
      () => [{ n: s.counts.known }],
    ],
    [
      "SELECT COUNT(*) AS n FROM order_returns WHERE order_id = ? AND status = 'REFUNDING'",
      () => [{ n: s.counts.inFlight }],
    ],
  ];
  async function query<Row>(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<Row[]> {
    log.push({ sql, params });
    const route = routes.find(([opening]) => sql.startsWith(opening));
    return (route ? route[1](params) : { affectedRows: 1 }) as Row[];
  }
  const db = {
    query,
    ping: async () => undefined,
    close: async () => undefined,
    transaction: (work: (tx: Pick<Db, 'query'>) => Promise<unknown>) =>
      work({ query }),
  } as unknown as Db & Transactional;
  const wrote = (opening: string) =>
    log.filter((entry) => entry.sql.startsWith(opening));
  return { db, log, wrote };
}

/** The first condition that fails names the row; each condition has its own code. */
function expectedCode(held: boolean[]): string {
  const codes = [
    'RETURN_NOT_PREPARED_REJECT',
    'UNAUTHORIZED_CONFIRMER_REJECT',
    'DUAL_CONTROL_VIOLATION_REJECT',
    'INVALID_REFUND_AMOUNT_REJECT',
  ];
  const failed = held.findIndex((holds) => !holds);
  return failed === -1 ? 'REFUND_CONFIRMED_EXECUTE' : codes[failed];
}

describe('T1.2 · DualControlRefundConfirmationGate(P, C, D, M), the 16 rows', () => {
  const rows = Array.from({ length: 16 }, (_unused, index) => {
    const [prepared, authorized, different, amountOk] = [3, 2, 1, 0].map(
      (shift) => ((index >> shift) & 1) === 0
    );
    const code = expectedCode([prepared, authorized, different, amountOk]);
    return {
      label: [prepared, authorized, different, amountOk]
        .map((bit) => (bit ? '⊤' : '⊥'))
        .join(''),
      inputs: { prepared, authorized, samePerson: !different, amountOk },
      code,
    };
  });

  it.each(rows)('$label → $code', ({ inputs, code }) => {
    expect(decideConfirmation(inputs)).toBe(code);
  });

  it('executes in exactly one row', () => {
    expect(
      rows.filter((row) => row.code === 'REFUND_CONFIRMED_EXECUTE')
    ).toHaveLength(1);
  });
});

describe('RETURN_REFUSALS', () => {
  it('gives every refusal an HTTP status and a title', () => {
    for (const [status, title] of Object.values(RETURN_REFUSALS)) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(title).not.toBe('');
    }
  });
});

describe('requestReturn (T1.1 on every line)', () => {
  const ask = (
    s: Scenario,
    items: { sku: string; quantity: number }[],
    userId = 'buyer-1',
    comment?: string,
    reason: 'DEFECT' | 'CHANGED_MIND' = 'DEFECT'
  ) => {
    const harness = fakeDb(s);
    return {
      harness,
      result: requestReturn(
        harness.db,
        {
          orderNumber: 'YEK-2026-ABCD1234',
          userId,
          request: { items, reason, comment },
          now: NOW,
        },
        ACTOR
      ),
    };
  };

  it('creates the request with its lines and audits it', async () => {
    const { harness, result } = ask(scenario(), [{ sku: 'TENT', quantity: 2 }]);
    await expect(result).resolves.toMatchObject({
      id: 5,
      orderNumber: 'YEK-2026-ABCD1234',
      status: 'REQUESTED',
      reason: 'DEFECT',
      items: [{ sku: 'TENT', quantity: 1 }],
      refundMxnCents: null,
      restock: null,
      preparedAt: null,
      confirmedAt: null,
    });
    expect(harness.wrote('INSERT INTO order_returns')[0].params).toEqual([
      7,
      CENTRE,
      'DEFECT',
      null,
      'buyer-1',
    ]);
    expect(harness.wrote('INSERT INTO order_return_items')[0].params).toEqual([
      [[5, 11, 2]],
    ]);
    expect(harness.wrote('INSERT INTO audit_log')[0].params).toContain(
      'RETURN_REQUESTED'
    );
  });

  it('keeps a comment and turns an empty one into nothing', async () => {
    const withComment = ask(
      scenario(),
      [{ sku: 'TENT', quantity: 1 }],
      'buyer-1',
      'Se rompió'
    );
    await withComment.result;
    expect(
      withComment.harness.wrote('INSERT INTO order_returns')[0].params[3]
    ).toBe('Se rompió');
    const empty = ask(
      scenario(),
      [{ sku: 'TENT', quantity: 1 }],
      'buyer-1',
      ''
    );
    await empty.result;
    expect(
      empty.harness.wrote('INSERT INTO order_returns')[0].params[3]
    ).toBeNull();
  });

  it('counts the units already asked for: 2 bought, 1 returned, 2 asked is refused', async () => {
    const s = scenario({
      lines: [
        { id: 11, sku: 'TENT', quantity: 2, allows_return: 1, returned: '1' },
      ],
    });
    await expect(ask(s, [{ sku: 'TENT', quantity: 2 }]).result).resolves.toBe(
      'INVALID_QUANTITY_REJECT'
    );
    await expect(
      ask(s, [{ sku: 'TENT', quantity: 1 }]).result
    ).resolves.toMatchObject({
      status: 'REQUESTED',
    });
  });

  it.each([
    ['an order that does not exist', { order: null }, 'ORDER_NOT_FOUND'],
    [
      'an order that is not delivered',
      {
        order: { id: 7, user_id: 'buyer-1', status_id: 8, delivered_at: null },
      },
      'ORDER_NOT_DELIVERED_REJECT',
    ],
    [
      'an order whose window of 30 days is over',
      {
        order: {
          id: 7,
          user_id: 'buyer-1',
          status_id: 9,
          delivered_at: new Date('2026-09-01T00:00:00.000Z'),
        },
      },
      'WINDOW_EXPIRED_REJECT',
    ],
  ])('refuses %s', async (_name, over, code) => {
    await expect(
      ask(scenario(over as Partial<Scenario>), [{ sku: 'TENT', quantity: 1 }])
        .result
    ).resolves.toBe(code);
  });

  it('refuses another buyer’s order and a guest purchase with DATA_DOMAIN_FORBIDDEN, even for an unknown SKU', async () => {
    await expect(
      ask(scenario(), [{ sku: 'TENT', quantity: 1 }], 'someone-else').result
    ).resolves.toBe('DATA_DOMAIN_FORBIDDEN');
    await expect(
      ask(scenario(), [{ sku: 'NOPE', quantity: 1 }], 'someone-else').result
    ).resolves.toBe('DATA_DOMAIN_FORBIDDEN');
    await expect(
      ask(
        scenario({
          order: {
            id: 7,
            user_id: null,
            status_id: 9,
            delivered_at: DELIVERED,
          },
        }),
        [{ sku: 'TENT', quantity: 1 }]
      ).result
    ).resolves.toBe('DATA_DOMAIN_FORBIDDEN');
  });

  /** The buyer changed their mind about these lines. */
  const regret = (s: Scenario, items: { sku: string; quantity: number }[]) =>
    ask(s, items, 'buyer-1', undefined, 'CHANGED_MIND');

  it.each([
    ['online, the last business day', 'online', '2026-11-13', true],
    ['online, one business day late', 'online', '2026-11-12', false],
    ['at the counter, the same day', 'pos', '2026-11-23', false],
  ])(
    'takes a final sale back for a change of mind %s (%s): FC 142 T1.1 O, V',
    async (_case, channel, delivered, taken) => {
      // From the 13th: 17, 18, 19, 20 and 23, since the 16th is a holiday.
      const s = scenario();
      s.order = {
        ...s.order,
        channel,
        delivered_at: new Date(`${delivered}T15:00:00.000Z`),
      };
      const answer = await regret(s, [{ sku: 'LAMP', quantity: 1 }]).result;
      expect(answer).toEqual(
        taken
          ? expect.objectContaining({ id: 5 })
          : 'PRODUCT_NON_RETURNABLE_REJECT'
      );
    }
  );

  it('takes a defective final sale back online once the business days are over (FC 142 T1.1 L)', async () => {
    await expect(
      ask(scenario(), [{ sku: 'LAMP', quantity: 1 }]).result
    ).resolves.toMatchObject({ id: 5 });
  });

  it('refuses an SKU the order lacks and a line asked twice', async () => {
    await expect(
      ask(scenario(), [{ sku: 'NOPE', quantity: 1 }]).result
    ).resolves.toBe('RETURN_PAYLOAD_INVALID');
    await expect(
      ask(scenario(), [
        { sku: 'TENT', quantity: 1 },
        { sku: 'TENT', quantity: 1 },
      ]).result
    ).resolves.toBe('RETURN_PAYLOAD_INVALID');
  });

  it('refuses the whole request when one line fails, and writes nothing', async () => {
    const { harness, result } = regret(scenario(), [
      { sku: 'TENT', quantity: 1 },
      { sku: 'LAMP', quantity: 1 },
    ]);
    await expect(result).resolves.toBe('PRODUCT_NON_RETURNABLE_REJECT');
    expect(harness.wrote('INSERT')).toEqual([]);
  });
});

describe('listBuyerReturns (FC 134 T1.1)', () => {
  it('reads one page of the buyer with its lines in one more query, and continues by cursor', async () => {
    const { db, log } = fakeDb(
      scenario({
        rows: [
          {
            ...VIEW_ROW,
            id: 6,
            status: 'REFUNDED',
            refund_mxn_cents: '35000',
            confirmed_at: NOW,
          },
          { ...VIEW_ROW, id: 5, comment: 'No cierra' },
          { ...VIEW_ROW, id: 4 },
        ],
      })
    );
    const page = await listBuyerReturns(db, {
      userId: 'buyer-1',
      status: null,
      limit: 2,
      cursor: { t: NOW.toISOString(), i: 9 },
    });
    expect(page.items).toEqual([
      {
        id: 6,
        orderNumber: 'YEK-2026-ABCD1234',
        status: 'REFUNDED',
        reason: 'DEFECT',
        comment: null,
        items: [{ sku: 'LAMP', quantity: 1 }],
        refundMxnCents: 35000,
        createdAt: NOW.toISOString(),
        confirmedAt: NOW.toISOString(),
      },
      {
        id: 5,
        orderNumber: 'YEK-2026-ABCD1234',
        status: 'REQUESTED',
        reason: 'DEFECT',
        comment: 'No cierra',
        items: [{ sku: 'TENT', quantity: 1 }],
        refundMxnCents: null,
        createdAt: NOW.toISOString(),
        confirmedAt: null,
      },
    ]);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).not.toBeNull();
    expect(log).toHaveLength(2);
    expect(log[0].params).toEqual(['buyer-1', null, null, NOW, NOW, NOW, 9, 3]);
    expect(log[1].params).toEqual([[6, 5]]);
  });

  it('asks for no lines when the buyer has no requests', async () => {
    const { db, log } = fakeDb(scenario({ rows: [] }));
    const page = await listBuyerReturns(db, {
      userId: 'buyer-1',
      status: 'PREPARED',
      limit: 20,
      cursor: null,
    });
    expect(page).toMatchObject({ items: [], hasMore: false, nextCursor: null });
    expect(log).toHaveLength(1);
  });
});

describe('listReturns', () => {
  it('suggests what the units cost once the order’s coupon is prorated, and nothing without one (FC 085 T2.8)', async () => {
    const { db } = fakeDb(
      scenario({
        rows: [
          // 10 % off 220 000: the order paid 198 000; the tent's share is 185 000 × 198/220.
          {
            ...VIEW_ROW,
            id: 5,
            items_total_mxn_cents: '198000',
            discount_mxn_cents: '22000',
          },
          {
            ...VIEW_ROW,
            id: 6,
            items_total_mxn_cents: 35000,
            discount_mxn_cents: 0,
          },
        ],
      })
    );
    const board = await listReturns(db, {
      locationIds: [CENTRE],
      status: null,
      includeBlocked: false,
      channel: null,
      limit: 50,
      cursor: null,
    });
    expect(board.items.map((item) => item.suggestedNetMxnCents)).toEqual([
      166500,
      null,
    ]);
  });

  /** What one request of the tent is suggested, given what its sale kept. */
  const suggested = async (copies: Record<string, unknown>) => {
    const { db, log } = fakeDb(
      scenario({
        rows: [
          {
            ...VIEW_ROW,
            id: 5,
            items_total_mxn_cents: '198000',
            discount_mxn_cents: '22000',
          },
        ],
        copies,
      })
    );
    const board = await listReturns(db, {
      locationIds: [CENTRE],
      status: null,
      includeBlocked: false,
      channel: null,
      limit: 50,
      cursor: null,
    });
    return { net: board.items[0].suggestedNetMxnCents, log };
  };

  it('takes off the discount the line itself took, all or none, not a share of the order (FC 113 T2.4)', async () => {
    const all = await suggested({
      quantity: 2,
      item_discount_mxn_cents: '22000',
    });
    expect(all.net).toBe(370000 - 22000);
    expect(
      (await suggested({ quantity: 2, item_discount_mxn_cents: 0 })).net
    ).toBe(370000);
    const lines = all.log.find(({ sql }) =>
      sql.startsWith('SELECT ri.return_id')
    );
    expect(lines?.sql).toContain("rp.status <> 'REJECTED'");
    expect(lines?.sql).toContain('x.return_id < ri.return_id');
  });

  it('returned one by one, the units give back the discount to the cent: 9 units with 4 cents (FC 113 T2.4)', async () => {
    const parts = await Promise.all(
      Array.from({ length: 9 }, async (_unused, prior) => {
        const { net } = await suggested({
          quantity: 1,
          unit_price_mxn_cents: 1000,
          sold_quantity: '9',
          item_discount_mxn_cents: 4,
          prior_quantity: String(prior),
        });
        return 1000 - Number(net);
      })
    );
    expect(Math.min(...parts)).toBeGreaterThanOrEqual(0);
    expect(parts.reduce((sum, part) => sum + part, 0)).toBe(4);
  });

  it('names who took the money of each order, and nothing when no processor did (FC 109 T1.2)', async () => {
    const { db } = fakeDb(
      scenario({
        rows: [
          { ...VIEW_ROW, id: 5, processor_code: 'STRIPE' },
          { ...VIEW_ROW, id: 6, processor_code: null },
        ],
      })
    );
    const board = await listReturns(db, {
      locationIds: [CENTRE],
      status: null,
      includeBlocked: false,
      channel: null,
      limit: 50,
      cursor: null,
    });
    expect(board.items[0].processor).toBe('STRIPE');
    expect(board.items[1]).not.toHaveProperty('processor');
  });

  it('lists the requests with their lines, a page at a time', async () => {
    const { db, log } = fakeDb(
      scenario({
        rows: [
          {
            ...VIEW_ROW,
            id: 5,
            status: 'PREPARED',
            refund_mxn_cents: '45000',
            restock: 1,
            prepared_at: NOW,
          },
          {
            ...VIEW_ROW,
            id: 6,
            comment: 'nota',
            restock: 0,
            confirmed_at: NOW,
          },
        ],
      })
    );
    const board = await listReturns(db, {
      locationIds: [CENTRE],
      status: 'PREPARED',
      includeBlocked: false,
      channel: null,
      limit: 50,
      cursor: null,
    });
    expect(board).toMatchObject({
      nextCursor: null,
      hasMore: false,
      limit: 50,
    });
    expect(board.items.map((item) => [item.id, item.items])).toEqual([
      [5, [{ sku: 'TENT', quantity: 1 }]],
      [6, [{ sku: 'LAMP', quantity: 1 }]],
    ]);
    expect(board.items[0]).toMatchObject({
      refundMxnCents: 45000,
      restock: true,
      preparedAt: NOW.toISOString(),
    });
    expect(board.items[1]).toMatchObject({ comment: 'nota', restock: false });
    expect(log[0].params).toEqual([
      [CENTRE],
      [CENTRE],
      'PREPARED',
      'PREPARED',
      null,
      null,
      0,
      null,
      null,
      null,
      null,
      51,
    ]);
  });

  it('hands back where to go on when one more request came, and asks after it with the cursor (FC 084 T2.6)', async () => {
    const rows = [5, 6, 7].map((id) => ({ ...VIEW_ROW, id }));
    const { db, log } = fakeDb(scenario({ rows }));
    const board = await listReturns(db, {
      locationIds: [CENTRE],
      status: null,
      includeBlocked: false,
      channel: null,
      limit: 2,
      cursor: null,
    });
    expect(board.items.map((item) => item.id)).toEqual([5, 6]);
    expect(board.hasMore).toBe(true);
    expect(
      JSON.parse(
        Buffer.from(board.nextCursor as string, 'base64url').toString()
      )
    ).toEqual({ t: NOW.toISOString(), i: 6 });
    await listReturns(db, {
      locationIds: [CENTRE],
      status: null,
      includeBlocked: false,
      channel: null,
      limit: 2,
      cursor: { t: NOW.toISOString(), i: 6 },
    });
    const lists = log.filter(
      (entry) =>
        entry.sql.startsWith('SELECT r.id, o.order_number') &&
        entry.params.length > 1
    );
    expect(lists[1].params.slice(-5)).toEqual([NOW, NOW, NOW, 6, 3]);
  });

  it('answers an empty board without asking for lines', async () => {
    const { db, log } = fakeDb(scenario({ rows: [] }));
    await expect(
      listReturns(db, {
        locationIds: [CENTRE],
        status: null,
        includeBlocked: false,
        channel: null,
        limit: 50,
        cursor: null,
      })
    ).resolves.toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
      limit: 50,
    });
    expect(
      log.some((entry) => entry.sql.startsWith('SELECT ri.return_id'))
    ).toBe(false);
  });
});

describe('prepareReturn (T2.2 balance)', () => {
  const prepare = (
    s: Scenario,
    refundMxnCents = 45000,
    restock = true,
    processorRefundedCents = 0
  ) => {
    const harness = fakeDb(s);
    return {
      harness,
      result: prepareReturn(
        harness.db,
        5,
        { refundMxnCents, restock, processorRefundedCents },
        ACTOR,
        NOW
      ),
    };
  };

  it('sets the amount, the restock decision and the preparer, and audits it', async () => {
    const { harness, result } = prepare(scenario());
    await expect(result).resolves.toMatchObject({ id: 5 });
    expect(
      harness.wrote("UPDATE order_returns SET status = 'PREPARED'")[0].params
    ).toEqual([45000, 1, 'user-1', NOW, 5]);
    expect(harness.wrote('INSERT INTO audit_log')[0].params).toContain(
      'RETURN_PREPARED'
    );
  });

  it('records that the units are not coming back to the shelf', async () => {
    const { harness, result } = prepare(scenario(), 45000, false);
    await result;
    expect(
      harness.wrote("UPDATE order_returns SET status = 'PREPARED'")[0].params[1]
    ).toBe(0);
  });

  it.each([
    [true, true, false],
    [true, false, true],
    [false, true, true],
    [false, false, true],
  ])(
    'restock=%s with a final sale=%s is prepared: %s (FC 142 T1.2)',
    async (restock, finalSale, prepared) => {
      const { harness, result } = prepare(
        scenario({ finalSale }),
        45000,
        restock
      );
      expect(await result).toEqual(
        prepared
          ? expect.objectContaining({ id: 5 })
          : 'FINAL_SALE_RESTOCK_FORBIDDEN'
      );
      expect(harness.wrote('UPDATE order_returns')).toHaveLength(
        prepared ? 1 : 0
      );
    }
  );

  it('tells the board that a final sale cannot go back to the shelf, and says nothing otherwise (FC 142 T1.2)', async () => {
    const locked = await prepare(
      scenario({ copies: { allows_return: '0' } }),
      45000,
      false
    ).result;
    expect(locked).toMatchObject({ restockForbidden: true });
    expect(await prepare(scenario()).result).not.toHaveProperty(
      'restockForbidden'
    );
  });

  it('accepts exactly what is left of the order and refuses one cent more', async () => {
    const s = scenario({ committed: 155000 });
    await expect(prepare(s, 45000).result).resolves.toMatchObject({ id: 5 });
    await expect(prepare(s, 45001).result).resolves.toBe(
      'INVALID_REFUND_AMOUNT_REJECT'
    );
  });

  it('counts what the processor refunded outside the store (T2.2): the part no request of ours explains', async () => {
    const s = scenario({ ours: 30000 });
    // The processor says 130 000 are refunded; 30 000 are our requests, so 100 000 are outside.
    await expect(
      prepare(s, 100000, true, 130000).result
    ).resolves.toMatchObject({
      status: 'REQUESTED',
    });
    await expect(prepare(s, 100001, true, 130000).result).resolves.toBe(
      'INVALID_REFUND_AMOUNT_REJECT'
    );
  });

  it('never counts less than nothing when the requests here refunded more than the processor reports', async () => {
    const s = scenario({ ours: 90000 });
    await expect(prepare(s, 200000, true, 50000).result).resolves.toMatchObject(
      {
        status: 'REQUESTED',
      }
    );
  });

  it('refuses a request that does not exist and one that is not waiting to be prepared', async () => {
    await expect(prepare(scenario({ prep: null })).result).resolves.toBe(
      'RETURN_NOT_FOUND'
    );
    await expect(
      prepare(
        scenario({
          prep: { order_id: 7, status: 'PREPARED', total_mxn_cents: 200000 },
        })
      ).result
    ).resolves.toBe('RETURN_STATUS_CONFLICT');
  });
});

describe('confirmReturn (T1.2, T2.1, T2.2, T2.3, T2.4)', () => {
  const BEGIN = {
    order_id: 7,
    order_number: 'YEK-2026-ABCD1234',
    status: 'PREPARED',
    prepared_by: 'user-1',
    refund_mxn_cents: 45000,
    total_mxn_cents: '200000',
    payment_resource_id: 'cs_test_1',
    method_code: 'CARD',
    processor_code: 'STRIPE',
  };
  const CONFIRMER: {
    userId: string;
    canConfirm: boolean;
    manualReference: string | null;
  } = {
    userId: 'user-2',
    canConfirm: true,
    manualReference: null,
  };

  function stripe(createRefund?: PaymentProcessorPort['createRefund']) {
    return { createRefund } as unknown as PaymentProcessorPort;
  }

  function run(
    over: Partial<Scenario>,
    processors: Parameters<typeof confirmReturn>[0]['processors'],
    confirmer = CONFIRMER
  ) {
    const harness = fakeDb(scenario({ begin: BEGIN, ...over }));
    return {
      harness,
      result: confirmReturn(
        { db: harness.db, processors, now: () => NOW },
        5,
        confirmer,
        '203.0.113.9'
      ),
    };
  }

  it('records the intent, asks Stripe once with the key of the request, then closes: stock back, notice queued', async () => {
    const createRefund = vi.fn(async () => ({ refundId: 're_1' }));
    const { harness, result } = run({}, { STRIPE: stripe(createRefund) });
    const answer = await result;
    expect(answer.status).toBe(200);
    expect(createRefund).toHaveBeenCalledOnce();
    expect(createRefund).toHaveBeenCalledWith({
      paymentResourceId: 'cs_test_1',
      amountMxnCents: 45000,
      idempotencyKey: 'yekora-return-5',
    });
    const order = harness.log.map((entry) => entry.sql);
    const intent = order.findIndex((sql) =>
      sql.startsWith("UPDATE order_returns SET status = 'REFUNDING'")
    );
    const closed = order.findIndex((sql) =>
      sql.startsWith("UPDATE order_returns SET status = 'REFUNDED'")
    );
    expect(intent).toBeGreaterThan(-1);
    expect(closed).toBeGreaterThan(intent);
    expect(
      harness.wrote("UPDATE order_returns SET status = 'REFUNDING'")[0].params
    ).toEqual(['user-2', NOW, 5]);
    expect(
      harness.wrote("UPDATE order_returns SET status = 'REFUNDED'")[0].params
    ).toEqual(['re_1', null, null, 5]);
    expect(harness.wrote('UPDATE location_stock ls')[0].params).toEqual([5]);
    expect(harness.wrote('INSERT INTO outbox_events')[0].params[0]).toBe(
      'RETURN_REFUNDED'
    );
    expect(
      JSON.parse(
        String(harness.wrote('INSERT INTO outbox_events')[0].params[1])
      )
    ).toEqual({
      orderId: 7,
      refundMxnCents: 45000,
    });
    // A partial refund leaves the order as it is.
    expect(harness.wrote('UPDATE orders SET status_id')).toEqual([]);
  });

  it('moves the order to REFUNDED when the refunds add up to its total (T2.2)', async () => {
    const createRefund = vi.fn(async () => ({ refundId: 're_2' }));
    const { harness } = run(
      { begin: { ...BEGIN, refund_mxn_cents: 45000 }, committed: 155000 },
      { STRIPE: stripe(createRefund) }
    );
    const answer = await confirmReturnAgain(harness, createRefund);
    expect(answer.status).toBe(200);
    expect(harness.wrote('UPDATE orders SET status_id')[0].params).toEqual([
      5, 7,
    ]);
  });

  async function confirmReturnAgain(
    harness: ReturnType<typeof fakeDb>,
    createRefund: PaymentProcessorPort['createRefund']
  ) {
    return confirmReturn(
      {
        db: harness.db,
        processors: { STRIPE: stripe(createRefund) },
        now: () => NOW,
      },
      5,
      CONFIRMER,
      null
    );
  }

  it('leaves an order that is not in a paid status alone, even when the refunds add up', async () => {
    const createRefund = vi.fn(async () => ({ refundId: 're_3' }));
    const { harness, result } = run(
      {
        committed: 155000,
        orderNow: { status_id: 5, total_mxn_cents: '200000' },
      },
      { STRIPE: stripe(createRefund) }
    );
    await result;
    expect(harness.wrote('UPDATE orders SET status_id')).toEqual([]);
  });

  it('does not touch the stock when the operator said the units are not coming back', async () => {
    const createRefund = vi.fn(async () => ({ refundId: 're_4' }));
    const { harness, result } = run(
      { fin: { status: 'REFUNDING', restock: 0 } },
      { STRIPE: stripe(createRefund) }
    );
    await result;
    expect(harness.wrote('UPDATE location_stock ls')).toEqual([]);
  });

  it('retries a request that stayed REFUNDING: the same key reaches the processor again', async () => {
    const createRefund = vi.fn(async () => ({ refundId: 're_5' }));
    const { result } = run(
      { begin: { ...BEGIN, status: 'REFUNDING' } },
      { STRIPE: stripe(createRefund) }
    );
    await expect(result).resolves.toMatchObject({ status: 200 });
    expect(createRefund).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'yekora-return-5' })
    );
  });

  describe('what the processor refunded outside the store counts (T2.2)', () => {
    const withTotal = (refunded: number) =>
      ({
        fetchRefundedTotal: vi.fn(async () => refunded),
        createRefund: vi.fn(async () => ({ refundId: 're_out' })),
      }) as unknown as PaymentProcessorPort;

    it('refuses when the refund, with what was refunded in the dashboard, would pass the total', async () => {
      const processor = withTotal(160000);
      const { harness, result } = run({}, { STRIPE: processor });
      const answer = await result;
      expect(answer.status).toBe(409);
      expect(answer.body).toMatchObject({
        detail: 'INVALID_REFUND_AMOUNT_REJECT',
      });
      expect(processor.createRefund).not.toHaveBeenCalled();
      expect(
        harness.wrote("UPDATE order_returns SET status = 'REFUNDING'")
      ).toEqual([]);
    });

    it('accepts it when it fits exactly in what is left', async () => {
      const processor = withTotal(155000);
      const { result } = run({}, { STRIPE: processor });
      await expect(result).resolves.toMatchObject({ status: 200 });
      expect(processor.createRefund).toHaveBeenCalledOnce();
    });

    it('does not count it again on the retry of a request that stayed REFUNDING: its own refund is already there', async () => {
      const processor = withTotal(200000);
      const { result } = run(
        { begin: { ...BEGIN, status: 'REFUNDING' } },
        { STRIPE: processor }
      );
      await expect(result).resolves.toMatchObject({ status: 200 });
    });

    it('settles the order when the processor says everything went back, though the requests alone do not add up', async () => {
      const processor = {
        fetchRefundedTotal: vi
          .fn<() => Promise<number>>()
          .mockResolvedValueOnce(155000)
          .mockResolvedValueOnce(200000),
        createRefund: vi.fn(async () => ({ refundId: 're_rest' })),
      } as unknown as PaymentProcessorPort;
      const { harness, result } = run({}, { STRIPE: processor });
      await expect(result).resolves.toMatchObject({ status: 200 });
      expect(harness.wrote('UPDATE orders SET status_id')[0].params).toEqual([
        5, 7,
      ]);
    });

    it('closes with the requests alone when the processor cannot answer once the money moved', async () => {
      const processor = {
        fetchRefundedTotal: vi
          .fn<() => Promise<number>>()
          .mockResolvedValueOnce(155000)
          .mockRejectedValueOnce(new PaymentProcessorError('Stripe: 500', 500)),
        createRefund: vi.fn(async () => ({ refundId: 're_late' })),
      } as unknown as PaymentProcessorPort;
      const { harness, result } = run({}, { STRIPE: processor });
      await expect(result).resolves.toMatchObject({ status: 200 });
      expect(
        harness.wrote("UPDATE order_returns SET status = 'REFUNDED'")
      ).toHaveLength(1);
      expect(harness.wrote('UPDATE orders SET status_id')).toEqual([]);
    });

    it('answers 503, changes nothing and leaves a trail when Stripe cannot be asked how much is refunded (FC 109)', async () => {
      const processor = {
        fetchRefundedTotal: vi.fn(async () => {
          throw stripeFailure(500, 'api_error');
        }),
        createRefund: vi.fn(),
      } as unknown as PaymentProcessorPort;
      const { harness, result } = run({}, { STRIPE: processor });
      const answer = await result;
      expect(answer.status).toBe(503);
      expect(answer.body).toEqual({
        type: 'about:blank',
        title: 'The processor cannot refund now',
        status: 503,
        detail: 'REFUND_PROCESSOR_UNAVAILABLE',
        processorError: {
          httpStatus: 500,
          type: 'api_error',
          code: null,
          param: null,
          step: 'fetch_refunded_total',
        },
      });
      expect(harness.wrote('UPDATE')).toEqual([]);
      const trail = harness.wrote('INSERT INTO audit_log');
      expect(trail).toHaveLength(1);
      expect(trail[0].params).toContain('RETURN_REFUND_FAILED');
      expect(JSON.parse(trail[0].params[5] as string)).toEqual({
        step: 'fetch_refunded_total',
        refusal: 'REFUND_PROCESSOR_UNAVAILABLE',
        httpStatus: 500,
        stripeType: 'api_error',
        stripeError: null,
        stripeParam: null,
      });
    });
  });

  it('answers an already refunded request as it is, without asking the processor again', async () => {
    const createRefund = vi.fn();
    const { harness, result } = run(
      { begin: { ...BEGIN, status: 'REFUNDED' } },
      { STRIPE: stripe(createRefund) }
    );
    await expect(result).resolves.toMatchObject({ status: 200 });
    expect(createRefund).not.toHaveBeenCalled();
    expect(harness.wrote('UPDATE')).toEqual([]);
  });

  it('does not close a request that another confirmation already closed', async () => {
    const createRefund = vi.fn(async () => ({ refundId: 're_6' }));
    const { harness, result } = run(
      { fin: { status: 'REFUNDED', restock: 1 } },
      { STRIPE: stripe(createRefund) }
    );
    await expect(result).resolves.toMatchObject({ status: 200 });
    expect(
      harness.wrote("UPDATE order_returns SET status = 'REFUNDED'")
    ).toEqual([]);
    expect(harness.wrote('INSERT INTO outbox_events')).toEqual([]);
  });

  it.each([
    ['does not exist', { begin: null }, CONFIRMER, 404, 'RETURN_NOT_FOUND'],
    [
      'was never prepared',
      { begin: { ...BEGIN, status: 'REQUESTED', refund_mxn_cents: null } },
      CONFIRMER,
      409,
      'RETURN_NOT_PREPARED_REJECT',
    ],
    [
      'is confirmed by someone without the permission',
      {},
      { ...CONFIRMER, canConfirm: false },
      403,
      'UNAUTHORIZED_CONFIRMER_REJECT',
    ],
    [
      'is confirmed by the person who prepared it (four eyes)',
      {},
      { ...CONFIRMER, userId: 'user-1' },
      403,
      'DUAL_CONTROL_VIOLATION_REJECT',
    ],
    [
      'would refund more than the order paid',
      { committed: 160000 },
      CONFIRMER,
      409,
      'INVALID_REFUND_AMOUNT_REJECT',
    ],
  ])(
    'refuses a request that %s and calls nobody',
    async (_name, over, confirmer, status, code) => {
      const createRefund = vi.fn();
      const { harness, result } = run(
        over as Partial<Scenario>,
        { STRIPE: stripe(createRefund) },
        confirmer
      );
      const answer = await result;
      expect(answer.status).toBe(status);
      expect(answer.body).toMatchObject({ detail: code });
      expect(createRefund).not.toHaveBeenCalled();
      expect(
        harness.wrote("UPDATE order_returns SET status = 'REFUNDING'")
      ).toEqual([]);
    }
  );

  it.each([
    ['Stripe is not configured', {}],
    ['the adapter cannot refund', { STRIPE: stripe(undefined) }],
  ])(
    'answers 503 when %s, leaving the request REFUNDING',
    async (_name, processors) => {
      const { harness, result } = run({}, processors);
      const answer = await result;
      expect(answer.status).toBe(503);
      expect(answer.body).toMatchObject({
        detail: 'REFUND_PROCESSOR_UNAVAILABLE',
      });
      expect(
        harness.wrote("UPDATE order_returns SET status = 'REFUNDING'")
      ).toHaveLength(1);
      expect(
        harness.wrote("UPDATE order_returns SET status = 'REFUNDED'")
      ).toEqual([]);
    }
  );

  it('answers 503 when the order has no payment to refund', async () => {
    const { result } = run(
      { begin: { ...BEGIN, payment_resource_id: null } },
      { STRIPE: stripe(vi.fn()) }
    );
    expect((await result).status).toBe(503);
  });

  it.each([
    [
      'refuses the refund',
      stripeFailure(402, 'card_error', 'charge_disputed'),
      502,
      'REFUND_PROCESSOR_ERROR',
    ],
    [
      'refuses the key (a restricted key without the permission)',
      stripeFailure(403, 'invalid_request_error'),
      502,
      'REFUND_PROCESSOR_PERMISSION_DENIED',
    ],
    [
      'does not answer in time',
      stripeFailure(null, 'network_error', 'timeout'),
      503,
      'REFUND_PROCESSOR_UNAVAILABLE',
    ],
    [
      'fails without saying anything (an error with no detail)',
      new PaymentProcessorError('Stripe: the session has no payment'),
      503,
      'REFUND_PROCESSOR_UNAVAILABLE',
    ],
  ])(
    'answers by T1.1 when Stripe %s, and the request stays REFUNDING to be retried (FC 109)',
    async (_name, failure, status, code) => {
      const createRefund = vi.fn(async () => {
        throw failure;
      });
      const { harness, result } = run({}, { STRIPE: stripe(createRefund) });
      const answer = await result;
      expect(answer.status).toBe(status);
      expect(answer.body).toMatchObject({
        detail: code,
        processorError: {
          httpStatus: failure.detail?.httpStatus ?? null,
          type: failure.detail?.type ?? null,
          code: failure.detail?.code ?? null,
          step: 'create_refund',
        },
      });
      expect(
        harness.wrote("UPDATE order_returns SET status = 'REFUNDED'")
      ).toEqual([]);
      const trail = harness.wrote('INSERT INTO audit_log');
      expect(trail.at(-1)?.params).toContain('RETURN_REFUND_FAILED');
    }
  );

  it('does not hide an error that is not the processor’s', async () => {
    const createRefund = vi.fn(async () => {
      throw new TypeError('boom');
    });
    const { result } = run({}, { STRIPE: stripe(createRefund) });
    await expect(result).rejects.toThrow('boom');
  });

  describe('Mercado Pago refunds are made by hand', () => {
    const MP = { ...BEGIN, processor_code: 'MERCADO_PAGO' };

    it('asks for the reference of the dispersion before recording any intent', async () => {
      const { harness, result } = run({ begin: MP }, {});
      const answer = await result;
      expect(answer.status).toBe(400);
      expect(answer.body).toMatchObject({
        detail: 'MANUAL_REFERENCE_REQUIRED',
      });
      expect(
        harness.wrote("UPDATE order_returns SET status = 'REFUNDING'")
      ).toEqual([]);
    });

    it('closes with the reference and no call to any processor', async () => {
      const createRefund = vi.fn();
      const { harness, result } = run(
        { begin: MP },
        { STRIPE: stripe(createRefund) },
        { ...CONFIRMER, manualReference: 'SPEI-778' }
      );
      await expect(result).resolves.toMatchObject({ status: 200 });
      expect(createRefund).not.toHaveBeenCalled();
      expect(
        harness.wrote("UPDATE order_returns SET status = 'REFUNDED'")[0].params
      ).toEqual([null, 'SPEI-778', null, 5]);
    });
  });
});

describe('readProcessorRefunded (T2.2: the cap counts the processor too)', () => {
  const read = (
    s: Scenario,
    fetchRefundedTotal?: PaymentProcessorPort['fetchRefundedTotal']
  ) =>
    readProcessorRefunded(
      {
        db: fakeDb(s).db,
        processors: {
          STRIPE: { fetchRefundedTotal } as unknown as PaymentProcessorPort,
        },
      },
      5
    );

  it('asks Stripe how much of the payment of the order is refunded', async () => {
    const fetchRefundedTotal = vi.fn(async () => 125000);
    await expect(read(scenario(), fetchRefundedTotal)).resolves.toBe(125000);
    expect(fetchRefundedTotal).toHaveBeenCalledWith('cs_test_1');
  });

  it.each([
    ['a request that does not exist', { target: null }],
    [
      'an order with no payment',
      { target: { processor_code: 'STRIPE', payment_resource_id: null } },
    ],
    [
      'an order paid at Mercado Pago, whose refunds are made by hand',
      {
        target: { processor_code: 'MERCADO_PAGO', payment_resource_id: 'p_1' },
      },
    ],
  ])('counts nothing for %s, and asks nobody', async (_name, over) => {
    const fetchRefundedTotal = vi.fn(async () => 1);
    await expect(
      read(scenario(over as Partial<Scenario>), fetchRefundedTotal)
    ).resolves.toBe(0);
    expect(fetchRefundedTotal).not.toHaveBeenCalled();
  });

  it('counts nothing when the adapter cannot say', async () => {
    await expect(read(scenario(), undefined)).resolves.toBe(0);
  });

  it('refuses when Stripe does not answer, since the cap could not be checked, and lets other errors through', async () => {
    await expect(
      read(
        scenario(),
        vi.fn(async () => {
          throw stripeFailure(403, 'invalid_request_error');
        })
      )
    ).resolves.toEqual({
      code: 'REFUND_PROCESSOR_PERMISSION_DENIED',
      processorError: {
        httpStatus: 403,
        type: 'invalid_request_error',
        code: null,
        param: null,
        step: 'fetch_refunded_total',
      },
    });
    await expect(
      read(
        scenario(),
        vi.fn(async () => {
          throw new TypeError('boom');
        })
      )
    ).rejects.toThrow('boom');
  });
});

describe('isReturnRefund (link with the webhook of FC 069)', () => {
  const check = async (known: number, inFlight: number, ids: string[]) => {
    const { db, log } = fakeDb(scenario({ counts: { known, inFlight } }));
    return { linked: await isReturnRefund(db, 7, ids), log };
  };

  it('is false, without asking, for a charge that lists no refund', async () => {
    const { linked, log } = await check(0, 1, []);
    expect(linked).toBe(false);
    expect(log).toEqual([]);
  });

  it.each([
    ['every refund is recorded in a request', 2, 0, ['re_1', 're_2'], true],
    [
      'one is not recorded yet and one request is in flight',
      1,
      1,
      ['re_1', 're_2'],
      true,
    ],
    [
      'one is not recorded and no request is in flight',
      1,
      0,
      ['re_1', 're_2'],
      false,
    ],
    [
      'two are unknown and one request is in flight',
      0,
      1,
      ['re_1', 're_2'],
      false,
    ],
  ])('when %s: %s', async (_name, known, inFlight, ids, expected) => {
    expect((await check(known, inFlight, ids)).linked).toBe(expected);
  });

  it('searches the refund ids as one list', async () => {
    const { log } = await check(1, 0, ['re_1']);
    expect(log[0].params).toEqual([7, ['re_1']]);
  });
});

describe('returns of the counter (FC 076 F3, T0.5, T2.6)', () => {
  const POS_BEGIN = {
    order_id: 7,
    order_number: 'YEK-2026-ABCD1234',
    status: 'PREPARED',
    prepared_by: 'user-1',
    refund_mxn_cents: 45000,
    total_mxn_cents: 200000,
    payment_resource_id: 'pos:YEK-2026-ABCD1234',
    method_code: 'POS_CASH',
    processor_code: 'LOCAL',
  };
  const TERMINAL_BEGIN = {
    ...POS_BEGIN,
    refund_mxn_cents: 200000,
    method_code: 'POS_CARD_MANUAL',
  };
  const ask = (
    order: Record<string, unknown>,
    items = [{ sku: 'TENT', quantity: 1 }],
    reason: 'DEFECT' | 'NOT_AS_DESCRIBED' | 'CHANGED_MIND' = 'DEFECT',
    lines = scenario().lines
  ) => {
    const harness = fakeDb(scenario({ order, lines }));
    return {
      harness,
      result: requestReturn(
        harness.db,
        {
          orderNumber: 'YEK-2026-ABCD1234',
          userId: 'staff-1',
          request: { items, reason },
          now: NOW,
          counterLocationId: CENTRE,
        },
        ACTOR
      ),
    };
  };
  const sale = {
    id: 7,
    user_id: null,
    status_id: 9,
    delivered_at: DELIVERED,
    channel: 'pos',
  };

  it('receives in this store a sale of any store, asked for by its staff (FC 131)', async () => {
    for (const location_id of [CENTRE, NORTH]) {
      const asked = ask({ ...sale, location_id });
      await expect(asked.result).resolves.toMatchObject({ id: 5 });
      expect(
        asked.harness.wrote('INSERT INTO order_returns')[0].params
      ).toEqual([7, CENTRE, 'DEFECT', null, 'staff-1']);
    }
  });

  it('receives nothing in a store switched off since it was chosen (FC 131 C2)', async () => {
    const harness = fakeDb(scenario({ order: sale, off: [CENTRE] }));
    await expect(
      requestReturn(
        harness.db,
        {
          orderNumber: 'YEK-2026-ABCD1234',
          userId: 'staff-1',
          request: {
            items: [{ sku: 'TENT', quantity: 1 }],
            reason: 'DEFECT',
          },
          now: NOW,
          counterLocationId: CENTRE,
        },
        ACTOR
      )
    ).resolves.toBe('LOCATION_NOT_FOUND');
    expect(harness.wrote('INSERT')).toEqual([]);
  });

  describe('a return the buyer asked for and brought to another store (FC 131 P1)', () => {
    const TENT = { return_id: '5', sku: 'TENT', quantity: '2' };
    const LAMP = { return_id: '5', sku: 'LAMP', quantity: 1 };
    const find = (rows: object[], items: { sku: string; quantity: number }[]) =>
      findReturnToMove(
        { query: async <Row>() => rows as Row[] },
        { orderNumber: 'YEK-2026-ABCD1234', items, locationId: NORTH }
      );

    it('is found when it asks for exactly the same units', async () => {
      const whole = [
        { sku: 'LAMP', quantity: 1 },
        { sku: 'TENT', quantity: 2 },
      ];
      await expect(find([TENT, LAMP], whole)).resolves.toBe(5);
      await expect(find([], whole)).resolves.toBeNull();
      await expect(find([TENT], whole)).resolves.toBeNull();
      await expect(
        find([{ ...TENT, quantity: 1 }, LAMP], whole)
      ).resolves.toBeNull();
      await expect(
        find([{ ...TENT, return_id: '3' }, TENT, LAMP], whole)
      ).resolves.toBe(5);
    });

    const move = (row: object | null, off: number[] = []) => {
      const harness = fakeDb(scenario({ off }));
      const read = harness.db.query.bind(harness.db);
      harness.db.query = (async (sql: string, p: unknown[] = []) =>
        sql.startsWith('SELECT status, location_id')
          ? [row].filter((one) => one !== null)
          : read(sql, p)) as typeof harness.db.query;
      return { harness, result: reassignReturn(harness.db, 5, NORTH, ACTOR) };
    };
    const waiting = { status: 'REQUESTED', location_id: String(CENTRE) };

    it('moves to the store that has the merchandise, with its trail', async () => {
      const { harness, result } = move(waiting);
      await expect(result).resolves.toMatchObject({ id: 5 });
      expect(harness.wrote('UPDATE order_returns')[0].params).toEqual([
        NORTH,
        5,
      ]);
      const trail = harness.wrote('INSERT INTO audit_log')[0].params;
      expect(trail).toContain('RETURN_REASSIGNED_LOCATION');
      expect(trail).toContain(JSON.stringify({ locationId: CENTRE }));
      expect(trail).toContain(JSON.stringify({ locationId: NORTH }));
    });

    it('stays when someone prepared it, it is gone or the store is off', async () => {
      for (const [row, off, code] of [
        [{ ...waiting, status: 'PREPARED' }, [], 'RETURN_STATUS_CONFLICT'],
        [null, [], 'RETURN_STATUS_CONFLICT'],
        [waiting, [NORTH], 'LOCATION_NOT_FOUND'],
      ] as const) {
        const { harness, result } = move(row, [...off]);
        await expect(result).resolves.toBe(code);
        expect(harness.wrote('UPDATE')).toEqual([]);
      }
    });
  });

  it('is confirmed on the terminal that charged it, or in the store that received it (FC 131 T1.4)', async () => {
    const judge = (row: object | null, inCash = false, userId = 'staff-1') => {
      const harness = fakeDb(scenario());
      const read = harness.db.query.bind(harness.db);
      harness.db.query = (async (sql: string, p: unknown[] = []) =>
        sql.startsWith('SELECT r.location_id, o.location_id')
          ? [row].filter((one) => one !== null)
          : read(sql, p)) as typeof harness.db.query;
      return refuseReturnConfirmation(
        harness.db,
        { userId, roles: ['staff_orders'] },
        5,
        inCash
      );
    };
    // The person works in CENTRE only.
    const soldHere = {
      location_id: NORTH,
      order_location_id: CENTRE,
      prepared_by: 'staff-9',
      method_code: 'POS_CARD_MANUAL',
    };
    const broughtHere = {
      ...soldHere,
      location_id: CENTRE,
      order_location_id: NORTH,
    };
    const away = 'LOCATION_ACCESS_FORBIDDEN';
    await expect(judge(soldHere)).resolves.toBeNull();
    await expect(judge(broughtHere)).resolves.toBe(away);
    // Cash for a cancelled card leaves the drawer of the store that received it.
    await expect(judge(soldHere, true)).resolves.toBe(away);
    await expect(judge(broughtHere, true)).resolves.toBeNull();
    const cash = { method_code: 'POS_CASH' };
    await expect(judge({ ...soldHere, ...cash })).resolves.toBe(away);
    await expect(judge({ ...broughtHere, ...cash })).resolves.toBeNull();
    await expect(judge(soldHere, false, 'staff-9')).resolves.toBe(
      'DUAL_CONTROL_VIOLATION_REJECT'
    );
    await expect(judge(null)).resolves.toBeNull();
  });

  it('reaches a request only from its store, and leaves an unknown one to its service (FC 127 T1.3)', async () => {
    const { db } = fakeDb(scenario());
    const reach = (roles: string[]) =>
      refuseReturnStore(db, { userId: 'staff-1', roles }, 5);
    await expect(reach(['staff_orders'])).resolves.toBeNull();
    await expect(
      refuseReturnStore(
        fakeDb(scenario({ row: null })).db,
        { userId: 'staff-1', roles: ['staff_orders'] },
        5
      )
    ).resolves.toBeNull();
  });

  type Exception = NonNullable<
    Parameters<typeof confirmReturn>[2]['exception']
  >;
  interface Till {
    open?: boolean;
    cash?: number;
    begin?: Record<string, unknown>;
    exception?: Exception;
    userId?: string;
  }
  async function confirmPos(
    refundMethod: 'CASH' | 'TERMINAL' | null,
    manualReference: string | null = null,
    till: Till = {}
  ) {
    const harness = fakeDb(scenario({ begin: till.begin ?? POS_BEGIN }));
    const original = harness.db.query.bind(harness.db);
    const moves: unknown[][] = [];
    harness.db.query = (async (sql: string, p: unknown[] = []) => {
      if (sql.startsWith('SELECT id, opening_cash_mxn_cents')) {
        return till.open === false
          ? []
          : [{ id: 3, opening_cash_mxn_cents: till.cash ?? 100000 }];
      }
      if (sql.startsWith('SELECT COALESCE(SUM(total_mxn_cents)')) {
        return [{ cents: 0 }];
      }
      if (sql.startsWith('SELECT COALESCE(SUM(CASE')) return [{ cents: 0 }];
      if (sql.startsWith('INSERT INTO pos_cash_movements')) {
        moves.push(p);
        return { insertId: 1 };
      }
      return original(sql, p);
    }) as typeof harness.db.query;
    harness.db.transaction = (async (
      work: (tx: typeof harness.db) => unknown
    ) => work(harness.db)) as typeof harness.db.transaction;
    const answer = await confirmReturn(
      { db: harness.db, processors: {}, now: () => NOW },
      5,
      {
        userId: till.userId ?? 'user-2',
        canConfirm: true,
        manualReference,
        refundMethod,
        exception: till.exception,
      },
      null
    );
    return { answer, harness, moves };
  }
  const detail = (answer: { body: unknown }) =>
    (answer.body as { detail?: string }).detail;

  it('asks how a counter refund is paid, and the voucher folio for the terminal', async () => {
    expect(detail((await confirmPos(null)).answer)).toBe(
      'REFUND_METHOD_REQUIRED'
    );
    expect(
      detail(
        (await confirmPos('TERMINAL', null, { begin: TERMINAL_BEGIN })).answer
      )
    ).toBe('MANUAL_REFERENCE_REQUIRED');
  });

  it('pays cash from the open drawer, in the same close, and sends no mail', async () => {
    const { answer, harness, moves } = await confirmPos('CASH');
    expect(answer.status).toBe(200);
    expect(moves).toEqual([
      [3, 'OUT', 45000, 'Devolución mostrador #5', 'user-2', 5],
    ]);
    expect(
      harness.wrote("UPDATE order_returns SET status = 'REFUNDED'")[0].params
    ).toEqual([null, null, 'CASH', 5]);
    expect(harness.wrote('INSERT INTO outbox_events')).toHaveLength(0);
  });

  it('refuses cash without a shift or without enough in the drawer, closing nothing', async () => {
    const closed = await confirmPos('CASH', null, { open: false });
    expect(detail(closed.answer)).toBe('POS_SHIFT_CLOSED_REJECT');
    expect(
      closed.harness.wrote("UPDATE order_returns SET status = 'REFUNDED'")
    ).toHaveLength(0);
    const poor = await confirmPos('CASH', null, { cash: 100 });
    expect(detail(poor.answer)).toBe('INSUFFICIENT_DRAWER_CASH_REJECT');
    expect(poor.moves).toHaveLength(0);
  });

  it('closes a terminal refund with its folio and no movement of cash', async () => {
    const { answer, harness, moves } = await confirmPos('TERMINAL', 'REV-9', {
      begin: TERMINAL_BEGIN,
    });
    expect(answer.status).toBe(200);
    expect(moves).toHaveLength(0);
    expect(
      harness.wrote("UPDATE order_returns SET status = 'REFUNDED'")[0].params
    ).toEqual([null, 'REV-9', 'TERMINAL', 5]);
  });

  describe('the refund goes back the way it was paid (FC 126 T1.1)', () => {
    const PARTIAL = { ...TERMINAL_BEGIN, refund_mxn_cents: 45000 };

    it.each([
      ['cash for a cash sale', 'CASH', POS_BEGIN, null],
      ['the terminal for a whole charge', 'TERMINAL', TERMINAL_BEGIN, null],
      [
        'a part of a charge',
        'TERMINAL',
        PARTIAL,
        'TERMINAL_PARTIAL_RETURN_FORBIDDEN',
      ],
      [
        'cash for a whole charge',
        'CASH',
        TERMINAL_BEGIN,
        'REFUND_METHOD_MISMATCH',
      ],
      [
        'cash for a part of a charge',
        'CASH',
        PARTIAL,
        'REFUND_METHOD_MISMATCH',
      ],
      [
        'the terminal for a cash sale',
        'TERMINAL',
        POS_BEGIN,
        'REFUND_METHOD_MISMATCH',
      ],
      [
        'cash for an online payment',
        'CASH',
        { ...POS_BEGIN, method_code: 'SPEI', processor_code: 'MERCADO_PAGO' },
        'REFUND_METHOD_MISMATCH',
      ],
    ] as const)('judges %s', async (_name, method, begin, code) => {
      const { answer, harness } = await confirmPos(method, 'REV-9', { begin });
      expect(answer.status).toBe(code === null ? 200 : 409);
      if (code === null) return;
      expect(detail(answer)).toBe(code);
      expect(harness.wrote('UPDATE order_returns')).toHaveLength(0);
    });

    it('tells the board the way, whether only the whole sale goes back, and its total', async () => {
      const viewed = async (over: Record<string, unknown>) => {
        const { db } = fakeDb(
          scenario({
            rows: [{ ...VIEW_ROW, total_mxn_cents: '200000', ...over }],
          })
        );
        const page = await listReturns(db, {
          locationIds: [CENTRE],
          status: null,
          channel: null,
          includeBlocked: false,
          limit: 50,
          cursor: null,
        });
        return page.items[0];
      };
      await expect(
        viewed({ method_code: 'POS_CARD_MANUAL', processor_code: 'LOCAL' })
      ).resolves.toMatchObject({
        expectedRefundMethod: 'TERMINAL',
        fullOrderOnly: true,
        orderTotalMxnCents: 200000,
      });
      await expect(
        viewed({ method_code: 'POS_CASH', processor_code: 'LOCAL' })
      ).resolves.toMatchObject({
        expectedRefundMethod: 'CASH',
        fullOrderOnly: false,
      });
      await expect(
        viewed({ method_code: 'CARD', processor_code: 'STRIPE' })
      ).resolves.toMatchObject({ expectedRefundMethod: 'STRIPE' });
      const unknown = await viewed({
        method_code: 'OTHER',
        processor_code: 'LOCAL',
      });
      expect(unknown).not.toHaveProperty('expectedRefundMethod');
    });
  });

  describe('a sale charged on the terminal goes back whole (FC 126 T1.1 F, T1.4)', () => {
    const charged = { ...sale, method_code: 'POS_CARD_MANUAL' };
    const WHOLE = [
      { sku: 'TENT', quantity: 2 },
      { sku: 'LAMP', quantity: 1 },
    ];

    it.each(['DEFECT', 'NOT_AS_DESCRIBED'] as const)(
      'takes the whole sale back for %s, its final-sale line too',
      async (reason) => {
        const { harness, result } = ask(charged, WHOLE, reason);
        await expect(result).resolves.toMatchObject({ id: 5 });
        expect(
          harness.wrote('INSERT INTO order_return_items')[0].params
        ).toEqual([
          [
            [5, 11, 2],
            [5, 12, 1],
          ],
        ]);
      }
    );

    it('keeps a final sale final when the client changed their mind, and takes back the rest', async () => {
      await expect(ask(charged, WHOLE, 'CHANGED_MIND').result).resolves.toBe(
        'PRODUCT_NON_RETURNABLE_REJECT'
      );
      const returnable = scenario().lines.map((line) => ({
        ...line,
        allows_return: 1,
      }));
      await expect(
        ask(charged, WHOLE, 'CHANGED_MIND', returnable).result
      ).resolves.toMatchObject({ id: 5 });
    });

    it('refuses a line less, a unit less and a sale already returned in part', async () => {
      const partial = 'TERMINAL_PARTIAL_RETURN_FORBIDDEN';
      await expect(ask(charged, [WHOLE[0]]).result).resolves.toBe(partial);
      await expect(
        ask(charged, [{ sku: 'TENT', quantity: 1 }, WHOLE[1]]).result
      ).resolves.toBe(partial);
      const [tent, lamp] = scenario().lines;
      await expect(
        ask(charged, WHOLE, 'DEFECT', [{ ...tent, returned: '1' }, lamp]).result
      ).resolves.toBe(partial);
    });

    it('is prepared for its whole amount, with every unit and no other request', async () => {
      const prepare = (refundMxnCents: number, gaps = {}) =>
        prepareReturn(
          fakeDb(
            scenario({
              prep: {
                order_id: 7,
                status: 'REQUESTED',
                total_mxn_cents: '200000',
                method_code: 'POS_CARD_MANUAL',
              },
              gaps: { missing: '0', others: '0', ...gaps },
            })
          ).db,
          5,
          { refundMxnCents, restock: true, processorRefundedCents: 0 },
          ACTOR,
          NOW
        );
      await expect(prepare(200000)).resolves.toMatchObject({ id: 5 });
      const partial = 'TERMINAL_PARTIAL_RETURN_FORBIDDEN';
      await expect(prepare(199999)).resolves.toBe(partial);
      await expect(prepare(200000, { missing: '1' })).resolves.toBe(partial);
      await expect(prepare(200000, { others: '1' })).resolves.toBe(partial);
    });
  });

  describe('cash for a cancelled card (FC 126 T1.3)', () => {
    const PROOF: Exception = {
      enabled: true,
      authorized: true,
      terminalRejectionRef: 'RECHAZO-51',
      exceptionReason: 'La clienta canceló su tarjeta',
      signedReceiptFolio: 'EXCEP-YEK-2026-ABCD1234-5',
    };
    const marked = 'UPDATE order_returns SET cancelled_card_exception = 1';
    const pay = (over: Partial<Exception> = {}, till: Till = {}) =>
      confirmPos('CASH', null, {
        begin: TERMINAL_BEGIN,
        cash: 500000,
        exception: { ...PROOF, ...over },
        ...till,
      });

    const rows = Array.from({ length: 16 }, (_unused, index) => {
      const [enabled, authorized, different, proven] = [3, 2, 1, 0].map(
        (shift) => ((index >> shift) & 1) === 0
      );
      let code: string | null = null;
      if (!proven) code = 'EXCEPTION_PROOF_REQUIRED';
      if (!different) code = 'DUAL_CONTROL_VIOLATION_REJECT';
      if (!authorized) code = 'EXCEPTION_PERMISSION_FORBIDDEN';
      if (!enabled) code = 'TERMINAL_EXCEPTION_DISABLED';
      return { enabled, authorized, different, proven, code };
    });

    it.each(rows)(
      'E $enabled, A $authorized, D $different, P $proven → $code',
      async ({ enabled, authorized, different, proven, code }) => {
        const { answer, harness, moves } = await pay(
          {
            enabled,
            authorized,
            ...(proven ? {} : { terminalRejectionRef: '' }),
          },
          { userId: different ? 'user-2' : 'user-1' }
        );
        if (code === null) {
          expect(answer.status).toBe(200);
          return;
        }
        expect(answer.status).toBe(
          code === 'EXCEPTION_PROOF_REQUIRED' ? 400 : 403
        );
        expect(detail(answer)).toBe(code);
        expect(moves).toHaveLength(0);
        expect(harness.wrote('UPDATE order_returns')).toHaveLength(0);
      }
    );

    it('gives the cash from the drawer, keeps the proof and leaves its own trail', async () => {
      const { harness, moves } = await pay();
      expect(moves).toHaveLength(1);
      expect(moves[0]).toContain(200000);
      expect(harness.wrote(marked)[0].params).toEqual([
        PROOF.terminalRejectionRef,
        PROOF.exceptionReason,
        PROOF.signedReceiptFolio,
        5,
      ]);
      const trail = harness
        .wrote('INSERT INTO audit_log')
        .find((entry) =>
          entry.params.includes('RETURN_CANCELLED_CARD_EXCEPTION')
        );
      const kept = JSON.stringify(trail?.params);
      expect(kept).toContain(PROOF.signedReceiptFolio);
      expect(kept).toContain(PROOF.terminalRejectionRef);
      expect(kept).not.toContain(PROOF.exceptionReason);
    });

    it.each([
      ['a refusal too short', { terminalRejectionRef: 'ab' }],
      ['a refusal too long', { terminalRejectionRef: 'a'.repeat(129) }],
      ['a reason too short', { exceptionReason: 'Cancelada' }],
      ['a reason too long', { exceptionReason: 'a'.repeat(301) }],
      [
        'the folio of another return',
        { signedReceiptFolio: 'EXCEP-YEK-2026-ABCD1234-6' },
      ],
    ])('asks for the proof again with %s', async (_name, over) => {
      expect(detail((await pay(over)).answer)).toBe('EXCEPTION_PROOF_REQUIRED');
    });

    it('is only for a terminal sale, whole and in cash', async () => {
      expect(detail((await pay({}, { begin: POS_BEGIN })).answer)).toBe(
        'REFUND_METHOD_MISMATCH'
      );
      expect(
        detail(
          (
            await pay(
              {},
              { begin: { ...TERMINAL_BEGIN, refund_mxn_cents: 45000 } }
            )
          ).answer
        )
      ).toBe('TERMINAL_PARTIAL_RETURN_FORBIDDEN');
      const onTerminal = await confirmPos('TERMINAL', 'REV-9', {
        begin: TERMINAL_BEGIN,
        exception: PROOF,
      });
      expect(detail(onTerminal.answer)).toBe('REFUND_METHOD_MISMATCH');
    });

    it('keeps nothing when the drawer cannot pay it', async () => {
      const { answer, harness } = await pay({}, { cash: 100 });
      expect(detail(answer)).toBe('INSUFFICIENT_DRAWER_CASH_REJECT');
      expect(harness.wrote(marked)).toHaveLength(0);
    });
  });
});
