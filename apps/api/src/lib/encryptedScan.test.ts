/**
 * FC 105 evidence of the search of what SQL cannot read (T1.4, `EncryptedBatchScanGate(M, B)`),
 * through the scan that obeys it: M (matches missing and the table goes on) and B (under the cap
 * of 2 000 rows read) choose between a full page, a page cut by the cap, and one more batch.
 */
import { describe, expect, it, vi } from 'vitest';
import { scanPage } from './encryptedScan';

/** The most rows one request reads (T1.4, B). */
const SCAN_CAP_ROWS = 2000;

/** A table of `size` rows with ids 1…size, where every `every`-th row matches. */
function table(size: number, every: number) {
  const read = vi.fn(async (after: number | null, count: number) => {
    const from = (after ?? 0) + 1;
    const to = Math.min(size, from + count - 1);
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => ({
      id: from + i,
    }));
  });
  return {
    read,
    keyOf: (row: { id: number }) => row.id,
    matches: (row: { id: number }) => row.id % every === 0,
  };
}

describe('scanPage', () => {
  it('fills the page inside a batch and continues from its last match', async () => {
    const source = table(1000, 3);
    const page = await scanPage(source, null, 4, 50);
    expect(page.rows.map((row) => row.id)).toEqual([3, 6, 9, 12]);
    expect(page).toMatchObject({
      last: { id: 12 },
      hasMore: true,
      truncated: false,
    });
    expect(source.read).toHaveBeenCalledTimes(1);
    const next = await scanPage(source, 12, 2, 50);
    expect(next.rows.map((row) => row.id)).toEqual([15, 18]);
  });

  it('ends with the table: what it found, nothing more', async () => {
    const source = table(25, 10);
    const page = await scanPage(source, null, 5, 10);
    expect(page.rows.map((row) => row.id)).toEqual([10, 20]);
    expect(page).toMatchObject({
      last: null,
      hasMore: false,
      truncated: false,
    });
  });

  it('ends on a batch that comes back exactly empty', async () => {
    const source = table(20, 7);
    const page = await scanPage(source, null, 5, 10);
    expect(page.rows.map((row) => row.id)).toEqual([7, 14]);
    expect(page.truncated).toBe(false);
    expect(source.read).toHaveBeenCalledTimes(3);
  });

  it('stops at the cap with what it found and the last row it read', async () => {
    const source = table(10 * SCAN_CAP_ROWS, 1500);
    const page = await scanPage(source, null, 5, 300);
    expect(page.rows.map((row) => row.id)).toEqual([1500]);
    expect(page).toMatchObject({
      last: { id: SCAN_CAP_ROWS },
      hasMore: true,
      truncated: true,
    });
    const read = source.read.mock.calls.reduce(
      (total, [, count]) => total + count,
      0
    );
    expect(read).toBe(SCAN_CAP_ROWS);
  });

  it('reads 200 rows a batch by default', async () => {
    const source = table(100, 1000);
    await scanPage(source, null, 5);
    expect(source.read).toHaveBeenCalledWith(null, 200);
  });
});

describe('scanPage · the rows of T1.4 (M, B)', () => {
  it('¬M at the cap: a page that fills on row 2 000 is whole, not cut', async () => {
    const page = await scanPage(table(5000, 400), null, 5, 500);
    expect(page.rows.map((row) => row.id)).toEqual([
      400, 800, 1200, 1600, 2000,
    ]);
    expect(page).toMatchObject({ hasMore: true, truncated: false });
  });

  it('M ∧ B: reads one more batch while matches are missing under the cap', async () => {
    const source = table(1000, 30);
    const page = await scanPage(source, null, 3, 20);
    expect(page.rows.map((row) => row.id)).toEqual([30, 60, 90]);
    expect(source.read).toHaveBeenCalledTimes(5);
  });

  it('M ∧ ¬B: matches still missing at the cap cut the page', async () => {
    const page = await scanPage(table(5000, 999), null, 5, 500);
    expect(page.rows.map((row) => row.id)).toEqual([999, 1998]);
    expect(page.truncated).toBe(true);
  });
});
