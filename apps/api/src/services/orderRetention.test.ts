/**
 * FC 095 F0 evidence of the order retention on the statements: what the preview asks and judges,
 * what the legal hold keeps, and what an erasure deletes and in which order. The statements are
 * answered by their opening, so the real gates and services run unchanged. The same code runs on
 * a real MariaDB in `db.integration.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import type { Db, TxQuery } from './db';
import {
  previewEligibleOrders,
  purgeEligibleOrders,
  setOrderLegalHold,
} from './orderRetention';

const OWNER = {
  userId: 'c0000000-0000-4000-8000-0000000000aa',
  ip: null,
};
/** After the 1st of May of 2037: every order of 2026 is due. */
const NOW = new Date('2037-06-01T12:00:00Z');

/** A transaction that answers by the opening of each statement and records all of them. */
function fake(answers: Record<string, unknown> = {}) {
  const sql: { text: string; params: readonly unknown[] }[] = [];
  const tx: TxQuery = {
    async query<R>(text: string, params: readonly unknown[] = []) {
      sql.push({ text, params });
      const key = Object.keys(answers).find((opening) =>
        text.startsWith(opening)
      );
      const answer = key === undefined ? [] : answers[key];
      return (typeof answer === 'function' ? answer(params) : answer) as R[];
    },
  };
  const ran = (opening: string) =>
    sql.filter(({ text }) => text.startsWith(opening));
  return { tx, db: tx as unknown as Db, sql, ran };
}

/** One row as the candidate statement returns it. */
const ROW = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  order_number: `YK-${id}`,
  created_at: new Date('2026-03-01T12:00:00Z'),
  status_id: 9,
  legal_hold: 0,
  open_exceptions: 0,
  ...over,
});

describe('previewEligibleOrders (FC 095 T1.1)', () => {
  it('lists what is due, oldest first, and never writes', async () => {
    const { db, sql } = fake({
      'SELECT o.id': [
        ROW(1),
        ROW(2, { created_at: new Date('2026-09-01T12:00:00Z') }),
      ],
    });
    const preview = await previewEligibleOrders(db, NOW, 50);
    expect(preview).toEqual({
      cutoff: new Date('2027-01-01T06:00:00Z'),
      count: 2,
      oldest: new Date('2026-03-01T12:00:00Z'),
      newest: new Date('2026-09-01T12:00:00Z'),
      orderNumbers: ['YK-1', 'YK-2'],
    });
    expect(sql).toHaveLength(1);
    expect(sql[0]?.text.startsWith('SELECT')).toBe(true);
    // The cutoff, the four terminal statuses and the size of the batch travel as values.
    expect(sql[0]?.params).toEqual([
      new Date('2027-01-01T06:00:00Z'),
      3,
      4,
      5,
      9,
      50,
    ]);
  });

  it('leaves out an order held, still moving, or with an open return or invoice request', async () => {
    const { db } = fake({
      'SELECT o.id': [
        ROW(1),
        ROW(2, { legal_hold: 1 }),
        ROW(3, { status_id: 8 }),
        ROW(4, { open_exceptions: 1 }),
        // A row the database should not have brought: the gate still refuses its term.
        ROW(5, { created_at: new Date('2036-12-31T12:00:00Z') }),
      ],
    });
    const preview = await previewEligibleOrders(db, NOW, 50);
    expect(preview.orderNumbers).toEqual(['YK-1']);
  });

  it('answers an empty batch with no dates', async () => {
    const { db } = fake();
    expect(await previewEligibleOrders(db, NOW, 10)).toEqual({
      cutoff: new Date('2027-01-01T06:00:00Z'),
      count: 0,
      oldest: null,
      newest: null,
      orderNumbers: [],
    });
  });

  it('never takes more than 100 orders, nor fewer than one, whatever it is asked', async () => {
    const size = async (limit: number) => {
      const { db, sql } = fake();
      await previewEligibleOrders(db, NOW, limit);
      return sql[0]?.params.at(-1);
    };
    expect(await size(5000)).toBe(100);
    expect(await size(0)).toBe(1);
    expect(await size(-4)).toBe(1);
    expect(await size(7.9)).toBe(7);
    expect(await size(Number.NaN)).toBe(100);
  });
});

describe('setOrderLegalHold (FC 095 T1.1 H)', () => {
  it('holds an order with a reason and traces only that it changed', async () => {
    const { tx, ran } = fake({
      'SELECT id, legal_hold': [{ id: 7, legal_hold: 0 }],
    });
    expect(
      await setOrderLegalHold(
        tx,
        'YK-7',
        true,
        '  Requerimiento del SAT 2027 con datos de Ana ',
        OWNER
      )
    ).toBeNull();
    expect(ran('UPDATE orders')[0]?.params).toEqual([
      1,
      'Requerimiento del SAT 2027 con datos de Ana',
      7,
    ]);
    const audit = ran('INSERT INTO audit_log')[0];
    expect(audit?.params.slice(0, 5)).toEqual([
      OWNER.userId,
      'ORDER_LEGAL_HOLD_UPDATED',
      'orders',
      'YK-7',
      '{"legalHold":false}',
    ]);
    expect(audit?.params[5]).toBe('{"legalHold":true}');
    expect(JSON.stringify(audit?.params)).not.toContain('Requerimiento');
  });

  it('keeps no more than the column holds', async () => {
    const { tx, ran } = fake({
      'SELECT id, legal_hold': [{ id: 7, legal_hold: 0 }],
    });
    await setOrderLegalHold(tx, 'YK-7', true, 'x'.repeat(400), OWNER);
    expect(ran('UPDATE orders')[0]?.params[1]).toBe('x'.repeat(240));
  });

  it('lifts the hold and forgets the reason, asking none', async () => {
    const { tx, ran } = fake({
      'SELECT id, legal_hold': [{ id: 7, legal_hold: 1 }],
    });
    expect(
      await setOrderLegalHold(tx, 'YK-7', false, undefined, OWNER)
    ).toBeNull();
    expect(ran('UPDATE orders')[0]?.params).toEqual([0, null, 7]);
    expect(ran('INSERT INTO audit_log')[0]?.params[4]).toBe(
      '{"legalHold":true}'
    );
  });

  it('asks for a reason of five characters to hold, before reading anything', async () => {
    const { tx, sql } = fake();
    expect(await setOrderLegalHold(tx, 'YK-7', true, ' ab ', OWNER)).toBe(
      'LEGAL_HOLD_REASON_REQUIRED'
    );
    expect(await setOrderLegalHold(tx, 'YK-7', true, undefined, OWNER)).toBe(
      'LEGAL_HOLD_REASON_REQUIRED'
    );
    expect(sql).toEqual([]);
  });

  it('refuses an order that does not exist', async () => {
    const { tx, ran } = fake();
    expect(
      await setOrderLegalHold(tx, 'YK-0', true, 'Litigio abierto', OWNER)
    ).toBe('ORDER_NOT_FOUND');
    expect(ran('UPDATE orders')).toEqual([]);
  });
});

describe('purgeEligibleOrders (FC 095 T2.2)', () => {
  const STEPS = [
    'DELETE FROM order_return_items',
    'DELETE FROM order_returns',
    'DELETE FROM order_invoices',
    'DELETE FROM invoice_requests',
    'DELETE FROM payment_events',
    'DELETE FROM outbox_events',
    'DELETE FROM order_items',
    'DELETE FROM orders',
  ];

  it('deletes in the order the foreign keys demand, every order at each step, and traces the count', async () => {
    const { tx, sql } = fake({
      'SELECT o.id': [ROW(1), ROW(2)],
      'SELECT id FROM orders': (params: readonly unknown[]) => [
        { id: params[0] },
      ],
    });
    expect(await purgeEligibleOrders(tx, NOW, 100, OWNER)).toBe(2);
    const deletes = sql
      .filter(({ text }) => text.startsWith('DELETE'))
      .map(({ text, params }) => [
        STEPS.find((step) => text.startsWith(step)),
        params[0],
      ]);
    expect(deletes).toEqual(
      STEPS.flatMap((step) => [
        [step, 1],
        [step, 2],
      ])
    );
    // Both orders were locked and judged again before the first deletion.
    const firstDelete = sql.findIndex(({ text }) => text.startsWith('DELETE'));
    expect(
      sql
        .slice(0, firstDelete)
        .filter(({ text }) => text.endsWith('FOR UPDATE'))
    ).toHaveLength(2);
    const audit = sql.at(-1);
    expect(audit?.text.startsWith('INSERT INTO audit_log')).toBe(true);
    expect(audit?.params.slice(0, 4)).toEqual([
      OWNER.userId,
      'ORDERS_RETENTION_PURGED',
      'orders',
      '*',
    ]);
    expect(audit?.params[5]).toBe(
      '{"purged":2,"cutoff":"2027-01-01T06:00:00.000Z"}'
    );
  });

  it('leaves alone an order that took a legal hold between the read and the lock', async () => {
    const { tx, sql } = fake({
      'SELECT o.id': [ROW(1), ROW(2)],
      'SELECT id FROM orders': (params: readonly unknown[]) =>
        params[0] === 2 ? [] : [{ id: params[0] }],
    });
    expect(await purgeEligibleOrders(tx, NOW, 100, OWNER)).toBe(1);
    expect(
      sql.filter(({ text }) => text.startsWith('DELETE FROM orders'))
    ).toHaveLength(1);
  });

  it('deletes nothing and traces nothing when no order is due', async () => {
    const { tx, sql } = fake({
      'SELECT o.id': [ROW(1, { legal_hold: 1 }), ROW(2, { status_id: 1 })],
    });
    expect(await purgeEligibleOrders(tx, NOW, 100, OWNER)).toBe(0);
    expect(sql).toHaveLength(1);
  });

  it('reads the mail of an order by the id in its payload, and only mail already sent', async () => {
    const { tx, ran } = fake({
      'SELECT o.id': [ROW(9)],
      'SELECT id FROM orders': [{ id: 9 }],
    });
    await purgeEligibleOrders(tx, NOW, 100, OWNER);
    const mail = ran('DELETE FROM outbox_events')[0];
    expect(mail?.text).toContain("status IN ('SENT', 'FAILED')");
    expect(mail?.text).toContain("JSON_VALUE(payload, '$.orderId')");
    expect(mail?.params).toEqual([9]);
  });
});
