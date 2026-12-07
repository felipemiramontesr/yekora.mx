/**
 * FC 093 T2.1 and T2.5 evidence: the 8 rows of the gate of a reordered line, and the plan built
 * from a live quote (the price is never read from the old order).
 */
import { describe, expect, it } from 'vitest';
import type { CartQuote } from '@/lib/cart/cartTypes';
import { planReorder } from './reorder';

const live = (
  sku: string,
  stockStatus: CartQuote['items'][number]['stockStatus'],
  availableQuantity: number
) =>
  ({
    sku,
    name: `Producto ${sku}`,
    stockStatus,
    availableQuantity,
  }) as CartQuote['items'][number];

describe('the gate of a reordered line (T1.3, 8 rows)', () => {
  it.each([
    [true, 5, 2, 'REORDER_LINE_ADDED'],
    [true, 5, 9, 'REORDER_LINE_QTY_CAPPED'],
    [true, 0, 2, 'REORDER_LINE_OUT_OF_STOCK'],
    [true, 0, 9, 'REORDER_LINE_OUT_OF_STOCK'],
    [false, 5, 2, 'REORDER_LINE_RETIRED'],
    [false, 5, 9, 'REORDER_LINE_RETIRED'],
    [false, 0, 2, 'REORDER_LINE_RETIRED'],
    [false, 0, 9, 'REORDER_LINE_RETIRED'],
  ] as const)(
    'active=%s stock=%i asked=%i → %s',
    (productActive, availableStock, requestedQty, code) => {
      const quote = {
        items: [
          live(
            'A',
            productActive ? 'available' : 'unavailable',
            availableStock
          ),
        ],
      } as CartQuote;
      const [line] = planReorder([{ sku: 'A', quantity: requestedQty }], quote);
      expect(line.code).toBe(code);
    }
  );
});

describe('planReorder (T2.5)', () => {
  it('adds, caps, skips the out of stock and the retired, and tells each by name', () => {
    const quote = {
      items: [
        live('A', 'available', 10),
        live('B', 'low_stock', 2),
        live('C', 'out_of_stock', 0),
        live('D', 'unavailable', 0),
      ],
    } as CartQuote;
    const plan = planReorder(
      [
        { sku: 'A', quantity: 3 },
        { sku: 'B', quantity: 5 },
        { sku: 'C', quantity: 1 },
        { sku: 'D', quantity: 1 },
        { sku: 'E', quantity: 4 },
      ],
      quote
    );
    expect(plan.map((line) => [line.sku, line.code, line.addQuantity])).toEqual(
      [
        ['A', 'REORDER_LINE_ADDED', 3],
        ['B', 'REORDER_LINE_QTY_CAPPED', 2],
        ['C', 'REORDER_LINE_OUT_OF_STOCK', 0],
        ['D', 'REORDER_LINE_RETIRED', 0],
        ['E', 'REORDER_LINE_RETIRED', 0],
      ]
    );
    expect(plan[1]).toMatchObject({ requestedQuantity: 5, name: 'Producto B' });
    expect(plan[4].name).toBeNull();
  });
});
