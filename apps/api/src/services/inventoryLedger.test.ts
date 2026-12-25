/**
 * FC 084 T2.1 evidence of the writes of the ledger that no person asks for: what each one binds,
 * that a product born without units writes nothing, and that the stock of an order is locked in
 * its store, after its products and by id (FC 127).
 */
import { describe, expect, it } from 'vitest';
import type { TxQuery } from './db';
import {
  lockOrderStock,
  lockReturnRestockStock,
  lockStoreStock,
  recordInitialStock,
  recordRefundRestock,
  recordReturnRestock,
  recordSale,
  recordTransfer,
} from './inventoryLedger';

function recording(answers: Record<string, unknown[]> = {}) {
  const sql: { text: string; params: readonly unknown[] }[] = [];
  const tx: TxQuery = {
    async query<Row>(text: string, params: readonly unknown[] = []) {
      sql.push({ text, params });
      const key = Object.keys(answers).find((start) => text.startsWith(start));
      return (key === undefined ? [] : answers[key]) as Row[];
    },
  };
  return { tx, sql };
}

describe('the movements the store writes on its own', () => {
  it('opens a product with its units and who created it, and writes nothing without units', async () => {
    const { tx, sql } = recording({
      'SELECT id FROM store_locations': [{ id: 8 }],
    });
    await recordInitialStock(tx, 4, 0, 'staff');
    expect(sql).toEqual([]);
    await recordInitialStock(tx, 4, 6, 'staff');
    // The web warehouse receives it (FC 127 P3), whatever its id.
    expect(sql[1].text).toContain('INSERT INTO location_stock');
    expect(sql[1].params).toEqual([8, 4, 6]);
    expect(sql[2].text).toContain("'INITIAL_STOCK', ?, 0, ?");
    expect(sql[2].params).toEqual([8, 4, 6, 6, 'staff']);
  });

  it('locks the products of some orders and then their stock, each in its store', async () => {
    const { tx, sql } = recording({
      'SELECT DISTINCT o.location_id': [
        { location_id: 8, product_id: 5 },
        { location_id: 8, product_id: 3 },
        { location_id: 2, product_id: 5 },
      ],
    });
    await lockOrderStock(tx, [9, 10]);
    expect(sql[1].text).toContain('ORDER BY id LOCK IN SHARE MODE');
    expect(sql[1].params).toEqual([[5, 3]]);
    expect(sql[2].text).toContain(
      'ORDER BY location_id, product_id FOR UPDATE'
    );
    expect(sql[2].params).toEqual([
      [8, 2],
      [5, 3],
    ]);
  });

  it('locks nothing for an order without lines', async () => {
    const { tx, sql } = recording();
    await lockOrderStock(tx, [9]);
    expect(sql).toHaveLength(1);
  });

  it('locks what a store has of some products, by id, and opens the missing rows only when asked (FC 131)', async () => {
    const held = [
      { product_id: '3', stock: '8', reserved_stock: '2' },
      { product_id: 5, stock: 0, reserved_stock: 0 },
    ];
    const { tx, sql } = recording({ 'SELECT product_id, stock': held });
    await expect(lockStoreStock(tx, 8, [5, 3])).resolves.toEqual(
      new Map([
        [3, { stock: 8, reserved: 2 }],
        [5, { stock: 0, reserved: 0 }],
      ])
    );
    expect(sql.map(({ params }) => params)).toEqual([[[3, 5]], [8, [3, 5]]]);
    expect(sql[0].text).toMatch(/ORDER BY id LOCK IN SHARE MODE$/);
    expect(sql[1].text).toMatch(/ORDER BY product_id FOR UPDATE$/);
    await lockStoreStock(tx, 8, [5, 3], true);
    expect(sql[3].text).toContain('ON DUPLICATE KEY UPDATE');
    expect(sql[3].params).toEqual([
      [
        [8, 3],
        [8, 5],
      ],
    ]);
  });

  it('locks the stock of the store that received a return, and nothing without products (FC 131)', async () => {
    const empty = recording();
    await lockReturnRestockStock(empty.tx, 3);
    expect(empty.sql).toHaveLength(1);
    const { tx, sql } = recording({
      'SELECT DISTINCT r.location_id': [
        { location_id: '8', product_id: '5' },
        { location_id: '8', product_id: '3' },
      ],
    });
    await lockReturnRestockStock(tx, 3);
    expect(sql[2].text).toContain('INSERT INTO location_stock');
    expect(sql[3].params).toEqual([8, [3, 5]]);
  });

  it('records each end of a transfer, with its number as the reason (FC 131)', async () => {
    const { tx, sql } = recording();
    await recordTransfer(tx, {
      transferId: 6,
      type: 'TRANSFER_OUT',
      actorId: 'sender',
    });
    await recordTransfer(tx, {
      transferId: 6,
      type: 'TRANSFER_IN',
      actorId: 'receiver',
    });
    expect(sql[0].text).toContain("'TRANSFER_OUT', -CAST(");
    expect(sql[0].params).toEqual(['Traspaso #6', 'sender', 6]);
    // A product of which nothing arrived enters nowhere.
    expect(sql[1].text).toMatch(/quantity_received > 0$/);
    expect(sql[1].params).toEqual(['Traspaso #6', 'receiver', 6]);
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
