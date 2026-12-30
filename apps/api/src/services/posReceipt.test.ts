/**
 * FC 126 evidence of the counter's receipt (T1.2, T2.3): the days to return printed on the paper
 * are the ones of the store's only window, on both widths of paper.
 */
import { describe, expect, it } from 'vitest';
import type { TxQuery } from './db';
import { posReceipt } from './posReceipt';

const NUMBER = 'YEK-2026-ABCD1234';

/** A database with one cash sale of one product. */
const db = {
  query: async (sql: string) =>
    sql.startsWith('SELECT id, paid_at')
      ? [
          {
            id: 7,
            paid_at: new Date('2026-12-23T18:00:00Z'),
            items_base_mxn_cents: 100000,
            items_tax_mxn_cents: 16000,
            total_mxn_cents: 116000,
            pos_tendered_mxn_cents: 120000,
            pos_change_mxn_cents: 4000,
            pos_terminal_last_four: null,
          },
        ]
      : [
          {
            sku: 'TENT',
            name_es: 'Casa de campaña',
            quantity: 1,
            line_total_mxn_cents: 116000,
          },
        ],
} as unknown as TxQuery;

describe('posReceipt (FC 126 T2.3)', () => {
  it.each([80, 58] as const)(
    'prints the window of 30 days on %s mm paper',
    async (width) => {
      const receipt = await posReceipt(db, NUMBER, width);
      expect(receipt?.lines.at(-1)?.trim()).toBe(
        'Devoluciones: 30 dias naturales'
      );
    }
  );
});

describe('posReceipt printed again (FC 145 T2.3)', () => {
  it.each([80, 58] as const)(
    'says REIMPRESION under its title on %s mm paper, and changes nothing else',
    async (width) => {
      const first = (await posReceipt(db, NUMBER, width))!.lines;
      const again = (await posReceipt(db, NUMBER, width, true))!.lines;
      expect(first.join('\n')).not.toContain('REIMPRESION');
      expect(again[2].trim()).toBe('REIMPRESION');
      expect(again.toSpliced(2, 1)).toEqual(first);
    }
  );
});
