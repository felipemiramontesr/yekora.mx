import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TxQuery } from '../apps/api/src/services/db';
import {
  judgeBatch,
  type PurgeCandidate,
  purgeSandboxOrders,
} from './lib/sandboxPurge';

/** A settled test order with no live event: the only kind the purge accepts. */
function candidate(
  id: number,
  overrides: Partial<PurgeCandidate> = {}
): PurgeCandidate {
  return {
    id,
    order_number: `YEK-2026-0000000${id}`,
    status: 'PAID',
    is_test: 1,
    live_events: 0,
    ...overrides,
  };
}

/** Records every statement and answers the SELECTs from the given rows. */
function fakeDb(
  candidates: PurgeCandidate[],
  children: Record<string, string> = {}
) {
  const statements: { sql: string; params: readonly unknown[] }[] = [];
  const tx: TxQuery = {
    query<Row>(sql: string, params: readonly unknown[] = []) {
      statements.push({ sql, params });
      if (sql.includes('live_events'))
        return Promise.resolve(candidates as Row[]);
      if (sql.includes('AS sold_units'))
        return Promise.resolve([{ items: '5', sold_units: '3' }] as Row[]);
      if (sql.includes('AS return_items'))
        return Promise.resolve([
          {
            returns: '2',
            return_items: '3',
            invoice_requests: '1',
            invoices: '1',
            outbox_events: '2',
            restocked_units: '1',
            ...children,
          },
        ] as Row[]);
      if (sql.includes('AS events'))
        return Promise.resolve([{ events: '4' }] as Row[]);
      return Promise.resolve([] as Row[]);
    },
  };
  return {
    statements,
    deletes: () => statements.filter(({ sql }) => sql.startsWith('DELETE')),
    db: { transaction: <T>(work: (q: TxQuery) => Promise<T>) => work(tx) },
  };
}

describe('judgeBatch (FC 027 T2.1: the batch is judged as a whole)', () => {
  it('accepts a batch where every order is a settled test order', () => {
    const batch = [
      candidate(1),
      candidate(2, { status: 'EXPIRED' }),
      candidate(3, { status: 'CANCELLED' }),
      candidate(4, { status: 'REFUNDED' }),
    ];
    expect(judgeBatch(batch, null)).toEqual({
      ok: true,
      orderIds: [1, 2, 3, 4],
    });
  });

  it('refuses a mixed batch: one live order aborts all of it', () => {
    const batch = [candidate(1), candidate(2, { is_test: 0 }), candidate(3)];
    expect(judgeBatch(batch, null)).toEqual({
      ok: false,
      code: 'LIVE_ORDER_IN_BATCH',
      orderNumbers: ['YEK-2026-00000002'],
    });
  });

  it('refuses a test order that carries a live payment event', () => {
    expect(judgeBatch([candidate(1, { live_events: 1 })], null)).toMatchObject({
      ok: false,
      code: 'LIVE_EVENT_IN_BATCH',
    });
  });

  it('refuses orders whose stock is not settled (pending reservation or under review)', () => {
    const batch = [
      candidate(1, { status: 'PENDING_PAYMENT' }),
      candidate(2, { status: 'NEEDS_REVIEW' }),
    ];
    expect(judgeBatch(batch, null)).toEqual({
      ok: false,
      code: 'UNSETTLED_ORDER_IN_BATCH',
      orderNumbers: ['YEK-2026-00000001', 'YEK-2026-00000002'],
    });
  });

  it('refuses a requested order number that was not found', () => {
    expect(
      judgeBatch([candidate(1)], ['YEK-2026-00000001', 'YEK-2026-NOTFOUND'])
    ).toEqual({
      ok: false,
      code: 'UNKNOWN_ORDER',
      orderNumbers: ['YEK-2026-NOTFOUND'],
    });
  });

  it('reports an empty batch instead of deleting nothing silently', () => {
    expect(judgeBatch([], null)).toEqual({
      ok: false,
      code: 'NOTHING_TO_PURGE',
      orderNumbers: [],
    });
  });
});

describe('purgeSandboxOrders (FC 027 T2.1)', () => {
  it('locks every test order, then deletes children first: events, lines, the coupon uses back, orders', async () => {
    const fake = fakeDb([candidate(1), candidate(2)]);
    const outcome = await purgeSandboxOrders(
      fake.db,
      { kind: 'all-test' },
      { dryRun: false }
    );
    expect(outcome).toEqual({
      ok: true,
      dryRun: false,
      orders: 2,
      items: 5,
      events: 4,
      returnItems: 3,
      returns: 2,
      invoiceRequests: 1,
      invoices: 1,
      outboxEvents: 2,
      restockedUnits: 1,
      soldUnits: 2,
      fingerprint: expect.stringMatching(/^[0-9a-f]{12}$/) as unknown,
    });
    // FC 098: the first question is whether the store is live; then the batch is locked.
    expect(fake.statements[1].sql).toMatch(/WHERE o\.is_test = 1 FOR UPDATE$/);
    // FC 097 T2.2: every table that holds the order with RESTRICT goes first, in key order.
    expect(
      fake
        .deletes()
        .map(({ sql }) => sql.replace(/^DELETE (\w+ )?FROM (\w+).*/, '$2'))
    ).toEqual([
      'order_return_items',
      'order_returns',
      'order_invoices',
      'invoice_requests',
      'payment_events',
      'order_items',
      'outbox_events',
      'orders',
    ]);
    expect(fake.deletes().every(({ params }) => params[0] !== undefined)).toBe(
      true
    );
    const queued = fake
      .deletes()
      .find(({ sql }) => sql.includes('outbox_events'));
    expect(queued?.sql).toContain("status = 'PENDING'");
    expect(queued?.params).toEqual([[1, 2]]);
    // FC 085 T2.3: before the orders go, their coupons get back every use they had, never below 0.
    const back = fake.statements.findIndex(({ sql }) =>
      sql.startsWith('UPDATE coupons c JOIN')
    );
    expect(fake.statements[back].params).toEqual([[1, 2]]);
    expect(fake.statements[back].sql).toContain(
      "status IN ('RESERVED', 'COMMITTED')"
    );
    expect(fake.statements[back].sql).toContain('GREATEST(0,');
    expect(back).toBeLessThan(
      fake.statements.findIndex(({ sql }) =>
        sql.startsWith('DELETE FROM orders')
      )
    );
  });

  it('never reports a negative stock correction when more units went back than were sold', async () => {
    const fake = fakeDb([candidate(1)], { restocked_units: '9' });
    const outcome = await purgeSandboxOrders(
      fake.db,
      { kind: 'all-test' },
      { dryRun: true }
    );
    expect(outcome).toMatchObject({ restockedUnits: 9, soldUnits: 0 });
  });

  it.each(['PREPARING', 'SHIPPED', 'DELIVERED'])(
    'admits an order that is %s: its stock is settled (FC 097 T2.1)',
    (status) => {
      expect(judgeBatch([candidate(1, { status })], null)).toEqual({
        ok: true,
        orderIds: [1],
      });
    }
  );

  it.each(['PENDING_PAYMENT', 'NEEDS_REVIEW'])(
    'refuses an order that is %s: it still holds a reservation or a review (FC 097 T2.1)',
    (status) => {
      expect(judgeBatch([candidate(1, { status })], null)).toMatchObject({
        ok: false,
        code: 'UNSETTLED_ORDER_IN_BATCH',
      });
    }
  );

  it('counts as sold the units of every order that took them out of stock', async () => {
    const fake = fakeDb([candidate(1)]);
    await purgeSandboxOrders(fake.db, { kind: 'all-test' }, { dryRun: true });
    const count = fake.statements.find(({ sql }) => sql.includes('sold_units'));
    expect(count?.params).toEqual([
      ['PAID', 'PREPARING', 'SHIPPED', 'DELIVERED', 'REFUNDED'],
      [1],
    ]);
  });

  it('locks exactly the requested order numbers', async () => {
    const fake = fakeDb([candidate(7)]);
    await purgeSandboxOrders(
      fake.db,
      { kind: 'orders', orderNumbers: ['YEK-2026-00000007'] },
      { dryRun: false }
    );
    expect(fake.statements[1]).toMatchObject({
      params: [['YEK-2026-00000007']],
    });
    expect(fake.statements[1].sql).toMatch(
      /WHERE o\.order_number IN \(\?\) FOR UPDATE$/
    );
    expect(fake.deletes()).toHaveLength(8);
  });

  it('a dry run counts what would go and deletes nothing', async () => {
    const fake = fakeDb([candidate(1)]);
    const outcome = await purgeSandboxOrders(
      fake.db,
      { kind: 'all-test' },
      { dryRun: true }
    );
    expect(outcome).toMatchObject({ ok: true, dryRun: true, orders: 1 });
    expect(fake.deletes()).toEqual([]);
  });

  it('a mixed batch aborts with zero DELETE statements (DeletesCount = 0)', async () => {
    const fake = fakeDb([candidate(1), candidate(2, { is_test: 0 })]);
    const outcome = await purgeSandboxOrders(
      fake.db,
      {
        kind: 'orders',
        orderNumbers: ['YEK-2026-00000001', 'YEK-2026-00000002'],
      },
      { dryRun: false }
    );
    expect(outcome).toEqual({
      ok: false,
      dryRun: false,
      code: 'LIVE_ORDER_IN_BATCH',
      orderNumbers: ['YEK-2026-00000002'],
    });
    expect(fake.deletes()).toEqual([]);
  });

  it('an empty list of order numbers touches nothing', async () => {
    const fake = fakeDb([]);
    const outcome = await purgeSandboxOrders(
      fake.db,
      { kind: 'orders', orderNumbers: [] },
      { dryRun: false }
    );
    expect(outcome).toMatchObject({ ok: false, code: 'NOTHING_TO_PURGE' });
    expect(fake.statements.map(({ sql }) => sql)).toEqual([
      expect.stringContaining('payments_mode_tickets'),
    ]);
  });
});

describe('the rehearsal runbook (FC 097 T2.4)', () => {
  const runbook = readFileSync(
    new URL('../docs/runbooks/test-purchase-rehearsal.md', import.meta.url),
    'utf8'
  );

  it('has its eight steps, each with its evidence', () => {
    for (let step = 1; step <= 8; step += 1) {
      expect(runbook).toMatch(new RegExp(`^## Paso ${step}\.`, 'm'));
    }
    expect(runbook.match(/^Evidencia:/gm)).toHaveLength(8);
  });

  it('covers the sandbox mode, both processors, both languages, the saved card and every state', () => {
    for (const phrase of [
      'mode: sandbox',
      'Stripe',
      'Mercado Pago',
      'es-MX',
      '`en`',
      'allow_redisplay = always',
      'REFUNDED',
      'restock',
      'CFDI',
      'terminal manual',
    ]) {
      expect(runbook).toContain(phrase);
    }
  });

  it('cleans in the order dry-run, then --execute, keeps the output and fixes stock by Kardex', () => {
    const dry = runbook.indexOf('purgeSandboxOrders.ts --all-test');
    const execute = runbook.indexOf('--execute');
    expect(dry).toBeGreaterThan(0);
    expect(execute).toBeGreaterThan(dry);
    for (const phrase of [
      'Respaldo previo',
      '--orders',
      'Guarda la salida completa',
      'movimiento de Kardex',
      'nunca con SQL a mano',
      'outbox_events',
    ]) {
      expect(runbook).toContain(phrase);
    }
  });

  it('cleans with the button in two runs, and says what a redacted refusal hides (FC 098 T2.4)', () => {
    for (const phrase of [
      'Sandbox Purge (PROD)',
      'action: dry-run',
      'action: execute',
      'expected_fingerprint',
      'BATCH_CHANGED_SINCE_PREVIEW',
      'STORE_IS_LIVE',
      'consola de pedidos',
    ]) {
      expect(runbook).toContain(phrase);
    }
    expect(runbook).not.toContain('producto marcado como de prueba');
  });

  it('says it does not authorise going live and leaves K-26 and K-90 out', () => {
    expect(runbook).toContain('NO autoriza el paso a producción real');
    for (const phrase of ['Y11', 'K-26', 'K-90']) {
      expect(runbook).toContain(phrase);
    }
  });
});
