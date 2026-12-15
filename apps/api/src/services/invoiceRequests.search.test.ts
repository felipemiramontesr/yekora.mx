/**
 * FC 105 F2 evidence of the search of the queue of invoice requests (T1.4): the words find what SQL
 * found (the order's number, the RFC, the status, the regime and the use by code or by name, the
 * reason) and, in memory, the legal name, the postal code or the e-mail each request keeps
 * encrypted; the scan goes on past a batch with no match from where the batch ended.
 */
import { describe, expect, it } from 'vitest';
import { encryptPii } from './checkoutCrypto';
import type { Db } from './db';
import { listInvoiceRequests } from './invoiceRequests';

const KEY = Buffer.alloc(32, 5);

/** A request as the queue's search reads it, its fiscal data encrypted. */
const row = (
  id: number,
  fiscal: { name: string; postal: string; email: string },
  sqlHit: 0 | 1
) => {
  const number = `YEK-2026-${String(id).padStart(8, '0')}`;
  return {
    id,
    order_number: number,
    channel: 'web',
    total_mxn_cents: 1000,
    returned: 0,
    status: 'PENDING' as const,
    rfc: 'XAXX010101000',
    legal_name_enc: encryptPii(KEY, number, 'fiscal_legal_name', fiscal.name),
    tax_system: '612',
    postal_code_enc: encryptPii(
      KEY,
      number,
      'fiscal_postal_code',
      fiscal.postal
    ),
    cfdi_use: 'G03',
    email_for_invoice_enc: encryptPii(
      KEY,
      number,
      'invoice_email',
      fiscal.email
    ),
    rejection_reason: null,
    cancellation_reason: null,
    requested_at: new Date(Date.UTC(2026, 10, 30, 0, 0, 0) - id * 1000),
    sql_hit: sqlHit,
  };
};

const PLAIN = { name: 'ANA RUIZ', postal: '98000', email: 'ana@x.mx' };

/** A database that answers the queue's search from a fixed list by keyset. */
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

const queue = { includeBlocked: false, limit: 5, cursor: null } as const;

describe('the queue’s search of invoice requests (FC 105 F2, T1.4)', () => {
  const rows = [
    row(1, PLAIN, 0),
    row(2, { name: 'MARÍA LÓPEZ', postal: '98612', email: 'm@x.mx' }, 0),
    row(3, PLAIN, 1),
    row(4, { ...PLAIN, email: 'ventas@larosa.mx' }, 0),
  ];

  it('finds the legal name, the postal code or the e-mail kept encrypted, and what SQL found', async () => {
    const { db } = scanDb(rows);
    const byName = await listInvoiceRequests(db, KEY, {
      ...queue,
      q: 'maria',
      lang: 'es-MX',
    });
    expect(byName.items.map((item) => item.id)).toEqual([2, 3]);
    expect(byName.items[0]).toMatchObject({ legalName: 'MARÍA LÓPEZ' });
    expect(byName).toMatchObject({ hasMore: false, truncated: false });
    const byPostal = await listInvoiceRequests(db, KEY, {
      ...queue,
      q: '98612',
    });
    expect(byPostal.items.map((item) => item.id)).toEqual([2, 3]);
    const byEmail = await listInvoiceRequests(db, KEY, {
      ...queue,
      q: 'LAROSA',
    });
    expect(byEmail.items.map((item) => item.id)).toEqual([3, 4]);
  });

  it('reads the status, the regime and the use by name in the language asked, with the filters', async () => {
    const { db, reads } = scanDb(rows);
    await listInvoiceRequests(db, KEY, {
      ...queue,
      status: 'PENDING',
      search: 'XAXX010101000',
      includeBlocked: true,
      q: 'espera',
      lang: 'es-MX',
    });
    expect(reads[0].slice(0, 8)).toEqual([
      '%espera%',
      '%espera%',
      ['PENDING'],
      '%espera%',
      [''],
      '%espera%',
      [''],
      '%espera%',
    ]);
    expect(reads[0].slice(8, 14)).toEqual([
      'PENDING',
      'PENDING',
      'XAXX010101000',
      'XAXX010101000',
      'XAXX010101000',
      1,
    ]);
    await listInvoiceRequests(db, KEY, {
      ...queue,
      q: 'Gastos en general',
      lang: 'es-MX',
    });
    expect(reads[1][6]).toEqual(['G03']);
    await listInvoiceRequests(db, KEY, { ...queue, q: 'Wages' });
    expect(reads[2][4]).toEqual(['605']);
  });

  it('goes on past a batch with no match, from where the batch ended', async () => {
    const many = Array.from({ length: 250 }, (_, at) =>
      row(at + 1, PLAIN, at === 249 ? 1 : 0)
    );
    const { db, reads } = scanDb(many);
    const page = await listInvoiceRequests(db, KEY, { ...queue, q: 'zzz' });
    expect(page.items.map((item) => item.id)).toEqual([250]);
    expect(reads).toHaveLength(2);
    expect(reads[1].slice(-5, -1)).toEqual([
      many[199].requested_at,
      many[199].requested_at,
      many[199].requested_at,
      200,
    ]);
  });
});
