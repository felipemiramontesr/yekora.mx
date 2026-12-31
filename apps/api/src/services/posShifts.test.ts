/**
 * FC 146 T1.4: what the count of the pending cash returns asks of the database. The 16 rows run
 * against real SQL in `db.integration.test.ts`; here, the shape that keeps the count blind.
 */
import { describe, expect, it } from 'vitest';
import type { TxQuery } from './db';
import { pendingCashReturns } from './posShifts';

describe('the cash returns still to be paid (FC 146 T1.4)', () => {
  it('counts by store and cash method, and asks for no amount and no person', async () => {
    const asked: [string, unknown[] | undefined][] = [];
    const db = {
      query: async (sql: string, params?: unknown[]) => {
        asked.push([sql, params]);
        return [{ pending: '3' }];
      },
    } as unknown as TxQuery;
    expect(await pendingCashReturns(db, 7)).toBe(3);
    const [[sql, params]] = asked;
    expect(params).toEqual([7, 5]);
    expect(sql).toContain("('REQUESTED', 'PREPARED', 'REFUNDING')");
    expect(sql).not.toMatch(/cents|name|email|SELECT \*/i);
  });
});
