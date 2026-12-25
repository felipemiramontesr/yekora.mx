/**
 * FC 105 F2 evidence of the search of the returns board (T1.4): the words find what SQL found (the
 * order's number, the stage and the reason in words, the comment, a SKU, the account) and, in
 * memory, the buyer's name or e-mail its order keeps encrypted, never a value that does not
 * decrypt; the stage and the reason are read in the language asked.
 */
import { describe, expect, it } from 'vitest';
import { encryptPii } from './checkoutCrypto';
import type { Db } from './db';
import { orderSearchOf } from './orderReads';
import { listReturns } from './returnsService';

const KEY = Buffer.alloc(32, 9);
const SECRETS = { piiKey: KEY, emailPepper: 'p'.repeat(32) };

/** A request as the board's search reads it, with its order's buyer encrypted. */
const row = (id: number, name: string, sqlHit: 0 | 1) => {
  const number = `YEK-2026-${String(id).padStart(8, '0')}`;
  return {
    id,
    order_number: number,
    status: 'REQUESTED',
    reason: 'DEFECT',
    comment: null,
    refund_mxn_cents: null,
    restock: null,
    created_at: new Date(Date.UTC(2026, 10, 30 - id)),
    prepared_at: null,
    confirmed_at: null,
    channel: 'web',
    location_id: 4,
    order_location_id: 7,
    items_total_mxn_cents: 1000,
    discount_mxn_cents: 0,
    sql_hit: sqlHit,
    customer_name_enc: encryptPii(KEY, number, 'customer_name', name),
    customer_email_enc: encryptPii(KEY, number, 'customer_email', 'x@y.mx'),
  };
};

/** A database that answers the board's search from a fixed list by keyset, and no lines. */
function scanDb(rows: ReturnType<typeof row>[]) {
  const reads: unknown[][] = [];
  const db = {
    async query<Row>(text: string, params: readonly unknown[] = []) {
      if (!text.includes('sql_hit')) return [] as Row[];
      reads.push([...params]);
      const [at, , , id, size] = params.slice(-5) as [
        Date | null,
        unknown,
        unknown,
        number | null,
        number,
      ];
      return rows
        .filter((one) => at === null || one.id > (id as number))
        .slice(0, size) as Row[];
    },
  } as unknown as Db;
  return { db, reads };
}

const board = {
  locationIds: [4],
  status: null,
  includeBlocked: false,
  channel: null,
  limit: 5,
  cursor: null,
} as const;

/** The board's search of the words, in a language. */
const searchOf = (
  q: string,
  lang: 'es-MX' | 'en' | undefined,
  secrets: typeof SECRETS | null = SECRETS
) => {
  const search = orderSearchOf(q, lang, secrets);
  return search === null ? null : { ...search, lang };
};

describe('the board’s search of returns (FC 105 F2, T1.4)', () => {
  const rows = [
    row(1, 'Ana Ruiz', 0),
    row(2, 'María López', 0),
    row(3, 'Luis Pérez', 1),
  ];

  it('finds the buyer kept encrypted, without accents or case, and what SQL found', async () => {
    const { db } = scanDb(rows);
    const page = await listReturns(db, board, searchOf('MARIA', 'es-MX'));
    expect(page.items.map((item) => item.orderNumber)).toEqual([
      'YEK-2026-00000002',
      'YEK-2026-00000003',
    ]);
    expect(page.items.map((item) => item.locationId)).toEqual([4, 4]);
    expect(page.items.map((item) => item.orderLocationId)).toEqual([7, 7]);
    expect(page).toMatchObject({ hasMore: false, truncated: false });
  });

  it('reads the stage and the reason in the language asked, and nothing encrypted without the key', async () => {
    const { db, reads } = scanDb(rows);
    const page = await listReturns(
      db,
      { ...board, status: 'REQUESTED', includeBlocked: true },
      searchOf('defectuoso', 'es-MX', null)
    );
    expect(page.items.map((item) => item.orderNumber)).toEqual([
      'YEK-2026-00000003',
    ]);
    expect(reads[0].slice(0, 3)).toEqual(['%defectuoso%', [''], ['DEFECT']]);
    expect(reads[0].slice(8, 16)).toEqual([
      [''],
      [4],
      [4],
      'REQUESTED',
      'REQUESTED',
      null,
      null,
      1,
    ]);
    await listReturns(db, board, searchOf('Refunded', 'en'));
    expect(reads[1].slice(1, 3)).toEqual([['REFUNDED'], ['']]);
  });

  it('finds a request by the channel its order was sold on, in words, and keeps to one channel (FC 105 F3b)', async () => {
    const { db, reads } = scanDb(rows);
    await listReturns(db, board, searchOf('mostrador', 'es-MX'));
    expect(reads[0][8]).toEqual(['pos']);
    await listReturns(db, board, searchOf('online', 'en'));
    expect(reads[1][8]).toEqual(['online']);
    await listReturns(
      db,
      { ...board, channel: 'pos' },
      searchOf('YEK', 'es-MX')
    );
    expect(reads[2].slice(13, 15)).toEqual(['pos', 'pos']);
  });

  it('goes on past a batch with no match, from where the batch ended', async () => {
    const many = Array.from({ length: 250 }, (_, at) =>
      row(at + 1, 'Ana Ruiz', at === 249 ? 1 : 0)
    );
    const { db, reads } = scanDb(many);
    const page = await listReturns(db, board, searchOf('zzz', 'es-MX'));
    expect(page.items.map((item) => item.orderNumber)).toEqual([
      'YEK-2026-00000250',
    ]);
    expect(reads).toHaveLength(2);
    expect(reads[1].slice(-5, -1)).toEqual([
      many[199].created_at,
      many[199].created_at,
      many[199].created_at,
      200,
    ]);
  });
});
