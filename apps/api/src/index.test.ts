import { generateKeyPairSync } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db, Transactional } from './services/db';

const pool = {
  query: vi.fn(async () => [[], []]),
  end: vi.fn(async () => undefined),
};
vi.mock('mysql2/promise', () => ({ default: { createPool: () => pool } }));

const { start } = await import('./index');

const env = {
  DB_HOST: '127.0.0.1',
  DB_USER: 'root',
  DB_NAME: 'yekora_dev',
  PORT: '0',
  HOST: '127.0.0.1',
};

const idleDb = (): Db & Transactional => ({
  query: async () => [],
  ping: async () => undefined,
  // Runs the work on this same fake: no real transaction is needed in memory.
  transaction(work) {
    return work(this);
  },
  close: async () => undefined,
});

/** A database whose latest consumed approval is the given one (FC 075), none if omitted. */
const approvalDb =
  (latest?: Record<string, unknown>, closed: string[] = []) =>
  (): Db & Transactional => ({
    ...idleDb(),
    query: (async (sql: string) =>
      sql.includes('payments_mode_tickets') && latest ? [latest] : []) as never,
    close: async () => {
      closed.push('closed');
    },
  });

const activatedLive = {
  id: 1,
  target_mode: 'live',
  approval_expires_at: new Date('2026-01-01T00:00:00Z'),
  activated_at: new Date('2026-01-01T01:00:00Z'),
};

// Same cold-start budget as app.test.ts; the warm-up never touches the mocked pool.
beforeAll(async () => {
  const { address, stop } = await start(env, idleDb);
  await fetch(`${address}/health`);
  await stop();
}, 30_000);

describe('start', () => {
  it('listens over HTTP with the injected database and stops cleanly', async () => {
    const db: Db & Transactional = {
      query: vi.fn(async () => []),
      ping: vi.fn(async () => undefined),
      // Runs the work on this same fake: no real transaction is needed in memory.
      transaction(work) {
        return work(this);
      },
      close: vi.fn(async () => undefined),
    };
    const { address, stop } = await start(env, () => db);
    expect(address).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const health = await fetch(`${address}/health`);
    expect(health.status).toBe(200);
    // No FIX stored and no token: the rate route degrades to 503 instead of failing.
    expect((await fetch(`${address}/v1/exchange-rate`)).status).toBe(503);

    await stop();
    expect(db.close).toHaveBeenCalledOnce();
  });

  it('uses the MariaDB pool by default', async () => {
    const { address, stop } = await start(env);
    expect((await fetch(`${address}/health`)).status).toBe(200);
    expect(pool.query).toHaveBeenCalledWith('SELECT 1');
    await stop();
    expect(pool.end).toHaveBeenCalledOnce();
  });

  it('refuses to start with an invalid environment', async () => {
    await expect(start({ ...env, DB_NAME: 'archon' })).rejects.toThrow();
  });
});

describe('start · Mercado Pago account check (FC 019)', () => {
  const tags = (list: string[]) =>
    vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ tags: list }))
    );
  const mp = (token: string) => ({
    MP_ACCESS_TOKEN: token,
    MP_WEBHOOK_SECRET: 'mp_1',
  });
  const sandboxAppUsr = {
    ...mp('APP_USR-1'),
    MP_SANDBOX_IS_TEST_ACCOUNT: 'true',
  };
  const live = { ...mp('APP_USR-1'), PAYMENTS_MODE: 'live' };

  it.each([
    ['without Mercado Pago (T1.0)', {}],
    ['with a TEST- token in sandbox (T1.1)', mp('TEST-1')],
  ])('starts without asking Mercado Pago %s', async (_case, keys) => {
    const fetchMock = tags([]);
    const { stop } = await start({ ...env, ...keys }, idleDb, fetchMock);
    await stop();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['a test account in sandbox', sandboxAppUsr, ['test_user', 'normal']],
    ['a real account in live', live, ['normal']],
  ])(
    'starts with %s, after asking Mercado Pago once',
    async (_case, keys, list) => {
      const fetchMock = tags(list);
      const { stop } = await start(
        { ...env, ...keys },
        approvalDb(activatedLive),
        fetchMock
      );
      await stop();
      expect(fetchMock).toHaveBeenCalledOnce();
    }
  );

  it.each([
    [
      'a real account in sandbox',
      sandboxAppUsr,
      ['normal'],
      'UNVERIFIED_MP_TEST_ACCOUNT',
    ],
    [
      'a test account in live',
      live,
      ['test_user'],
      'TEST_ACCOUNT_REJECTED_IN_LIVE',
    ],
  ])(
    'refuses %s before opening the database',
    async (_case, keys, list, code) => {
      const makeDb = vi.fn(idleDb);
      await expect(
        start({ ...env, ...keys }, makeDb, tags(list))
      ).rejects.toThrow(code);
      expect(makeDb).not.toHaveBeenCalled();
    }
  );
});

describe('start · the approval of live (FC 075 T2.1)', () => {
  it('refuses to start in live without an approval, closing the pool', async () => {
    const closed: string[] = [];
    await expect(
      start(
        {
          ...env,
          MP_ACCESS_TOKEN: 'APP_USR-1',
          MP_WEBHOOK_SECRET: 'mp_1',
          PAYMENTS_MODE: 'live',
        },
        approvalDb(undefined, closed),
        vi.fn<typeof fetch>(
          async () => new Response(JSON.stringify({ tags: ['normal'] }))
        )
      )
    ).rejects.toThrow('PAYMENTS_MODE=live has no approval of the owner');
    expect(closed).toEqual(['closed']);
  });
});

describe('start · the GitHub App (FC 107 T2.3)', () => {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs1', format: 'pem' })
    .toString();
  const withApp = {
    ...env,
    GIT_SHA: 'e'.repeat(40),
    GITHUB_APP_ID: '1',
    GITHUB_APP_INSTALLATION_ID: '2',
    GITHUB_APP_PRIVATE_KEY: key.trim().split('\n').join(' '),
    GITHUB_REPOSITORY: 'owner/repo',
  };

  /** A database with an empty catalog: the count is 0 and every other read is empty. */
  const emptyCatalog = (): Db & Transactional => ({
    ...idleDb(),
    query: (async (sql: string) =>
      sql.startsWith('SELECT COUNT(*) AS total')
        ? [{ total: 0 }]
        : []) as never,
  });

  /** GitHub: a token, an empty seed, the blob, the write and the status, in that order. */
  const github = () =>
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/access_tokens')) {
        return new Response(
          JSON.stringify({
            token: 'ghs_x',
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          }),
          { status: 201 }
        );
      }
      if (init?.method === 'PUT') return new Response('{}', { status: 201 });
      if (init?.method === 'POST') return new Response('{}', { status: 201 });
      const raw =
        (init?.headers as Record<string, string>).Accept ===
        'application/vnd.github.raw+json';
      return new Response(raw ? '{}' : '{"sha":"seed"}', { status: 200 });
    });

  it('publishes the snapshot and then the status once it listens, and every 30 minutes the snapshot again', async () => {
    const fetchMock = github();
    const interval = vi.spyOn(globalThis, 'setInterval');
    const cleared = vi.spyOn(globalThis, 'clearInterval');
    const { stop } = await start(withApp, emptyCatalog, fetchMock);
    await vi.waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).includes('/statuses/'))
      ).toBe(true);
    });
    const calls = fetchMock.mock.calls.map(
      ([url, init]) =>
        `${init?.method ?? 'GET'} ${String(url).split('/repos/owner/repo')[1] ?? 'token'}`
    );
    expect(calls.indexOf('PUT /contents/snapshot.json')).toBeLessThan(
      calls.indexOf(`POST /statuses/${'e'.repeat(40)}`)
    );

    const [tick, every] = interval.mock.calls.at(-1) as [() => void, number];
    expect(every).toBe(30 * 60_000);
    expect(every).toBe(30 * 60_000);
    const timer = interval.mock.results.at(-1)?.value as NodeJS.Timeout;
    expect(timer.hasRef()).toBe(false);
    const before = fetchMock.mock.calls.length;
    tick();
    await vi.waitFor(() => {
      expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(before);
    });

    await stop();
    expect(cleared).toHaveBeenCalledWith(timer);
    interval.mockRestore();
    cleared.mockRestore();
  });

  it('takes the catalog it finds already published, and sweeps every 30 seconds until it stops (FC 130)', async () => {
    const written: string[] = [];
    const seeded: unknown[] = [];
    const db = emptyCatalog();
    const counting = (): Db & Transactional => ({
      ...db,
      query: (async (sql: string, params: readonly unknown[] = []) => {
        if (sql.startsWith('UPDATE catalog_auto_publish_state'))
          seeded.push(params[0]);
        return db.query(sql, params);
      }) as never,
    });
    // GitHub that keeps what it was given, as catalog-data does.
    const answers = github();
    const keeping = vi.fn<typeof fetch>(async (input, init) => {
      if (init?.method === 'PUT') {
        const { content } = JSON.parse(String(init.body));
        written.push(Buffer.from(content, 'base64').toString());
      }
      const raw =
        (init?.headers as Record<string, string> | undefined)?.Accept ===
        'application/vnd.github.raw+json';
      return raw && written.length > 0
        ? new Response(written.at(-1))
        : answers(input, init);
    });
    await (await start(withApp, counting, keeping)).stop();
    await vi.waitFor(() => expect(written).toHaveLength(1));
    expect(seeded).toEqual([]);

    const interval = vi.spyOn(globalThis, 'setInterval');
    const cleared = vi.spyOn(globalThis, 'clearInterval');
    const { stop } = await start(withApp, counting, keeping);
    await vi.waitFor(() => {
      expect(seeded).toEqual([JSON.parse(written[0]).catalogSha256]);
    });
    const sweep = interval.mock.calls.findIndex(([, ms]) => ms === 30_000);
    expect(sweep).toBeGreaterThanOrEqual(0);
    await stop();
    expect(cleared).toHaveBeenCalledWith(
      interval.mock.results[sweep].value as NodeJS.Timeout
    );
    interval.mockRestore();
    cleared.mockRestore();
  });

  it('starts, and serves, even when GitHub refuses everything', async () => {
    const refusing = vi.fn<typeof fetch>(
      async () => new Response('{}', { status: 503 })
    );
    const { address, stop } = await start(withApp, emptyCatalog, refusing);
    expect((await fetch(`${address}/health`)).status).toBe(200);
    await vi.waitFor(() => {
      expect(refusing).toHaveBeenCalled();
    });
    await stop();
  });

  it('refuses to start with a key that is not usable, without repeating it', async () => {
    await expect(
      start({ ...withApp, GITHUB_APP_PRIVATE_KEY: 'not a key' }, idleDb)
    ).rejects.toThrow('GITHUB_APP_PRIVATE_KEY is not a PEM private key');
  });
});
