/**
 * Pagination by cursor (FC 084, T1.3, Q02): a list continues after the last row it showed, never
 * by skipping rows, so a deep page costs what the first one does.
 *
 * The cursor is the sort key of that row, as base64url of a small JSON object. It is not a secret
 * and grants nothing: the route still applies its permission and filters, and the values reach SQL
 * as bound parameters.
 *
 * Queries spell the comparison out, `(ts < ? OR (ts = ? AND id < ?))`: MariaDB does not read a
 * range from `(ts, id) < (?, ?)`.
 *
 * @module
 */
import { z } from 'zod';

/** The longest cursor accepted: a name of 200 accented characters fits with room to spare. */
const CURSOR_MAX = 1200;

/** The sort key of a list that goes from the newest back: its instant and its id. */
export const timeCursorSchema = z.strictObject({
  t: z.iso.datetime(),
  i: z.number().int().positive(),
});

/** The sort key of a list by name: the name and the id that breaks a tie. */
export const nameCursorSchema = z.strictObject({
  k: z.string().max(200),
  i: z.number().int().positive(),
});

/**
 * The sort key of the stock list (FC 127): the name and the id of the product and, since the same
 * product shows once per store, the store.
 */
export const stockCursorSchema = nameCursorSchema.extend({
  l: z.number().int().positive(),
});

/**
 * Writes a sort key as an opaque cursor.
 *
 * @param key - The values of the last row.
 * @returns The cursor.
 */
function encodeCursor(key: object): string {
  return Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');
}

/** Reads a cursor against the shape of its list; null when it is not one of that list. */
function decodeCursor<T>(schema: z.ZodType<T>, raw: string): T | null {
  if (raw.length > CURSOR_MAX || !/^[\w-]+$/.test(raw)) return null;
  try {
    const text = Buffer.from(raw, 'base64url').toString('utf8');
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Why the query of a list was refused (T1.3), in the order it is judged. */
type ListRefusal = 'INVALID_QUERY_PARAMS' | 'INVALID_LIMIT' | 'INVALID_CURSOR';

/** What a list accepts: its filters, its page size and the shape of its cursor. */
interface ListRules<Filters, Key> {
  /** The filters, as a strict object that also names `limit` and `cursor`. */
  query: z.ZodType<Filters>;
  /** The page size when none is asked. */
  defaultLimit: number;
  /** The largest page. */
  maxLimit: number;
  /** The sort key of this list. */
  cursor: z.ZodType<Key>;
}

/** The query of a list, judged. */
type ListQuery<Filters, Key> =
  | { ok: true; filters: Filters; limit: number; cursor: Key | null }
  | { ok: false; code: ListRefusal };

/**
 * Judges the query of a list (T1.3): first that it names only what the list knows, so an old
 * `page` or `offset` is refused rather than ignored; then the page size; then the cursor.
 *
 * @param raw - The query as received.
 * @param rules - What this list accepts.
 * @returns The filters, size and cursor, or the first refusal.
 */
export function judgeListQuery<Filters, Key>(
  raw: unknown,
  rules: ListRules<Filters, Key>
): ListQuery<Filters, Key> {
  const parsed = rules.query.safeParse(raw);
  // The schema also bounds `limit` and `cursor`; a fault only there is named further down.
  const issues = parsed.success ? [] : parsed.error.issues;
  if (issues.some(({ path }) => path[0] !== 'limit')) {
    return { ok: false, code: 'INVALID_QUERY_PARAMS' };
  }
  const given = raw as { limit?: unknown; cursor?: string };
  const limit = Number(given.limit ?? rules.defaultLimit);
  if (!parsed.success || limit > rules.maxLimit) {
    return { ok: false, code: 'INVALID_LIMIT' };
  }
  const cursor =
    given.cursor === undefined
      ? null
      : decodeCursor(rules.cursor, given.cursor);
  if (given.cursor !== undefined && cursor === null) {
    return { ok: false, code: 'INVALID_CURSOR' };
  }
  return { ok: true, filters: parsed.data, limit, cursor };
}

/**
 * Cuts the answer of a query that asked for one row more than the page: that row only says
 * whether there is a next page.
 *
 * @param rows - Up to `limit + 1` rows.
 * @param limit - The page size.
 * @param keyOf - The sort key of a row.
 * @returns The page and the cursor that continues it.
 */
export function pageOf<Row>(
  rows: readonly Row[],
  limit: number,
  keyOf: (row: Row) => object
): {
  rows: readonly Row[];
  nextCursor: string | null;
  hasMore: boolean;
  limit: number;
} {
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  return {
    rows: page,
    nextCursor: hasMore ? encodeCursor(keyOf(page.at(-1) as Row)) : null,
    hasMore,
    limit,
  };
}

/**
 * The answer of a list that scanned for what SQL cannot read (FC 105 T1.4): the rows it found, the
 * cursor that goes on from where it stopped, and whether its cap cut it.
 *
 * @param scan - What the scan found and where it stopped.
 * @param limit - The page size.
 * @param keyOf - The sort key of a row.
 * @returns The page, as every list answers it, with `truncated`.
 */
export function pageOfScan<Row>(
  scan: {
    rows: readonly Row[];
    last: Row | null;
    hasMore: boolean;
    truncated: boolean;
  },
  limit: number,
  keyOf: (row: Row) => object
): {
  rows: readonly Row[];
  nextCursor: string | null;
  hasMore: boolean;
  limit: number;
  truncated: boolean;
} {
  return {
    rows: scan.rows,
    nextCursor: scan.last === null ? null : encodeCursor(keyOf(scan.last)),
    hasMore: scan.hasMore,
    limit,
    truncated: scan.truncated,
  };
}
