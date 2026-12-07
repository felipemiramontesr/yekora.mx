/**
 * «Volver a comprar» (FC 093 T1.3, T2.5): a past order is put in the bag line by line, always at
 * the price in force now with VAT included (LFPC Art. 7 Bis), never at the price it was paid. The
 * live quote says, for each line, whether the product is still sold, how many units there are and
 * what it costs today; this module decides what is added and tells the buyer what was not.
 *
 * @module
 */
import type { CartQuote } from '@/lib/cart/cartTypes';

/** What happens to one line of the old order (T1.3, in the order E, S, Q). */
type ReorderCode =
  | 'REORDER_LINE_ADDED'
  | 'REORDER_LINE_QTY_CAPPED'
  | 'REORDER_LINE_OUT_OF_STOCK'
  | 'REORDER_LINE_RETIRED';

/** What the gate reads of one line. */
interface ReorderLineInput {
  /** E: the product is still in the live catalog. */
  productActive: boolean;
  /** Units that can be bought now. */
  availableStock: number;
  /** Units the old order had. */
  requestedQty: number;
}

/**
 * The gate of one line: retired before out of stock before capped.
 *
 * @param line - What the live catalog says and what the order asked.
 * @returns The code of the line.
 */
function evaluateReorderLine(line: ReorderLineInput): ReorderCode {
  if (!line.productActive) return 'REORDER_LINE_RETIRED';
  if (line.availableStock <= 0) return 'REORDER_LINE_OUT_OF_STOCK';
  if (line.requestedQty > line.availableStock) return 'REORDER_LINE_QTY_CAPPED';
  return 'REORDER_LINE_ADDED';
}

/** One line of the plan: what to add, or why nothing. */
interface ReorderOutcome {
  sku: string;
  /** What the gate decided. */
  code: ReorderCode;
  /** Units to add: the order's, the available ones when capped, or none. */
  addQuantity: number;
  /** Units the old order had. */
  requestedQuantity: number;
  /** The product's name today, when the catalog still has it. */
  name: string | null;
}

/**
 * The plan of a reorder from the live quote of its lines.
 *
 * @param lines - The lines of the old order.
 * @param quote - The live quote of those lines.
 * @returns One outcome per line, in the order's order. A line the quote did not answer is retired.
 */
export function planReorder(
  lines: readonly { sku: string; quantity: number }[],
  quote: CartQuote
): ReorderOutcome[] {
  return lines.map(({ sku, quantity }) => {
    const live = quote.items.find((item) => item.sku === sku);
    const available = live?.availableQuantity ?? 0;
    const code = evaluateReorderLine({
      productActive: live !== undefined && live.stockStatus !== 'unavailable',
      availableStock: available,
      requestedQty: quantity,
    });
    const addable =
      code === 'REORDER_LINE_ADDED' || code === 'REORDER_LINE_QTY_CAPPED';
    return {
      sku,
      code,
      addQuantity: addable ? Math.min(quantity, available) : 0,
      requestedQuantity: quantity,
      name: live?.name ?? null,
    };
  });
}
