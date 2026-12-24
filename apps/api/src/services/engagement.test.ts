/**
 * FC 093 evidence of the wishlist and the stock alerts: what each write judges and keeps, and
 * which products answer their alerts when units come back.
 */
import { describe, expect, it } from 'vitest';
import type { Db, TxQuery } from './db';
import {
  addStockAlert,
  addWishlistItem,
  listStockAlerts,
  listWishlist,
  notifyStockAlertsAfterRestock,
  notifyStockAlertsIfRestocked,
  removeAllStockAlerts,
  removeStockAlert,
  removeWishlistItem,
} from './engagement';

const USER = 'c0000000-0000-4000-8000-000000000003';
const WHEN = new Date('2026-12-07T10:00:00Z');

/** A transaction that answers by the opening of each statement and records all of them. */
function fake(answers: Record<string, unknown[]> = {}) {
  const sql: { text: string; params: readonly unknown[] }[] = [];
  const tx: TxQuery = {
    async query<R>(text: string, params: readonly unknown[] = []) {
      sql.push({ text, params });
      const key = Object.keys(answers).find((opening) =>
        text.startsWith(opening)
      );
      return (key === undefined ? [] : answers[key]) as R[];
    },
  };
  const ran = (opening: string) =>
    sql.filter(({ text }) => text.startsWith(opening));
  return { tx, sql, ran };
}

const COUNTS = (over: Record<string, number> = {}) => ({
  'SELECT (SELECT COUNT(*)': [{ wishlist: 0, alerts: 0, present: 0, ...over }],
});

describe('the lists', () => {
  it('give the slug and when it was added, newest first', async () => {
    const { tx, sql } = fake({
      'SELECT p.slug, w.created_at': [{ slug: 'tent', created_at: WHEN }],
      'SELECT p.slug, a.created_at': [{ slug: 'lamp', created_at: WHEN }],
    });
    const db = tx as unknown as Db;
    expect(await listWishlist(db, USER)).toEqual([
      { slug: 'tent', addedAt: WHEN.toISOString() },
    ]);
    expect(await listStockAlerts(db, USER)).toEqual([
      { slug: 'lamp', addedAt: WHEN.toISOString() },
    ]);
    expect(sql.map(({ params }) => params)).toEqual([[USER], [USER]]);
  });
});

describe('adding (T1.2)', () => {
  it('locks the account first and refuses a product that does not exist', async () => {
    const { tx, sql } = fake();
    expect(await addWishlistItem(tx, USER, 'ghost')).toBe('PRODUCT_NOT_FOUND');
    expect(sql[0].text).toContain('FROM users WHERE id = ? FOR UPDATE');
    expect(sql).toHaveLength(2);
  });

  it('saves a product whether or not it is in stock, and asking twice changes nothing', async () => {
    const { tx, ran } = fake({
      'SELECT p.id, COALESCE': [{ id: 7, stock: 12 }],
      ...COUNTS({ wishlist: 3, present: 1 }),
    });
    expect(await addWishlistItem(tx, USER, 'tent')).toBe(
      'ENGAGEMENT_WRITE_ALLOWED'
    );
    expect(ran('INSERT IGNORE INTO wishlist_items')[0].params).toEqual([
      USER,
      7,
    ]);
  });

  it('refuses the 101st product of the wishlist', async () => {
    const { tx, ran } = fake({
      'SELECT p.id, COALESCE': [{ id: 7, stock: 1 }],
      ...COUNTS({ wishlist: 100 }),
    });
    expect(await addWishlistItem(tx, USER, 'tent')).toBe(
      'ENGAGEMENT_CAP_REACHED'
    );
    expect(ran('INSERT')).toEqual([]);
  });

  it('asks for an alert only on a product that is out of stock', async () => {
    const { tx, ran } = fake({
      'SELECT p.id, COALESCE': [{ id: 7, stock: 3 }],
      ...COUNTS(),
    });
    expect(await addStockAlert(tx, USER, 'tent')).toBe(
      'ENGAGEMENT_PRODUCT_INELIGIBLE'
    );
    expect(ran('INSERT')).toEqual([]);
  });

  it('keeps an alert, and makes a notified one wait again', async () => {
    const { tx, ran } = fake({
      'SELECT p.id, COALESCE': [{ id: 7, stock: 0 }],
      ...COUNTS(),
    });
    expect(await addStockAlert(tx, USER, 'tent')).toBe(
      'ENGAGEMENT_WRITE_ALLOWED'
    );
    const [insert] = ran('INSERT INTO stock_alerts');
    expect(insert.text).toContain('ON DUPLICATE KEY UPDATE notified_at = NULL');
    expect(insert.params).toEqual([USER, 7]);
  });

  it('refuses the 51st pending alert', async () => {
    const { tx } = fake({
      'SELECT p.id, COALESCE': [{ id: 7, stock: 0 }],
      ...COUNTS({ alerts: 50 }),
    });
    expect(await addStockAlert(tx, USER, 'tent')).toBe(
      'ENGAGEMENT_CAP_REACHED'
    );
  });
});

describe('removing', () => {
  it('takes one product, one alert or every alert of the account', async () => {
    const { tx, sql } = fake();
    await removeWishlistItem(tx, USER, 'tent');
    await removeStockAlert(tx, USER, 'tent');
    await removeAllStockAlerts(tx, USER);
    expect(
      sql.map(({ text }) => text.split(' ').slice(0, 3).join(' '))
    ).toEqual(['DELETE w FROM', 'DELETE a FROM', 'DELETE FROM stock_alerts']);
    expect(sql[0].params).toEqual([USER, 'tent']);
    expect(sql[2].params).toEqual([USER]);
  });
});

describe('answering the alerts (T1.1, T2.2)', () => {
  const WAITING = { 'SELECT a.user_id': [{ user_id: USER }] };

  it('queues one mail and marks the alert for a product that went from 0 to some', async () => {
    const { tx, ran } = fake(WAITING);
    const queued = await notifyStockAlertsIfRestocked(tx, [
      { productId: 7, previousStock: 0, nextStock: 4 },
    ]);
    expect(queued).toBe(1);
    expect(ran('UPDATE stock_alerts SET notified_at')[0].params).toEqual([
      USER,
      7,
    ]);
    const [mail] = ran('INSERT INTO outbox_events');
    expect(mail.params[0]).toBe('STOCK_BACK_IN_STOCK');
    expect(String(mail.params[1])).toContain('"productId":7');
  });

  it('does not even look at a product that had units, nor answer one that is still at 0', async () => {
    const { tx, sql } = fake(WAITING);
    expect(
      await notifyStockAlertsIfRestocked(tx, [
        { productId: 7, previousStock: 2, nextStock: 9 },
        { productId: 8, previousStock: 0, nextStock: 0 },
      ])
    ).toBe(0);
    expect(sql.filter(({ text }) => text.startsWith('UPDATE'))).toEqual([]);
    expect(sql.filter(({ text }) => text.startsWith('INSERT'))).toEqual([]);
  });

  it('queues nothing when nobody waits', async () => {
    const { tx, ran } = fake();
    expect(
      await notifyStockAlertsIfRestocked(tx, [
        { productId: 7, previousStock: 0, nextStock: 4 },
      ])
    ).toBe(0);
    expect(ran('INSERT')).toEqual([]);
  });

  it('answers what a refund, a return or an unpaid order gives back to the web warehouse', async () => {
    const back = [
      { product_id: '7', available: '2', units: '2' },
      { product_id: '8', available: '5', units: '1' },
    ];
    const orders = fake({ 'SELECT i.product_id,': back, ...WAITING });
    expect(
      await notifyStockAlertsAfterRestock(orders.tx, { orderIds: [3, 4] })
    ).toBe(1);
    expect(orders.sql[0].params).toEqual([[3, 4]]);
    const returned = fake({ 'SELECT i.product_id,': back, ...WAITING });
    expect(
      await notifyStockAlertsAfterRestock(returned.tx, { returnId: 5 })
    ).toBe(1);
    expect(returned.sql[0].text).toContain('FROM order_returns');
    expect(returned.sql[0].params).toEqual([5]);
    // Another store never announces the online one (FC 127 T2.3).
    for (const { sql } of [orders, returned]) {
      expect(sql[0].text).toContain('l.is_web_fulfillment = 1');
    }
  });
});
