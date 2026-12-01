/**
 * FC 084 T2.1 evidence of the writes of the ledger that no person asks for: what each one binds,
 * that a product born without units writes nothing, and that the products of an order are locked
 * by id.
 */
import { describe, expect, it } from 'vitest';
import type { TxQuery } from './db';
import {
  lockOrderProducts,
  recordInitialStock,
  recordRefundRestock,
  recordReturnRestock,
  recordSale,
} from './inventoryLedger';

function recording() {
  const sql: { text: string; params: readonly unknown[] }[] = [];
  const tx: TxQuery = {
    async query<Row>(text: string, params: readonly unknown[] = []) {
      sql.push({ text, params });
      return [] as Row[];
    },
  };
  return { tx, sql };
}

describe('the movements the store writes on its own', () => {
  it('opens a product with its units and who created it, and writes nothing without units', async () => {
    const { tx, sql } = recording();
    await recordInitialStock(tx, 4, 0, 'staff');
    expect(sql).toEqual([]);
    await recordInitialStock(tx, 4, 6, 'staff');
    expect(sql[0].text).toContain("'INITIAL_STOCK', ?, 0, ?");
    expect(sql[0].params).toEqual([4, 6, 6, 'staff']);
  });

  it('locks the products of an order by id', async () => {
    const { tx, sql } = recording();
    await lockOrderProducts(tx, 9);
    expect(sql[0].text).toContain('ORDER BY p.id FOR UPDATE');
    expect(sql[0].params).toEqual([9]);
  });

  it('names an online sale and a counter sale, with the cashier when there is one', async () => {
    const { tx, sql } = recording();
    await recordSale(tx, { orderId: 9, type: 'ONLINE_SALE', actorId: null });
    await recordSale(tx, { orderId: 10, type: 'POS_SALE', actorId: 'cashier' });
    expect(sql.map(({ params }) => params)).toEqual([
      ['ONLINE_SALE', 'Venta en línea', null, 9],
      ['POS_SALE', 'Venta en mostrador', 'cashier', 10],
    ]);
  });

  it('records the units that come back from a refund and from a return, with their references', async () => {
    const { tx, sql } = recording();
    await recordRefundRestock(tx, 9);
    await recordReturnRestock(tx, {
      returnId: 3,
      orderId: 9,
      actorId: 'confirmer',
    });
    expect(sql[0].text).toContain("'ORDER_REFUND_RESTOCK'");
    expect(sql[0].params).toEqual([9]);
    expect(sql[1].text).toContain("'RETURN_RESTOCK'");
    expect(sql[1].params).toEqual([9, 'confirmer', 3]);
  });
});
