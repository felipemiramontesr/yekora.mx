/**
 * FC 095 F1 evidence of the retention API: the three routes behind `orders:retention`, which only
 * the owner holds. The preview never writes, the legal hold asks for a reason, and the purge needs
 * an `Idempotency-Key` and the word that a backup was taken, and runs once per key.
 *
 * The database is an in-memory table of handlers keyed by the start of each statement, so the real
 * guard, routes, gates and services run unchanged.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { tokenHash } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';

const KEY = Buffer.alloc(32, 7);
/** After the 1st of May of 2037: every order of 2026 is due. */
const NOW = new Date('2037-06-01T12:00:00Z');
const OWNER = 'f0950000-0000-4000-8000-0000000000a1';
const ADMIN = 'f0950000-0000-4000-8000-0000000000a2';
const session = (letter: string) =>
  `__Host-yekora_session=${letter.repeat(43)}`;
const OWNER_COOKIE = session('o');
const ADMIN_COOKIE = session('a');

const TOKENS = new Map([
  [tokenHash('o'.repeat(43)), OWNER],
  [tokenHash('a'.repeat(43)), ADMIN],
]);
const PERMISSIONS: Record<string, string[]> = {
  [OWNER]: ['orders:read', 'orders:manage', 'orders:retention'],
  [ADMIN]: ['orders:read', 'orders:manage'],
};

const ROW = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  order_number: `YEK-2026-RET0000${id}`,
  created_at: new Date('2026-03-01T12:00:00Z'),
  status_id: 9,
  legal_hold: 0,
  open_exceptions: 0,
  ...over,
});

const store = {
  keys: new Map<string, Record<string, unknown>>(),
  due: [] as ReturnType<typeof ROW>[],
  held: true as boolean,
  order: true as boolean,
  sql: [] as { text: string; params: readonly unknown[] }[],
};

const HANDLERS: [string, (params: readonly unknown[]) => unknown][] = [
  [
    'SELECT s.id, s.user_id',
    (p) => {
      const id = TOKENS.get(p[0] as string);
      return id
        ? [{ id: p[0], user_id: id, email: `${id}@x.test`, full_name: 'X' }]
        : [];
    },
  ],
  [
    'SELECT ur.role_id',
    (p) =>
      PERMISSIONS[p[0] as string].map((permission) => ({
        role_id: p[0] === OWNER ? 'owner' : 'admin',
        permission_id: permission,
      })),
  ],
  ['SELECT is_totp_enabled', () => [{ is_totp_enabled: 1 }]],
  [
    'SELECT route, request_hash',
    (p) => {
      const row = store.keys.get(p[0] as string);
      return row ? [row] : [];
    },
  ],
  [
    'INSERT INTO idempotency_keys',
    (p) => {
      store.keys.set(p[0] as string, {
        route: p[2],
        request_hash: p[3],
        response_status: p[4],
        response_body: p[6],
        expires_at: p[7],
      });
      return [];
    },
  ],
  ['SELECT o.id, o.order_number', () => store.due],
  [
    'SELECT id, legal_hold FROM orders',
    () => (store.order ? [{ id: 7, legal_hold: store.held ? 1 : 0 }] : []),
  ],
  ['SELECT id FROM orders WHERE id', (p) => [{ id: p[0] }]],
];

const db: Db & Transactional = {
  async query<Row>(text: string, params: readonly unknown[] = []) {
    store.sql.push({ text, params });
    const handler = HANDLERS.find(([start]) => text.startsWith(start));
    return (handler ? handler[1](params) : []) as Row[];
  },
  ping: async () => undefined,
  transaction(work) {
    return work(this);
  },
  close: async () => undefined,
};

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({
    config: loadConfig({
      DB_HOST: '127.0.0.1',
      DB_USER: 'root',
      DB_NAME: 'yekora_dev',
      AUTH_SECRET: KEY.toString('base64'),
      TOTP_ENCRYPTION_KEY: KEY.toString('base64'),
    }),
    db,
    rate: async () => null,
    logger: false,
    now: () => NOW,
  });
  await app.ready();
}, 30_000);

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  store.keys.clear();
  store.due = [ROW(1), ROW(2)];
  store.held = true;
  store.order = true;
  store.sql.length = 0;
});

let caller = 0;

const call = (
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  options: {
    cookie?: string;
    key?: string | null;
    payload?: object;
  } = {}
) =>
  app.inject({
    method,
    url,
    remoteAddress: `10.5.${Math.floor(++caller / 250)}.${caller % 250}`,
    payload: options.payload,
    headers: {
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      ...(options.key === null
        ? {}
        : { 'idempotency-key': options.key ?? 'k-1' }),
    },
  });

/** The writes the route itself made: the audit interceptor traces every panel request apart. */
const wrote = () =>
  store.sql.filter(
    ({ text }) =>
      /^(INSERT|UPDATE|DELETE)/.test(text) && !text.includes('audit_log')
  );

const HOLD_URL = '/v1/admin/retention/orders/YEK-2026-RET00007/legal-hold';

describe('the owner alone (orders:retention, FC 095 T2.3)', () => {
  it.each([
    ['GET', '/v1/admin/retention/preview'],
    ['PATCH', HOLD_URL],
    ['POST', '/v1/admin/retention/purge'],
  ] as const)(
    'refuses %s %s with no session (401) and to an administrator (403)',
    async (method, url) => {
      expect((await call(method, url)).statusCode).toBe(401);
      const admin = await call(method, url, {
        cookie: ADMIN_COOKIE,
        payload: method === 'GET' ? undefined : {},
      });
      expect(admin.statusCode).toBe(403);
      expect(admin.json()).toMatchObject({ detail: 'PERMISSION_DENIED' });
      expect(
        wrote().filter(({ text }) => !text.includes('idempotency'))
      ).toEqual([]);
    }
  );
});

describe('GET /v1/admin/retention/preview', () => {
  it('shows the batch that is due, as text dates, and writes nothing', async () => {
    const res = await call('GET', '/v1/admin/retention/preview?limit=10', {
      cookie: OWNER_COOKIE,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      cutoff: '2027-01-01T06:00:00.000Z',
      count: 2,
      oldest: '2026-03-01T12:00:00.000Z',
      newest: '2026-03-01T12:00:00.000Z',
      orderNumbers: ['YEK-2026-RET00001', 'YEK-2026-RET00002'],
    });
    expect(wrote()).toEqual([]);
    const read = store.sql.find(({ text }) =>
      text.startsWith('SELECT o.id, o.order_number')
    );
    expect(read?.params.at(-1)).toBe(10);
  });

  it('takes the whole batch when it is not told a size, and an empty one has no dates', async () => {
    store.due = [];
    const res = await call('GET', '/v1/admin/retention/preview', {
      cookie: OWNER_COOKIE,
    });
    expect(res.json()).toMatchObject({ count: 0, oldest: null, newest: null });
    const read = store.sql.find(({ text }) =>
      text.startsWith('SELECT o.id, o.order_number')
    );
    expect(read?.params.at(-1)).toBe(100);
  });

  it.each(['limit=0', 'limit=101', 'page=2'])('refuses ?%s', async (query) => {
    const res = await call('GET', `/v1/admin/retention/preview?${query}`, {
      cookie: OWNER_COOKIE,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ detail: 'INVALID_QUERY_PARAMS' });
  });
});

describe('PATCH /v1/admin/retention/orders/:order_number/legal-hold', () => {
  it('holds an order with a reason, once per key, and answers where it stands', async () => {
    const first = await call('PATCH', HOLD_URL, {
      cookie: OWNER_COOKIE,
      payload: { hold: true, reason: 'Litigio abierto con el cliente' },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({
      orderNumber: 'YEK-2026-RET00007',
      legalHold: true,
    });
    const updates = () =>
      store.sql.filter(({ text }) => text.startsWith('UPDATE orders'));
    expect(updates()).toHaveLength(1);
    // The same key answers again and changes nothing more.
    const again = await call('PATCH', HOLD_URL, {
      cookie: OWNER_COOKIE,
      payload: { hold: true, reason: 'Litigio abierto con el cliente' },
    });
    expect(again.json()).toEqual(first.json());
    expect(updates()).toHaveLength(1);
  });

  it('lifts the hold without asking a reason', async () => {
    const res = await call('PATCH', HOLD_URL, {
      cookie: OWNER_COOKIE,
      payload: { hold: false },
    });
    expect(res.json()).toEqual({
      orderNumber: 'YEK-2026-RET00007',
      legalHold: false,
    });
  });

  it('asks for a reason to hold (400), and refuses an order that does not exist (404)', async () => {
    const noReason = await call('PATCH', HOLD_URL, {
      cookie: OWNER_COOKIE,
      payload: { hold: true, reason: 'no' },
    });
    expect(noReason.statusCode).toBe(400);
    expect(noReason.json()).toMatchObject({
      detail: 'LEGAL_HOLD_REASON_REQUIRED',
    });
    store.order = false;
    const missing = await call('PATCH', HOLD_URL, {
      cookie: OWNER_COOKIE,
      payload: { hold: true, reason: 'Litigio abierto' },
      key: 'k-2',
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ detail: 'ORDER_NOT_FOUND' });
  });

  it('refuses a missing key, a bad number and a body that names more than it knows', async () => {
    const noKey = await call('PATCH', HOLD_URL, {
      cookie: OWNER_COOKIE,
      payload: { hold: false },
      key: null,
    });
    expect(noKey.statusCode).toBe(400);
    const badNumber = await call(
      'PATCH',
      '/v1/admin/retention/orders/NOPE/legal-hold',
      { cookie: OWNER_COOKIE, payload: { hold: false } }
    );
    expect(badNumber.json()).toMatchObject({ detail: 'INVALID_REQUEST' });
    const extra = await call('PATCH', HOLD_URL, {
      cookie: OWNER_COOKIE,
      payload: { hold: false, force: true },
    });
    expect(extra.json()).toMatchObject({ detail: 'INVALID_REQUEST' });
  });
});

describe('POST /v1/admin/retention/purge', () => {
  it('erases the batch once the owner says a backup was taken, and tells how many', async () => {
    const res = await call('POST', '/v1/admin/retention/purge', {
      cookie: OWNER_COOKIE,
      payload: { confirmBackupTaken: true, maxBatch: 50 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ purged: 2 });
    expect(
      store.sql.filter(({ text }) => text.startsWith('DELETE FROM orders'))
    ).toHaveLength(2);
    expect(
      store.sql
        .find(({ text }) => text.startsWith('SELECT o.id'))
        ?.params.at(-1)
    ).toBe(50);
  });

  it('runs once per key: the replay answers the same and erases nothing more', async () => {
    const send = () =>
      call('POST', '/v1/admin/retention/purge', {
        cookie: OWNER_COOKIE,
        payload: { confirmBackupTaken: true },
        key: 'k-once',
      });
    const first = await send();
    const deletes = () =>
      store.sql.filter(({ text }) => text.startsWith('DELETE FROM orders'));
    expect(deletes()).toHaveLength(2);
    const second = await send();
    expect(second.json()).toEqual(first.json());
    expect(deletes()).toHaveLength(2);
  });

  it('refuses without the word of the backup (400) and touches nothing', async () => {
    for (const payload of [{ confirmBackupTaken: false }, {}]) {
      const res = await call('POST', '/v1/admin/retention/purge', {
        cookie: OWNER_COOKIE,
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
    const unconfirmed = await call('POST', '/v1/admin/retention/purge', {
      cookie: OWNER_COOKIE,
      payload: { confirmBackupTaken: false },
      key: 'k-3',
    });
    expect(unconfirmed.json()).toMatchObject({
      detail: 'RETENTION_BACKUP_NOT_CONFIRMED',
    });
    expect(store.sql.filter(({ text }) => text.startsWith('DELETE'))).toEqual(
      []
    );
  });

  it('refuses a missing key and a batch beyond 100', async () => {
    const noKey = await call('POST', '/v1/admin/retention/purge', {
      cookie: OWNER_COOKIE,
      payload: { confirmBackupTaken: true },
      key: null,
    });
    expect(noKey.statusCode).toBe(400);
    const tooBig = await call('POST', '/v1/admin/retention/purge', {
      cookie: OWNER_COOKIE,
      payload: { confirmBackupTaken: true, maxBatch: 101 },
    });
    expect(tooBig.json()).toMatchObject({ detail: 'INVALID_REQUEST' });
  });
});
