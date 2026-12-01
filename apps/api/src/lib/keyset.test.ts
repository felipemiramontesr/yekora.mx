/**
 * FC 084 evidence of the pagination by cursor: the gate of T1.3 over its eight rows, a cursor
 * that survives accents and refuses anything else, and the extra row that says there is more.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  judgeListQuery,
  nameCursorSchema,
  pageOf,
  timeCursorSchema,
} from './keyset';

/** The cursor a page hands out for a key, written the way the library does it. */
const encodeCursor = (key: object) =>
  Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');
/** The longest cursor the gate accepts (FC 084 T1.3). */
const CURSOR_MAX = 1200;

const query = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().optional(),
  q: z.string().optional(),
});
const rules = {
  query,
  defaultLimit: 50,
  maxLimit: 100,
  cursor: nameCursorSchema,
};
const judge = (raw: unknown) => judgeListQuery(raw, rules);
const good = encodeCursor({ k: 'Mochila', i: 3 });

describe('T1.3 KeysetCursorGate(S, L, C)', () => {
  const rows = [true, false].flatMap((s) =>
    [true, false].flatMap((l) => [true, false].map((c) => [s, l, c] as const))
  );

  it.each(rows)('S=%s L=%s C=%s', (s, l, c) => {
    const outcome = judge({
      ...(s ? {} : { page: '2' }),
      limit: l ? '10' : '101',
      cursor: c ? good : '???',
    });
    if (!s) {
      expect(outcome).toEqual({ ok: false, code: 'INVALID_QUERY_PARAMS' });
    } else if (!l) {
      expect(outcome).toEqual({ ok: false, code: 'INVALID_LIMIT' });
    } else if (!c) {
      expect(outcome).toEqual({ ok: false, code: 'INVALID_CURSOR' });
    } else {
      expect(outcome).toMatchObject({
        ok: true,
        limit: 10,
        cursor: { k: 'Mochila', i: 3 },
      });
    }
  });

  it('takes the default size and no cursor when neither is asked', () => {
    expect(judge({ q: 'moch' })).toEqual({
      ok: true,
      filters: { q: 'moch' },
      limit: 50,
      cursor: null,
    });
  });

  it('refuses the old paging of offsets and a size that is not a number', () => {
    for (const raw of [{ offset: '10' }, { pageSize: '10' }]) {
      expect(judge(raw)).toEqual({ ok: false, code: 'INVALID_QUERY_PARAMS' });
    }
    expect(judge({ limit: 'many' })).toEqual({
      ok: false,
      code: 'INVALID_LIMIT',
    });
  });

  it('refuses a size within the schema but above the list', () => {
    expect(judgeListQuery({ limit: '60' }, { ...rules, maxLimit: 50 })).toEqual(
      { ok: false, code: 'INVALID_LIMIT' }
    );
  });
});

describe('the cursor', () => {
  it('holds a name of 200 accented characters under its limit', () => {
    const key = { k: 'á'.repeat(200), i: 4_294_967_295 };
    const cursor = encodeCursor(key);
    expect(cursor.length).toBeGreaterThan(512);
    expect(cursor.length).toBeLessThanOrEqual(CURSOR_MAX);
    expect(judge({ cursor })).toMatchObject({ ok: true, cursor: key });
  });

  it.each([
    ['too long', 'a'.repeat(CURSOR_MAX + 1)],
    ['not base64url', 'a b'],
    ['empty', ''],
    ['not JSON', Buffer.from('{k').toString('base64url')],
    ['another list', encodeCursor({ t: '2026-11-30T00:00:00.000Z', i: 1 })],
    ['an extra field', encodeCursor({ k: 'a', i: 1, x: 1 })],
    ['a negative id', encodeCursor({ k: 'a', i: -1 })],
  ])('refuses one that is %s', (_case, cursor) => {
    expect(judge({ cursor })).toEqual({ ok: false, code: 'INVALID_CURSOR' });
  });

  it('reads the instant of a list by date', () => {
    const key = { t: '2026-11-30T12:00:00.000Z', i: 9 };
    expect(
      judgeListQuery(
        { cursor: encodeCursor(key) },
        { ...rules, cursor: timeCursorSchema }
      )
    ).toMatchObject({ ok: true, cursor: key });
  });
});

describe('pageOf', () => {
  const keyOf = (row: number) => ({ i: row });

  it('keeps the page and points after its last row when one more came', () => {
    expect(pageOf([1, 2, 3], 2, keyOf)).toEqual({
      rows: [1, 2],
      nextCursor: encodeCursor({ i: 2 }),
      hasMore: true,
      limit: 2,
    });
  });

  it('says there is nothing after the last page', () => {
    expect(pageOf([1, 2], 2, keyOf)).toEqual({
      rows: [1, 2],
      nextCursor: null,
      hasMore: false,
      limit: 2,
    });
  });
});
