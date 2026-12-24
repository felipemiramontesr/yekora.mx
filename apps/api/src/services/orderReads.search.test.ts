/**
 * FC 105 F2 evidence of the search of orders (T1.1, T1.4): the words become a pattern, the codes of
 * the statuses and methods that read as them, and, for the panel, the hash of a whole e-mail; the
 * panel's search finds what SQL found and, in memory, the buyer's name or e-mail it keeps
 * encrypted, never a value that does not decrypt.
 */
import { describe, expect, it } from 'vitest';
import { emailHmac, encryptPii } from './checkoutCrypto';
import type { Db } from './db';
import { listOrders, orderSearchOf } from './orderReads';

const KEY = Buffer.alloc(32, 9);
const PEPPER = 'p'.repeat(32);
const SECRETS = { piiKey: KEY, emailPepper: PEPPER };

describe('orderSearchOf (T1.1)', () => {
  it('lists every order without words, or with blanks only', () => {
    expect(orderSearchOf(undefined, undefined, null)).toBeNull();
    expect(orderSearchOf('   ', 'es-MX', SECRETS)).toBeNull();
  });

  it('reads the words of a status and a method in the language asked, or in both', () => {
    expect(orderSearchOf('enviado', 'es-MX', null)).toMatchObject({
      text: 'enviado',
      pattern: '%enviado%',
      statuses: ['SHIPPED'],
      methods: [''],
      emailHmac: null,
      piiKey: null,
    });
    expect(orderSearchOf('enviado', 'en', null)?.statuses).toEqual(['']);
    expect(orderSearchOf('OXXO', undefined, null)?.methods).toEqual(['OXXO']);
    expect(orderSearchOf('pago', undefined, null)?.statuses).toEqual(
      expect.arrayContaining(['PENDING_PAYMENT'])
    );
  });

  it('finds a whole e-mail by its hash in the panel, never in a buyer’s own list', () => {
    expect(
      orderSearchOf(' Ana@Correo.MX ', undefined, SECRETS)?.emailHmac
    ).toEqual(emailHmac(PEPPER, 'Ana@Correo.MX'));
    expect(orderSearchOf('ana@', undefined, SECRETS)?.emailHmac).toBeNull();
    expect(
      orderSearchOf('ana@correo.mx', undefined, null)?.emailHmac
    ).toBeNull();
  });
});

/** An order row as the panel's search reads it. */
const row = (
  id: number,
  name: string | Buffer,
  email: string,
  sqlHit: 0 | 1
) => {
  const number = `YEK-2026-${String(id).padStart(8, '0')}`;
  return {
    id,
    order_number: number,
    status: 'PAID',
    method: 'CARD',
    items_total_mxn_cents: '1000',
    shipping_total_mxn_cents: '0',
    total_mxn_cents: '1000',
    created_at: new Date(Date.UTC(2026, 10, 30 - id)),
    expires_at: new Date(Date.UTC(2026, 10, 30)),
    paid_at: null,
    is_test: 0,
    location_id: 4,
    sql_hit: sqlHit,
    customer_name_enc:
      typeof name === 'string'
        ? encryptPii(KEY, number, 'customer_name', name)
        : name,
    customer_email_enc: encryptPii(KEY, number, 'customer_email', email),
  };
};

/** A database that answers the panel's search from a fixed list, newest first, by keyset. */
function scanDb(rows: ReturnType<typeof row>[]) {
  const reads: unknown[][] = [];
  const db = {
    async query<Row>(_text: string, params: readonly unknown[] = []) {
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

const panel = { locationIds: [4], status: null, includeBlocked: false };

describe('the panel’s search of orders (T1.4)', () => {
  const rows = [
    row(1, 'Ana Ruiz', 'ana@correo.mx', 0),
    row(2, 'María López', 'mlopez@correo.mx', 0),
    row(3, Buffer.from('not a ciphertext'), 'x@correo.mx', 0),
    row(4, 'Luis Pérez', 'luis@correo.mx', 1),
    row(5, 'Marisol Díaz', 'sol@correo.mx', 0),
  ];

  it('finds the buyer’s encrypted name without accents or case, and what SQL found', async () => {
    const { db } = scanDb(rows);
    const search = orderSearchOf('MARIA', undefined, SECRETS);
    const page = await listOrders(
      db,
      panel,
      { limit: 5, cursor: null },
      search
    );
    expect(page.items.map((item) => item.orderNumber)).toEqual([
      'YEK-2026-00000002',
      'YEK-2026-00000004',
    ]);
    expect(page).toMatchObject({
      hasMore: false,
      nextCursor: null,
      truncated: false,
    });
  });

  it('finds the encrypted e-mail, skips a value that does not decrypt, and goes on from the last match of a full page', async () => {
    const { db } = scanDb(rows);
    const search = orderSearchOf('correo.mx', undefined, SECRETS);
    const page = await listOrders(
      db,
      panel,
      { limit: 2, cursor: null },
      search
    );
    expect(page.items.map((item) => item.orderNumber)).toEqual([
      'YEK-2026-00000001',
      'YEK-2026-00000002',
    ]);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).not.toBeNull();
  });

  it('reads nothing encrypted without the key: only what SQL found', async () => {
    const { db } = scanDb(rows);
    const search = orderSearchOf('maria', undefined, null);
    const page = await listOrders(
      db,
      panel,
      { limit: 5, cursor: null },
      search
    );
    expect(page.items.map((item) => item.orderNumber)).toEqual([
      'YEK-2026-00000004',
    ]);
  });

  it('goes on after the cursor it was given, blocked orders included when asked', async () => {
    const { db, reads } = scanDb(rows);
    const search = orderSearchOf('correo.mx', undefined, SECRETS);
    const page = await listOrders(
      db,
      { locationIds: [4], status: 'PAID', includeBlocked: true },
      { limit: 5, cursor: { t: '2026-11-28T00:00:00.000Z', i: 2 } },
      search
    );
    expect(page.items.map((item) => item.orderNumber)).toEqual([
      'YEK-2026-00000004',
      'YEK-2026-00000005',
    ]);
    // Each row says its store (FC 127 O4).
    expect(page.items.map((item) => item.locationId)).toEqual([4, 4]);
    expect(reads[0].slice(-9, -5)).toEqual([[4], 'PAID', 'PAID', 1]);
    expect(reads[0].at(-4)).toEqual(new Date('2026-11-28T00:00:00.000Z'));
  });
});
