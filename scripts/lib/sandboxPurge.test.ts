import { describe, expect, it, vi } from 'vitest';
import type { TxQuery } from '../../apps/api/src/services/db';
import {
  batchFingerprint,
  type FingerprintCounts,
  parsePurgeArgs,
  type PurgeCandidate,
  purgeSandboxOrders,
  refusalLine,
  successLines,
} from './sandboxPurge';

const { createConnection } = vi.hoisted(() => ({ createConnection: vi.fn() }));
vi.mock('mysql2/promise', () => ({ default: { createConnection } }));

/** A settled test order with no live event. */
function candidate(id: number, status = 'PAID'): PurgeCandidate {
  return {
    id,
    order_number: `YEK-2026-0000000${id}`,
    status,
    is_test: 1,
    live_events: 0,
  };
}

const COUNTS: FingerprintCounts = {
  orders: 2,
  items: 2,
  events: 1,
  returns: 1,
  returnItems: 1,
  invoiceRequests: 1,
  invoices: 1,
  restockedUnits: 1,
  soldUnits: 3,
};

/** A database that answers the purge with a given payments mode, batch and queued mail. */
function fakeDb(
  mode: string | null,
  candidates: PurgeCandidate[] = [candidate(1)],
  queuedMails = 0
) {
  const statements: string[] = [];
  const tx: TxQuery = {
    query<Row>(sql: string) {
      statements.push(sql);
      let rows: unknown[] = [];
      if (sql.includes('payments_mode_tickets'))
        rows = mode === null ? [] : [{ target_mode: mode }];
      else if (sql.includes('live_events')) rows = candidates;
      else if (sql.includes('AS sold_units'))
        rows = [{ items: 1, sold_units: 2 }];
      else if (sql.includes('AS return_items'))
        rows = [
          {
            returns: 0,
            return_items: 0,
            invoice_requests: 0,
            invoices: 0,
            outbox_events: queuedMails,
            restocked_units: 0,
          },
        ];
      else if (sql.includes('AS events')) rows = [{ events: 1 }];
      return Promise.resolve(rows as Row[]);
    },
  };
  return {
    statements,
    deletes: () => statements.filter((sql) => sql.startsWith('DELETE')),
    db: { transaction: <T>(work: (q: TxQuery) => Promise<T>) => work(tx) },
  };
}

/** Runs the purge on every test order of a fake database. */
function purge(
  fake: ReturnType<typeof fakeDb>,
  options: { dryRun: boolean; expectedFingerprint?: string }
) {
  return purgeSandboxOrders(fake.db, { kind: 'all-test' }, options);
}

/** The fingerprint a dry run of a fake database shows. */
async function preview(fake: ReturnType<typeof fakeDb>): Promise<string> {
  const outcome = await purge(fake, { dryRun: true });
  if (!outcome.ok) throw new Error(outcome.code);
  return outcome.fingerprint;
}

describe('a live store is never purged (FC 098 T2.1)', () => {
  it('refuses before locking or deleting anything, dry run or not', async () => {
    for (const dryRun of [true, false]) {
      const fake = fakeDb('live');
      expect(await purge(fake, { dryRun })).toEqual({
        ok: false,
        dryRun,
        code: 'STORE_IS_LIVE',
        orderNumbers: [],
      });
      expect(fake.statements).toHaveLength(1);
    }
  });

  it.each(['sandbox', null])(
    'goes on when the latest approval is %s',
    async (mode) => {
      expect(await purge(fakeDb(mode), { dryRun: true })).toMatchObject({
        ok: true,
      });
    }
  );
});

describe('the batch fingerprint (FC 098 T2.1)', () => {
  const batch = [candidate(2), candidate(1)];

  it('does not depend on the order the rows come in', () => {
    expect(batchFingerprint(batch, COUNTS)).toBe(
      batchFingerprint([...batch].reverse(), COUNTS)
    );
    expect(batchFingerprint(batch, COUNTS)).toMatch(/^[0-9a-f]{12}$/);
  });

  it('changes with another order, another state or another count', () => {
    const base = batchFingerprint(batch, COUNTS);
    expect(batchFingerprint([candidate(1), candidate(3)], COUNTS)).not.toBe(
      base
    );
    expect(
      batchFingerprint([candidate(1), candidate(2, 'DELIVERED')], COUNTS)
    ).not.toBe(base);
    for (const key of Object.keys(COUNTS) as (keyof FingerprintCounts)[]) {
      expect(batchFingerprint(batch, { ...COUNTS, [key]: 99 })).not.toBe(base);
    }
  });

  it('stays the same when only the queued mail moves', async () => {
    expect(await preview(fakeDb(null, [candidate(1)], 3))).toBe(
      await preview(fakeDb(null, [candidate(1)], 0))
    );
  });

  it('deletes the approved batch', async () => {
    const expectedFingerprint = await preview(fakeDb(null));
    const fake = fakeDb(null);
    expect(
      await purge(fake, { dryRun: false, expectedFingerprint })
    ).toMatchObject({ ok: true, fingerprint: expectedFingerprint });
    expect(fake.deletes()).toHaveLength(8);
  });

  it('refuses another batch and deletes nothing', async () => {
    const expectedFingerprint = await preview(fakeDb(null));
    const fake = fakeDb(null, [candidate(1), candidate(2)]);
    expect(await purge(fake, { dryRun: false, expectedFingerprint })).toEqual({
      ok: false,
      dryRun: false,
      code: 'BATCH_CHANGED_SINCE_PREVIEW',
      orderNumbers: [],
    });
    expect(fake.deletes()).toEqual([]);
  });
});

describe('the command line of the purge (FC 098 T2.2)', () => {
  it('reads the selection, the mode of the run, the fingerprint and the redaction', () => {
    expect(parsePurgeArgs(['--all-test'])).toEqual({
      selection: { kind: 'all-test' },
      dryRun: true,
      expectedFingerprint: undefined,
      redact: false,
    });
    expect(
      parsePurgeArgs([
        '--orders',
        'YEK-2026-00000001,YEK-2026-00000002',
        '--execute',
        '--expect-fingerprint',
        '0123456789ab',
        '--redact-order-numbers',
      ])
    ).toEqual({
      selection: {
        kind: 'orders',
        orderNumbers: ['YEK-2026-00000001', 'YEK-2026-00000002'],
      },
      dryRun: false,
      expectedFingerprint: '0123456789ab',
      redact: true,
    });
  });

  it.each([
    [[]],
    [['--orders']],
    [['--all-test', '--expect-fingerprint']],
    [['--all-test', '--expect-fingerprint', 'ABCDEF012345']],
    [['--all-test', '--expect-fingerprint', '0123']],
  ])('rejects %j', (args) => {
    expect(parsePurgeArgs(args)).toBeNull();
  });

  it('exits 1 with the usage on a malformed fingerprint, before any connection', async () => {
    const argv = process.argv;
    process.argv = ['bun', 'cli', '--all-test', '--expect-fingerprint', 'nope'];
    const usage = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`exit ${code}`);
    });
    await expect(import('../purgeSandboxOrders')).rejects.toThrow('exit 1');
    expect(usage).toHaveBeenCalledWith(expect.stringContaining('Usage:'));
    expect(createConnection).not.toHaveBeenCalled();
    process.argv = argv;
    usage.mockRestore();
    exit.mockRestore();
  });

  it('names the offending orders, or only counts them when redacted', () => {
    const refused = {
      ok: false,
      dryRun: true,
      code: 'UNKNOWN_ORDER',
      orderNumbers: ['YEK-2026-00000001', 'YEK-2026-00000002'] as string[],
    } as const;
    expect(refusalLine(refused, false)).toBe(
      '[FAIL] purge refused (UNKNOWN_ORDER), nothing deleted: YEK-2026-00000001, YEK-2026-00000002'
    );
    expect(refusalLine(refused, true)).toBe(
      '[FAIL] purge refused (UNKNOWN_ORDER), nothing deleted (2 offending order(s))'
    );
    expect(refusalLine({ ...refused, orderNumbers: [] }, false)).toMatch(/—$/);
  });

  it('writes the counts, the stock to correct and the fingerprint', () => {
    const done = {
      ok: true,
      dryRun: false,
      ...COUNTS,
      outboxEvents: 4,
      fingerprint: '0123456789ab',
    } as const;
    const at = new Date('2026-12-09T00:00:00Z');
    const [counts, stock, fingerprint] = successLines(done, at, 'sandbox');
    expect(counts).toContain(
      '[OK] deleted at 2026-12-09T00:00:00.000Z (PAYMENTS_MODE=sandbox): 2 orders'
    );
    expect(counts).toContain('4 queued mails');
    expect(stock).toContain('[STOCK] 3 units');
    expect(fingerprint).toBe('[FINGERPRINT] 0123456789ab');
    expect(successLines({ ...done, dryRun: true }, at, undefined)[0]).toContain(
      'dry run, would delete'
    );
    expect(successLines(done, at, undefined)[0]).toContain(
      'PAYMENTS_MODE=unset'
    );
  });
});
