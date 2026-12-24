/**
 * FC 130 evidence: one attempt of the automatic publication from its lease to its trace, over a
 * double of the row that keeps the conditions of each statement (the lease in the WHERE above
 * all). The SQL itself, with two processes at once, is proved in db.integration.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutoPublish } from './autoPublish';
import type { CatalogSync } from './catalogSnapshot';
import type { Db, Transactional } from './db';
import type { PublishStatusReader } from './publishStatus';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const START = Date.parse('2026-12-24T18:00:00.250Z');
const MINUTE = 60_000;

interface Row {
  pending_since: Date | null;
  last_edit_at: Date | null;
  last_dispatched_hash: string | null;
  last_dispatched_at: Date | null;
  in_flight_until: Date | null;
  failed_hash: string | null;
  failure_count: number;
  next_retry_at: Date | null;
}
type Snapshot = Awaited<ReturnType<CatalogSync['syncSnapshot']>>;
type Run = Awaited<ReturnType<PublishStatusReader['latestRun']>>;

let clock: number;
let row: Row;
let down: boolean;
let audits: unknown[][];
let run: Run;
let snapshot: Omit<Snapshot, 'capturedAt'>;
/** What happens while the catalog is read. */
let whileReading: () => void;
let token: () => Promise<string>;

const at = (ms: number) => new Date(START + ms);
const same = (a: Date | null, b: unknown) =>
  a !== null && a.getTime() === (b as Date).getTime();
const forget = vi.fn();
const github = vi.fn<typeof fetch>();

/** The batch after a catalog read at this moment: gone, unless an edit came later. */
const pendingAfter = (captured: unknown) =>
  row.last_edit_at === null ||
  (captured !== null && row.last_edit_at < (captured as Date))
    ? null
    : row.pending_since;

const FAILURE = ([hash, count, retry]: readonly unknown[]) => ({
  failed_hash: hash as string,
  failure_count: count as number,
  next_retry_at: retry as Date | null,
});

/** Each statement by how it starts: where its lease is, and what it changes. */
const HELD: [string, number, (p: readonly unknown[]) => Partial<Row>][] = [
  [
    'SET next_retry_at = ?, in_flight_until = NULL',
    1,
    ([retry]) => ({ next_retry_at: retry as Date, in_flight_until: null }),
  ],
  [
    'SET pending_since = CASE',
    1,
    ([captured]) => ({
      pending_since: pendingAfter(captured),
      in_flight_until: null,
    }),
  ],
  ['SET in_flight_until = NULL', 0, () => ({ in_flight_until: null })],
  [
    'SET failed_hash = ?, failure_count = ?, next_retry_at = ?, last_dispatched_hash = NULL',
    3,
    (p) => ({ ...FAILURE(p), last_dispatched_hash: null }),
  ],
  [
    'SET failed_hash = ?, failure_count = ?, next_retry_at = ?, in_flight_until = NULL',
    3,
    (p) => ({ ...FAILURE(p), in_flight_until: null }),
  ],
  [
    'SET failed_hash = NULL',
    0,
    () => ({ failed_hash: null, failure_count: 0, next_retry_at: null }),
  ],
  [
    'SET last_dispatched_hash = ?, last_dispatched_at = ?',
    5,
    ([hash, sentAt, , , captured]) => ({
      last_dispatched_hash: hash as string,
      last_dispatched_at: sentAt as Date,
      failure_count: row.failed_hash === hash ? row.failure_count : 0,
      failed_hash: row.failed_hash === hash ? row.failed_hash : null,
      next_retry_at: null,
      pending_since: pendingAfter(captured),
      in_flight_until: null,
    }),
  ],
];

function update(text: string, p: readonly unknown[]): void {
  const change = text.slice('UPDATE catalog_auto_publish_state '.length);
  if (change.startsWith('SET pending_since = COALESCE')) {
    row.pending_since ??= p[0] as Date;
    row.last_edit_at = p[1] as Date;
  } else if (change.startsWith('SET in_flight_until = ?')) {
    row.in_flight_until = p[0] as Date;
  } else if (change.includes('AND last_dispatched_at IS NULL')) {
    if (row.last_dispatched_hash === null && row.last_dispatched_at === null)
      row.last_dispatched_hash = p[0] as string;
  } else if (change.startsWith('SET last_dispatched_at = ?')) {
    row = {
      ...row,
      last_dispatched_at: p[0] as Date,
      last_dispatched_hash: (p[1] as string) ?? row.last_dispatched_hash,
      pending_since: pendingAfter(p[2]),
      failed_hash: null,
      failure_count: 0,
      next_retry_at: null,
    };
  } else {
    const held = HELD.find(([start]) => change.startsWith(start));
    if (held === undefined) throw new Error(`unexpected statement: ${text}`);
    expect(change).toContain('AND in_flight_until = ?');
    if (same(row.in_flight_until, p[held[1]])) {
      row = { ...row, ...held[2](p) };
    }
  }
}

const db: Db & Transactional = {
  async query<T>(text: string, p: readonly unknown[] = []) {
    if (down) throw new Error('ECONNREFUSED');
    if (text.startsWith('SELECT')) return [{ ...row }] as T[];
    if (text.startsWith('INSERT INTO audit_log')) audits.push([...p]);
    else update(text, p);
    return [] as T[];
  },
  ping: async () => undefined,
  transaction(work) {
    return work(this);
  },
  close: async () => undefined,
};

const build = () =>
  createAutoPublish({
    db,
    sync: {
      token: () => token(),
      repository: 'owner/repo',
      syncSnapshot: async () => {
        const capturedAt = new Date(clock);
        whileReading();
        clock += 500;
        return { ...snapshot, capturedAt };
      },
    },
    status: { latestRun: async () => run, forget },
    now: () => new Date(clock),
  });
const attempt = () => build().tryAutoPublish('editorial');

/** The run GitHub made of the last publication. */
const runOf = (state: Run['state']): Run => ({
  state,
  createdAt: new Date(
    Math.floor((row.last_dispatched_at?.getTime() ?? 0) / 1000) * 1000
  ).toISOString(),
  event: 'workflow_dispatch',
});

beforeEach(() => {
  clock = START;
  row = {
    pending_since: at(-3 * MINUTE),
    last_edit_at: at(-2 * MINUTE),
    last_dispatched_hash: B,
    last_dispatched_at: at(-60 * MINUTE),
    in_flight_until: null,
    failed_hash: null,
    failure_count: 0,
    next_retry_at: null,
  };
  down = false;
  audits = [];
  run = {
    state: 'published',
    createdAt: at(-60 * MINUTE).toISOString(),
    event: 'workflow_dispatch',
  };
  snapshot = { outcome: 'SNAPSHOT_PUSHED', catalogSha256: A };
  whileReading = () => undefined;
  token = async () => 'ghs_secret';
  forget.mockClear();
  github.mockReset();
  github.mockImplementation(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', github);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a publication that goes out (T2.2)', () => {
  it('asks for the fast lane, notes the catalog and leaves its trace', async () => {
    await expect(attempt()).resolves.toBe('AUTO_PUBLISH_DISPATCH');
    expect(github).toHaveBeenCalledOnce();
    expect(String(github.mock.calls[0][0])).toBe(
      'https://api.github.com/repos/owner/repo/actions/workflows/deploy.yml/dispatches'
    );
    expect(JSON.parse(String(github.mock.calls[0][1]?.body))).toEqual({
      ref: 'main',
      inputs: { catalog_only: 'true' },
    });
    expect(row).toEqual({
      pending_since: null,
      last_edit_at: at(-2 * MINUTE),
      last_dispatched_hash: A,
      last_dispatched_at: at(500),
      in_flight_until: null,
      failed_hash: null,
      failure_count: 0,
      next_retry_at: null,
    });
    expect(audits).toHaveLength(1);
    expect(audits[0][0]).toBeNull();
    const trace = JSON.stringify(audits[0]);
    expect(trace).toContain('AUTO_CATALOG_PUBLISH');
    expect(trace).not.toContain('ghs_secret');
    expect(forget).toHaveBeenCalledOnce();
  });

  it('goes out as well when GitHub already had that snapshot', async () => {
    snapshot.outcome = 'SNAPSHOT_UNCHANGED';
    await expect(attempt()).resolves.toBe('AUTO_PUBLISH_DISPATCH');
  });

  it.each([
    ['while the catalog was read', 200],
    ['in the very millisecond it was read', 0],
  ])('keeps the batch of an edit saved %s (O2)', async (_case, ms) => {
    whileReading = () => {
      row.last_edit_at = at(ms);
    };
    await attempt();
    expect(row.last_dispatched_hash).toBe(A);
    expect(row.pending_since).toEqual(at(-3 * MINUTE));
  });
});

describe('what stops it, and what it leaves (T1.1, O1, O3)', () => {
  it('waits for the process that holds the lease, up to its last millisecond', async () => {
    row.in_flight_until = at(1);
    await expect(attempt()).resolves.toBe('SKIP_LEASE_HELD');
    expect(row.in_flight_until).toEqual(at(1));
    row.in_flight_until = at(0);
    await expect(attempt()).resolves.toBe('AUTO_PUBLISH_DISPATCH');
  });

  it('waits ten minutes after the last publication', async () => {
    row.last_dispatched_at = at(-10 * MINUTE + 1);
    await expect(attempt()).resolves.toBe('SKIP_COOLDOWN');
    expect(row.in_flight_until).toBeNull();
    expect(github).not.toHaveBeenCalled();
  });

  it('gives the lease back, and keeps the batch, while GitHub has a run under way', async () => {
    run.state = 'publishing';
    await expect(attempt()).resolves.toBe('SKIP_RUN_ACTIVE');
    expect(row.in_flight_until).toBeNull();
    expect(row.pending_since).toEqual(at(-3 * MINUTE));
    expect(row.next_retry_at).toBeNull();
  });

  it('waits ten minutes without counting a failure when GitHub cannot be asked', async () => {
    run = { state: 'unavailable', createdAt: null, event: null };
    await expect(attempt()).resolves.toBe('SKIP_GITHUB_UNAVAILABLE');
    expect(row).toMatchObject({
      in_flight_until: null,
      failed_hash: null,
      failure_count: 0,
      next_retry_at: at(10 * MINUTE),
    });
  });

  it('does the same when the catalog could not be read, and never shortens a longer wait', async () => {
    snapshot = { outcome: 'SNAPSHOT_PUSH_FAILED', catalogSha256: null };
    await expect(attempt()).resolves.toBe('SKIP_SNAPSHOT_FAILED');
    expect(row).toMatchObject({
      failure_count: 0,
      next_retry_at: at(10 * MINUTE + 500),
    });
    row.next_retry_at = at(60 * MINUTE);
    await attempt();
    expect(row.next_retry_at).toEqual(at(60 * MINUTE));
  });

  it('ends the batch when the store already shows that catalog', async () => {
    row.last_dispatched_hash = A;
    await expect(attempt()).resolves.toBe('SKIP_UNCHANGED');
    expect(row).toMatchObject({ pending_since: null, in_flight_until: null });
    expect(github).not.toHaveBeenCalled();
  });

  it('never gives back the lease of another process', async () => {
    whileReading = () => {
      row.in_flight_until = at(9 * MINUTE);
    };
    await attempt();
    expect(row.in_flight_until).toEqual(at(9 * MINUTE));
    expect(row.last_dispatched_hash).toBe(B);
  });

  it('says so, and does not throw, when MariaDB is down', async () => {
    down = true;
    await expect(attempt()).resolves.toBe('SKIP_STATE_UNAVAILABLE');
  });
});

describe('failures of one catalog (T1.4, O4, O5)', () => {
  it.each([
    [
      'GitHub did not take the snapshot',
      () => {
        snapshot.outcome = 'SNAPSHOT_PUSH_FAILED';
      },
    ],
    [
      'GitHub did not queue the run',
      () => {
        github.mockImplementation(
          async () => new Response('', { status: 500 })
        );
      },
    ],
    [
      'GitHub gave no token',
      () => {
        token = async () => {
          throw new Error('GITHUB_APP_TOKEN_FAILED');
        };
      },
    ],
  ])('counts one when %s', async (_case, arrange) => {
    arrange();
    await expect(attempt()).resolves.toBe('FAILED_DISPATCH');
    expect(row).toMatchObject({
      failed_hash: A,
      failure_count: 1,
      next_retry_at: at(2 * MINUTE + 500),
      in_flight_until: null,
      last_dispatched_hash: B,
      pending_since: at(-3 * MINUTE),
    });
    expect(audits).toHaveLength(0);
  });

  it('sends a catalog whose runs fail three times, and never a fourth', async () => {
    for (const sent of [1, 2, 3]) {
      await expect(attempt()).resolves.toBe('AUTO_PUBLISH_DISPATCH');
      // GitHub took it: the failures so far stay until a run goes online.
      expect(row.failure_count).toBe(sent - 1);
      run = runOf('failed');
      clock += 11 * MINUTE;
      // The failure is counted at the next attempt, which waits its turn.
      await expect(attempt()).resolves.toBe('SKIP_FAILURE_GUARD');
      expect(row).toMatchObject({ failed_hash: A, failure_count: sent });
      clock += 11 * MINUTE;
    }
    expect(row.next_retry_at).toBeNull();
    await expect(attempt()).resolves.toBe('SKIP_FAILURE_GUARD');
    expect(row).toMatchObject({ failure_count: 3, pending_since: null });
    expect(github).toHaveBeenCalledTimes(3);
  });

  it('starts again for another catalog', async () => {
    Object.assign(row, { failed_hash: B, failure_count: 3 });
    await expect(attempt()).resolves.toBe('AUTO_PUBLISH_DISPATCH');
    expect(row).toMatchObject({ failed_hash: null, failure_count: 0 });
  });

  it('forgets the failures once that catalog is online', async () => {
    Object.assign(row, {
      last_dispatched_hash: A,
      failed_hash: A,
      failure_count: 2,
    });
    await expect(attempt()).resolves.toBe('SKIP_UNCHANGED');
    expect(row).toMatchObject({ failed_hash: null, failure_count: 0 });
  });

  it.each([
    [
      'is older than the last publication',
      at(-61 * MINUTE),
      'workflow_dispatch',
    ],
    ['was not asked for by a publication', at(-60 * MINUTE), 'push'],
  ])('does not count a failed run that %s', async (_case, created, event) => {
    run = { state: 'failed', createdAt: created.toISOString(), event };
    snapshot.catalogSha256 = B;
    await expect(attempt()).resolves.toBe('SKIP_UNCHANGED');
    expect(row).toMatchObject({ last_dispatched_hash: B, failure_count: 0 });
  });
});

describe('the editorial sweep (T1.2, O6)', () => {
  const tick = () => build().tickEditorial();

  it('sends the batch two minutes after the last edit', async () => {
    row.last_edit_at = at(-2 * MINUTE + 1);
    await expect(tick()).resolves.toBeNull();
    row.last_edit_at = at(-2 * MINUTE);
    await expect(tick()).resolves.toBe('AUTO_PUBLISH_DISPATCH');
    expect(JSON.stringify(audits[0])).toContain('editorial');
  });

  it('does nothing without an edit, during a wait, or without MariaDB', async () => {
    row.next_retry_at = at(1);
    await expect(tick()).resolves.toBeNull();
    row.pending_since = null;
    row.next_retry_at = null;
    await expect(tick()).resolves.toBeNull();
    down = true;
    await expect(tick()).resolves.toBeNull();
    expect(github).not.toHaveBeenCalled();
  });

  it('tries again from the very moment the wait ends', async () => {
    row.next_retry_at = at(0);
    await expect(tick()).resolves.toBe('AUTO_PUBLISH_DISPATCH');
  });

  it('runs every 30 seconds, reports what changes and stops', async () => {
    vi.useFakeTimers();
    const report = vi.fn();
    run.state = 'publishing';
    const stop = build().start(report);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(report).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_001);
    expect(report.mock.calls).toEqual([['SKIP_RUN_ACTIVE']]);
    run.state = 'published';
    await vi.advanceTimersByTimeAsync(60_000);
    expect(report.mock.calls).toEqual([
      ['SKIP_RUN_ACTIVE'],
      ['AUTO_PUBLISH_DISPATCH'],
    ]);
    stop();
    row.pending_since = at(-3 * MINUTE);
    row.last_dispatched_at = null;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(report).toHaveBeenCalledTimes(2);
  });
});

describe('the notes on the row', () => {
  it('keeps the first edit and moves the last', async () => {
    row.pending_since = null;
    const auto = build();
    await auto.markEditorialPending();
    clock += MINUTE;
    await auto.markEditorialPending();
    expect(row).toMatchObject({
      pending_since: at(0),
      last_edit_at: at(MINUTE),
    });
  });

  it('takes the catalog already online only while nothing was ever sent (T2.8)', async () => {
    const auto = build();
    row.last_dispatched_hash = null;
    await auto.seedSynchronizedHash(A);
    expect(row.last_dispatched_hash).toBeNull();
    row.last_dispatched_at = null;
    await auto.seedSynchronizedHash(A);
    expect(row.last_dispatched_hash).toBe(A);
    await auto.seedSynchronizedHash(B);
    expect(row.last_dispatched_hash).toBe(A);
  });

  it('starts the count again with the button, and leaves the lease alone (T2.7)', async () => {
    Object.assign(row, {
      failed_hash: A,
      failure_count: 3,
      in_flight_until: at(MINUTE),
    });
    await build().recordManualDispatch({
      snapshotCapturedAt: at(0),
      catalogSha256: A,
      dispatchedAt: at(1),
    });
    expect(row).toMatchObject({
      pending_since: null,
      last_dispatched_hash: A,
      last_dispatched_at: at(1),
      failed_hash: null,
      failure_count: 0,
      in_flight_until: at(MINUTE),
    });
  });

  it('never throws at who saved or published', async () => {
    down = true;
    const auto = build();
    await expect(auto.markEditorialPending()).resolves.toBeUndefined();
    await expect(auto.seedSynchronizedHash(A)).resolves.toBeUndefined();
    await expect(
      auto.recordManualDispatch({
        snapshotCapturedAt: null,
        catalogSha256: null,
        dispatchedAt: at(0),
      })
    ).resolves.toBeUndefined();
  });
});
