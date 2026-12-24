/**
 * FC 068 F1 evidence of the fulfillment machine (T1.1 C, T1.2, T2.1, T2.2): each step moves a paid
 * order forward from the statuses it admits and from no other, stores the parcel and the times,
 * queues its notice in the same transaction, and a refused step writes nothing at all.
 *
 * The database is an in-memory table of handlers keyed by the start of each statement.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShipRequest } from '../../../../lib/account/fulfillmentTypes';
import type { Db, TxQuery } from './db';
import {
  cancelBuyerOrder,
  closeBuyerPayment,
  type FulfillmentStep,
  resolveOrderReview,
  transitionOrder,
} from './ordersFsm';
import type { CancelOutcome, PaymentProcessorPort } from './paymentPort';

const NOW = new Date('2026-11-22T18:00:00Z');
const ACTOR = {
  userId: 'a0000000-0000-4000-8000-000000000001',
  ip: '203.0.113.7',
};
const NUMBER = 'YEK-2026-AB12CD34';

const CODES: Record<number, string> = {
  1: 'PENDING_PAYMENT',
  2: 'PAID',
  3: 'EXPIRED',
  4: 'CANCELLED',
  5: 'REFUNDED',
  6: 'NEEDS_REVIEW',
  7: 'PREPARING',
  8: 'SHIPPED',
  9: 'DELIVERED',
};

interface Row {
  id: number;
  status_id: number;
  carrier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  shipped_at: Date | null;
  delivered_at: Date | null;
}

const store = {
  order: null as Row | null,
  outbox: [] as { type: string; payload: Record<string, unknown> }[],
  audit: [] as unknown[][],
  writes: 0,
};

const tx: TxQuery = {
  async query<R>(text: string, params: readonly unknown[] = []) {
    const order = store.order;
    if (text.startsWith('SELECT id, status_id FROM orders')) {
      return (
        order && params[0] === NUMBER
          ? [{ id: order.id, status_id: order.status_id }]
          : []
      ) as R[];
    }
    if (text.startsWith('UPDATE orders SET status_id = ?, carrier = ?')) {
      store.writes += 1;
      const [status, carrier, number, url, at] = params as [
        number,
        string,
        string,
        string | null,
        Date,
      ];
      Object.assign(order as Row, {
        status_id: status,
        carrier,
        tracking_number: number,
        tracking_url: url,
        shipped_at: at,
      });
      return [] as R[];
    }
    if (text.startsWith('UPDATE orders SET status_id = ?, delivered_at = ?')) {
      store.writes += 1;
      Object.assign(order as Row, {
        status_id: params[0],
        delivered_at: params[1],
      });
      return [] as R[];
    }
    if (text.startsWith('UPDATE orders SET status_id = ? WHERE id = ?')) {
      store.writes += 1;
      (order as Row).status_id = params[0] as number;
      return [] as R[];
    }
    if (text.startsWith('INSERT INTO outbox_events')) {
      store.outbox.push({
        type: params[0] as string,
        payload: JSON.parse(params[1] as string),
      });
      return [] as R[];
    }
    if (text.startsWith('SELECT s.code AS status')) {
      const row = order as Row;
      return [{ ...row, status: CODES[row.status_id] }] as R[];
    }
    if (text.startsWith('INSERT INTO audit_log')) {
      store.audit.push([...params]);
      return [] as R[];
    }
    throw new Error(`unexpected SQL: ${text}`);
  },
};

const SHIPMENT = {
  carrier: 'DHL',
  trackingNumber: '1234567890',
  trackingUrl: 'https://www.dhl.com/track?id=1234567890',
};

const run = (
  step: FulfillmentStep,
  parcel: ShipRequest | null = step === 'ship' ? SHIPMENT : null
) => transitionOrder(tx, step, NUMBER, parcel, ACTOR, NOW);

beforeEach(() => {
  store.order = {
    id: 7,
    status_id: 2,
    carrier: null,
    tracking_number: null,
    tracking_url: null,
    shipped_at: null,
    delivered_at: null,
  };
  store.outbox = [];
  store.audit = [];
  store.writes = 0;
});

describe('the steps that apply (T1.1 C ⊤, T2.1)', () => {
  it('prepare: PAID → PREPARING, queues ORDER_PREPARED with the order id only (T2.2)', async () => {
    const result = await run('prepare');
    expect(result).toEqual({
      orderNumber: NUMBER,
      fulfillment: 'PREPARING',
      carrier: null,
      trackingNumber: null,
      trackingUrl: null,
      shippedAt: null,
      deliveredAt: null,
    });
    expect(store.order?.status_id).toBe(7);
    expect(store.outbox).toEqual([
      { type: 'ORDER_PREPARED', payload: { orderId: 7 } },
    ]);
  });

  it.each([
    ['PAID', 2],
    ['PREPARING', 7],
  ])(
    'ship from %s: SHIPPED with the carrier, the guide and the time it left, queues ORDER_SHIPPED',
    async (_origin, status) => {
      store.order!.status_id = status;
      const result = await run('ship');
      expect(result).toEqual({
        orderNumber: NUMBER,
        fulfillment: 'SHIPPED',
        carrier: 'DHL',
        trackingNumber: '1234567890',
        trackingUrl: 'https://www.dhl.com/track?id=1234567890',
        shippedAt: NOW.toISOString(),
        deliveredAt: null,
      });
      expect(store.outbox).toEqual([
        { type: 'ORDER_SHIPPED', payload: { orderId: 7 } },
      ]);
    }
  );

  it('ship without a link keeps the link empty', async () => {
    const result = await run('ship', {
      carrier: 'Estafeta',
      trackingNumber: 'EF1',
    });
    expect(result).toMatchObject({ fulfillment: 'SHIPPED', trackingUrl: null });
  });

  it('deliver: SHIPPED → DELIVERED with the time it arrived, and tells nobody', async () => {
    store.order!.status_id = 8;
    store.order!.carrier = 'DHL';
    store.order!.tracking_number = '1';
    store.order!.shipped_at = new Date('2026-11-21T10:00:00Z');
    const result = await run('deliver');
    expect(result).toMatchObject({
      fulfillment: 'DELIVERED',
      carrier: 'DHL',
      shippedAt: '2026-11-21T10:00:00.000Z',
      deliveredAt: NOW.toISOString(),
    });
    expect(store.outbox).toEqual([]);
  });

  it('walks the whole way and leaves one audit entry per step, without the guide or the link (T2.3 of FC 061 style)', async () => {
    await run('prepare');
    await run('ship');
    await run('deliver');
    expect(store.order?.status_id).toBe(9);
    expect(store.outbox.map((event) => event.type)).toEqual([
      'ORDER_PREPARED',
      'ORDER_SHIPPED',
    ]);
    expect(store.audit.map((entry) => entry[1])).toEqual([
      'ORDER_PREPARED',
      'ORDER_SHIPPED',
      'ORDER_DELIVERED',
    ]);
    expect(JSON.stringify(store.audit)).not.toContain('1234567890');
    expect(JSON.stringify(store.audit)).not.toContain('dhl.com');
  });
});

describe('the steps that do not apply (T1.1 C ⊥, T2.1): 409 and nothing written', () => {
  const ADMITTED: Record<FulfillmentStep, number[]> = {
    prepare: [2],
    ship: [2, 7],
    deliver: [8],
  };
  const cases = (['prepare', 'ship', 'deliver'] as const).flatMap((step) =>
    [1, 2, 3, 4, 5, 6, 7, 8, 9]
      .filter((status) => !ADMITTED[step].includes(status))
      .map((status) => [step, CODES[status], status] as const)
  );

  it.each(cases)('%s from %s is refused', async (step, _code, status) => {
    store.order!.status_id = status;
    await expect(run(step)).resolves.toBe('ORDER_STATUS_CONFLICT');
    expect(store.order?.status_id).toBe(status);
    expect(store.writes).toBe(0);
    expect(store.outbox).toEqual([]);
    expect(store.audit).toEqual([]);
  });

  it('never jumps from PAID straight to DELIVERED', async () => {
    await expect(run('deliver')).resolves.toBe('ORDER_STATUS_CONFLICT');
    expect(store.order?.status_id).toBe(2);
  });

  it('a repeated step finds the order already moved and queues nothing more (T1.2, T2.2)', async () => {
    await run('prepare');
    await expect(run('prepare')).resolves.toBe('ORDER_STATUS_CONFLICT');
    expect(store.outbox).toHaveLength(1);
  });

  it('an order that does not exist is ORDER_NOT_FOUND', async () => {
    store.order = null;
    await expect(run('prepare')).resolves.toBe('ORDER_NOT_FOUND');
    expect(store.outbox).toEqual([]);
  });
});

/**
 * FC 086 F1 evidence of the two exits (T1.1a, T1.1b, T1.2a, T1.2b, T2.1–T2.3). A scripted database
 * answers reads by the start of each statement and records every statement, so the tests read
 * what was written, in which order, and that a refusal wrote nothing. The real SQL runs against
 * MariaDB in db.integration.test.ts.
 */
describe('FC 086: the buyer cancels, an operator settles a review', () => {
  const BUYER = 'b0000000-0000-4000-8000-000000000002';
  let sent: { text: string; params: readonly unknown[] }[] = [];

  /** A database that answers the reads in `reads` by prefix and every write as one row changed. */
  function scripted(reads: Record<string, unknown[]>): TxQuery & Db {
    sent = [];
    const query = async <R>(text: string, params: readonly unknown[] = []) => {
      sent.push({ text, params });
      const prefix = Object.keys(reads).find((start) => text.startsWith(start));
      if (prefix !== undefined) return reads[prefix] as R[];
      return { affectedRows: 1, insertId: 41 } as unknown as R[];
    };
    return { query } as TxQuery & Db;
  }
  const writes = () =>
    sent
      .filter(({ text }) => /^(UPDATE|INSERT)/.test(text))
      .map(({ text }) => text);
  const mails = () =>
    sent
      .filter(({ text }) => text.startsWith('INSERT INTO outbox_events'))
      .map(({ params }) => params[0]);

  describe('closeBuyerPayment (T1.1a, and R, U, K of T1.1b)', () => {
    const ORDER = 'SELECT o.user_id, o.status_id, o.processor_reference';
    const pending = {
      user_id: BUYER,
      status_id: 1,
      processor_reference: 'cs_test_1',
      processor_code: 'STRIPE',
    };
    const stripe = (answer: () => Promise<CancelOutcome>) => {
      const cancelSession = vi.fn(answer);
      return {
        cancelSession,
        processors: {
          STRIPE: { cancelSession } as unknown as PaymentProcessorPort,
        },
      };
    };
    const close = (
      order: Record<string, unknown> | undefined,
      processors: Partial<
        Record<'STRIPE' | 'MERCADO_PAGO', PaymentProcessorPort>
      >
    ) =>
      closeBuyerPayment(
        {
          db: scripted({ [ORDER]: order === undefined ? [] : [order] }),
          processors,
        },
        NUMBER,
        BUYER
      );

    it('E = ⊥: an unknown order is ORDER_NOT_FOUND', async () => {
      await expect(close(undefined, {})).resolves.toBe('ORDER_NOT_FOUND');
    });

    it('O = ⊥: another account’s order, or a guest purchase, is DATA_DOMAIN_FORBIDDEN', async () => {
      const { processors, cancelSession } = stripe(async () => 'CANCELLED');
      for (const owner of ['c0000000-0000-4000-8000-000000000003', null]) {
        await expect(
          close({ ...pending, user_id: owner }, processors)
        ).resolves.toBe('DATA_DOMAIN_FORBIDDEN');
      }
      expect(cancelSession).not.toHaveBeenCalled();
    });

    it('P = ⊥: an order no longer pending goes on without calling the processor', async () => {
      const { processors, cancelSession } = stripe(async () => 'CANCELLED');
      await expect(
        close({ ...pending, status_id: 4 }, processors)
      ).resolves.toBeNull();
      expect(cancelSession).not.toHaveBeenCalled();
    });

    it('R = ⊥: a processor not configured, or one that cannot close, is PROCESSOR_UNAVAILABLE', async () => {
      await expect(close(pending, {})).resolves.toBe('PROCESSOR_UNAVAILABLE');
      await expect(
        close(pending, { STRIPE: {} as PaymentProcessorPort })
      ).resolves.toBe('PROCESSOR_UNAVAILABLE');
    });

    it('R = ⊥: a processor that fails to answer is PROCESSOR_UNAVAILABLE', async () => {
      const { processors } = stripe(async () => {
        throw new Error('network down');
      });
      await expect(close(pending, processors)).resolves.toBe(
        'PROCESSOR_UNAVAILABLE'
      );
    });

    it('K = ⊥: a pending order without a session yet is never cancelled blind', async () => {
      const { processors, cancelSession } = stripe(async () => 'CANCELLED');
      await expect(
        close({ ...pending, processor_reference: null }, processors)
      ).resolves.toBe('ORDER_PROCESSOR_CANCEL_REFUSED');
      expect(cancelSession).not.toHaveBeenCalled();
    });

    it('U and K: what the processor did decides, and it is asked with the session and the order', async () => {
      const verdicts: [CancelOutcome, string | null][] = [
        ['CANCELLED', null],
        ['ALREADY_PAID', 'ORDER_PAYMENT_ALREADY_SETTLED'],
        ['CANNOT_CANCEL', 'ORDER_PROCESSOR_CANCEL_REFUSED'],
      ];
      for (const [outcome, refusal] of verdicts) {
        const { processors, cancelSession } = stripe(async () => outcome);
        await expect(close(pending, processors)).resolves.toBe(refusal);
        expect(cancelSession).toHaveBeenCalledWith('cs_test_1', NUMBER);
      }
      // Nothing is written outside the transaction.
      expect(writes()).toEqual([]);
    });
  });

  describe('cancelBuyerOrder (L of T1.1b, T2.1)', () => {
    const LOCK = 'SELECT id, status_id FROM orders';

    it('L = ⊥: an order that changed in flight is ORDER_STATUS_CONFLICT and nothing is written', async () => {
      for (const status_id of [2, 3, 4, 6]) {
        const tx = scripted({ [LOCK]: [{ id: 5, status_id }] });
        await expect(cancelBuyerOrder(tx, NUMBER, ACTOR)).resolves.toBe(
          'ORDER_STATUS_CONFLICT'
        );
        expect(writes()).toEqual([]);
      }
    });

    it('cancels under lock: products locked, reservation and coupon released, notice and audit, no ledger', async () => {
      const tx = scripted({
        [LOCK]: [{ id: 5, status_id: 1 }],
        'SELECT DISTINCT o.location_id': [{ location_id: 4, product_id: 3 }],
        'SELECT i.product_id, ls.stock': [],
      });
      await expect(cancelBuyerOrder(tx, NUMBER, ACTOR)).resolves.toEqual({
        orderNumber: NUMBER,
        status: 'CANCELLED',
        fulfillment: null,
      });
      expect(sent[0].text).toContain('FOR UPDATE');
      const at = (text: string) =>
        sent.findIndex((one) => one.text.startsWith(text));
      const locked = at('SELECT product_id FROM location_stock');
      expect(sent[locked].text).toContain('FOR UPDATE');
      expect(locked).toBeLessThan(at('UPDATE location_stock'));
      expect(writes()[0]).toBe(
        'UPDATE orders SET status_id = 4 WHERE id = ? AND status_id = 1'
      );
      expect(
        writes().some((text) => text.includes('ls.reserved_stock - r.units'))
      ).toBe(true);
      expect(
        writes().some((text) => text.startsWith('UPDATE coupons c JOIN'))
      ).toBe(true);
      expect(
        writes().some((text) => text.includes('inventory_movements'))
      ).toBe(false);
      expect(mails()).toEqual(['ORDER_CANCELLED']);
      const audit = sent.find(({ text }) =>
        text.startsWith('INSERT INTO audit_log')
      );
      expect(audit?.params).toContain('ORDER_CANCELLED_BY_BUYER');
      expect(audit?.params).toContain(ACTOR.userId);
    });
  });

  describe('resolveOrderReview (T1.2a, T1.2b, T2.2, T2.3)', () => {
    const LOCK = 'SELECT id, status_id, total_mxn_cents FROM orders';
    const RETURNS = 'SELECT COUNT(*) AS n FROM order_returns';
    const SHORT = 'SELECT COUNT(*) AS n FROM orders o';
    const REDEMPTION = 'SELECT id, coupon_id, status FROM coupon_redemptions';
    const inReview = { id: 5, status_id: 6, total_mxn_cents: 250000 };
    const approve = {
      resolution: 'approve_paid' as const,
      note: 'Pago confirmado en Stripe',
    };
    const refund = {
      resolution: 'prepare_refund' as const,
      note: 'Sin piezas: se reembolsa',
    };
    const reads = (over: Record<string, unknown[]> = {}) => ({
      [LOCK]: [inReview],
      [RETURNS]: [{ n: 0 }],
      [SHORT]: [{ n: 0 }],
      [REDEMPTION]: [],
      'SELECT DISTINCT o.location_id': [],
      ...over,
    });

    it('E = ⊥ and R = ⊥: an unknown order, or one not in review, changes nothing', async () => {
      await expect(
        resolveOrderReview(
          scripted(reads({ [LOCK]: [] })),
          NUMBER,
          approve,
          ACTOR,
          NOW
        )
      ).resolves.toBe('ORDER_NOT_FOUND');
      for (const status_id of [1, 2, 4, 5, 9]) {
        await expect(
          resolveOrderReview(
            scripted(reads({ [LOCK]: [{ ...inReview, status_id }] })),
            NUMBER,
            refund,
            ACTOR,
            NOW
          )
        ).resolves.toBe('ORDER_STATUS_CONFLICT');
        expect(writes()).toEqual([]);
      }
    });

    it('N = ⊥: a request in order_returns blocks both resolutions (mutual exclusion)', async () => {
      for (const input of [approve, refund]) {
        await expect(
          resolveOrderReview(
            scripted(reads({ [RETURNS]: [{ n: '1' }] })),
            NUMBER,
            input,
            ACTOR,
            NOW
          )
        ).resolves.toBe('REVIEW_REFUND_ALREADY_PREPARED');
        expect(writes()).toEqual([]);
      }
    });

    it('S = ⊥: a line without free units is INSUFFICIENT_STOCK and nothing is written', async () => {
      await expect(
        resolveOrderReview(
          scripted(reads({ [SHORT]: [{ n: 1 }] })),
          NUMBER,
          approve,
          ACTOR,
          NOW
        )
      ).resolves.toBe('INSUFFICIENT_STOCK');
      expect(writes()).toEqual([]);
      expect(sent.find(({ text }) => text.startsWith(SHORT))?.text).toContain(
        'COALESCE(ls.stock, 0) < COALESCE(ls.reserved_stock, 0) + i.quantity'
      );
    });

    it('approve_paid: sells the units with the ledger, pays the order, confirms and audits', async () => {
      await expect(
        resolveOrderReview(scripted(reads()), NUMBER, approve, ACTOR, NOW)
      ).resolves.toEqual({
        orderNumber: NUMBER,
        status: 'PAID',
        fulfillment: null,
      });
      expect(writes()).toEqual([
        expect.stringContaining('SET ls.stock = ls.stock - i.quantity WHERE'),
        expect.stringContaining('INSERT INTO inventory_movements'),
        'UPDATE orders SET status_id = ?, paid_at = COALESCE(paid_at, ?) WHERE id = ?',
        'INSERT INTO outbox_events (event_type, payload) VALUES (?, ?)',
        expect.stringContaining('INSERT INTO audit_log'),
      ]);
      const sale = sent.find(({ text }) =>
        text.startsWith('INSERT INTO inventory_movements')
      );
      expect(sale?.params).toEqual([
        'ONLINE_SALE',
        'Venta en línea',
        ACTOR.userId,
        5,
      ]);
      const paid = sent.find(({ text }) => text.startsWith('UPDATE orders'));
      expect(paid?.params).toEqual([2, NOW, 5]);
      expect(mails()).toEqual(['ORDER_CONFIRMED']);
      const audit = sent.find(({ text }) =>
        text.startsWith('INSERT INTO audit_log')
      );
      expect(audit?.params).toContain('ORDER_REVIEW_APPROVED_PAID');
      expect(
        String(audit?.params.find((p) => String(p).includes('note')))
      ).toContain('"couponRecommitted":false');
    });

    it('prepare_refund: the whole payment, PREPARED as LATE_PAYMENT without restock, for four eyes', async () => {
      await expect(
        resolveOrderReview(scripted(reads()), NUMBER, refund, ACTOR, NOW)
      ).resolves.toEqual({
        orderNumber: NUMBER,
        status: 'NEEDS_REVIEW',
        returnId: 41,
        refundMxnCents: 250000,
      });
      const inserted = sent.find(({ text }) =>
        text.startsWith('INSERT INTO order_returns')
      );
      expect(inserted?.text).toContain(
        "o.location_id, 'PREPARED', 'LATE_PAYMENT', ?, NULL, ?, ?, 0, ? FROM orders"
      );
      expect(inserted?.params).toEqual([
        refund.note,
        ACTOR.userId,
        250000,
        NOW,
        5,
      ]);
      // No stock, no order change, no mail: the confirmation does that.
      expect(writes()).toEqual([
        expect.stringContaining('INSERT INTO order_returns'),
        expect.stringContaining('INSERT INTO audit_log'),
      ]);
      const audit = sent.find(({ text }) =>
        text.startsWith('INSERT INTO audit_log')
      );
      expect(audit?.params).toContain('ORDER_REVIEW_REFUND_PREPARED');
    });
  });
});
