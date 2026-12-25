/**
 * FC 127 F0 evidence of `/v1/admin/locations`: the guard of each route (401, 403
 * SECOND_FACTOR_REQUIRED, 403 PERMISSION_DENIED), the validation, the refusals as problems and the
 * writes once per Idempotency-Key. The database is a table of handlers keyed by the start of each
 * statement, so the real guard, routes and service run unchanged.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { tokenHash } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-12-23T18:00:00Z');

/** Cookies: `w` the owner, `s` a seller, `c` a role without `inventory:read`, `n` an owner
 * without the authenticator. */
const PEOPLE: Record<string, { role: string; permissions: string[] }> = {
  w: { role: 'owner', permissions: ['inventory:read', 'locations:manage'] },
  s: { role: 'staff_orders', permissions: ['inventory:read'] },
  c: { role: 'counter', permissions: ['returns:view'] },
  n: { role: 'owner', permissions: ['inventory:read', 'locations:manage'] },
};
const LETTER_OF = new Map(
  Object.keys(PEOPLE).map((letter) => [tokenHash(letter.repeat(43)), letter])
);

const STORES = [
  {
    id: 4,
    code: 'BODEGA',
    name: 'Bodega',
    is_web_fulfillment: 1,
    is_active: 1,
    member: 0,
  },
  {
    id: 7,
    code: 'NORTE',
    name: 'Norte',
    is_web_fulfillment: 0,
    is_active: 1,
    member: 1,
  },
];

const store = {
  openTill: 0,
  keys: new Map<string, Record<string, unknown>>(),
  created: 0,
};

type Handler = (params: readonly unknown[]) => unknown;

const HANDLERS: [string, Handler][] = [
  [
    'SELECT s.id, s.user_id',
    (p) => {
      const letter = LETTER_OF.get(p[0] as string);
      return letter === undefined
        ? []
        : [
            {
              id: p[0],
              user_id: letter,
              email: 'x@example.test',
              full_name: 'X',
            },
          ];
    },
  ],
  [
    'SELECT ur.role_id',
    (p) => {
      const person = PEOPLE[p[0] as string];
      return person.permissions.map((permission_id) => ({
        role_id: person.role,
        permission_id,
      }));
    },
  ],
  [
    'SELECT is_totp_enabled',
    (p) => [{ is_totp_enabled: p[0] === 'n' ? 0 : 1 }],
  ],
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
  ['SELECT l.id, l.code', () => STORES],
  [
    'SELECT id, code, name FROM store_locations WHERE is_active = 1',
    () => STORES.map(({ id, code, name }) => ({ id, code, name })),
  ],
  ['SELECT id, code, name', () => STORES],
  [
    'SELECT EXISTS',
    () => [{ open_till: store.openTill, in_transit: 0, pending: 0 }],
  ],
  [
    'INSERT INTO store_locations',
    () => {
      store.created += 1;
      return { insertId: 12 };
    },
  ],
];

const db: Db & Transactional = {
  async query<Row>(text: string, params: readonly unknown[] = []) {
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
  store.created = 0;
  store.openTill = 0;
});

const URL = '/v1/admin/locations';

const send = (
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  options: { who?: string; key?: string; payload?: unknown } = {}
) =>
  app.inject({
    method,
    url,
    headers: {
      ...(options.who && {
        cookie: `__Host-yekora_session=${options.who.repeat(43)}`,
      }),
      ...(options.payload !== undefined && {
        'content-type': 'application/json',
      }),
      ...(options.key && { 'idempotency-key': options.key }),
    },
    ...(options.payload !== undefined && {
      payload: JSON.stringify(options.payload),
    }),
  });

describe('the guard of the stores', () => {
  it.each([
    ['GET', URL, undefined],
    ['GET', `${URL}/directory`, undefined],
    ['POST', URL, { code: 'CENTRO', name: 'Centro' }],
    ['PATCH', `${URL}/7`, { name: 'Norte 2' }],
  ] as const)(
    '%s %s needs a session and the authenticator',
    async (method, url, payload) => {
      expect((await send(method, url, { payload })).statusCode).toBe(401);
      expect(
        (await send(method, url, { who: 'n', key: 'k-0', payload })).json()
          .detail
      ).toBe('SECOND_FACTOR_REQUIRED');
    }
  );

  it('lets a seller read its stores and edit none', async () => {
    const read = await send('GET', URL, { who: 's' });
    expect(read.statusCode).toBe(200);
    expect(read.json().items).toEqual([
      {
        id: 7,
        code: 'NORTE',
        name: 'Norte',
        isWebFulfillment: false,
        isActive: true,
      },
    ]);
    for (const [method, url] of [
      ['POST', URL],
      ['PATCH', `${URL}/7`],
    ] as const) {
      const refused = await send(method, url, {
        who: 's',
        key: 'k-1',
        payload: { name: 'Otra' },
      });
      expect(refused.statusCode).toBe(403);
      expect(refused.json().detail).toBe('PERMISSION_DENIED');
    }
  });
});

describe('GET /v1/admin/locations/directory', () => {
  it('names every active store to a seller who works in one of them, and says nothing else (FC 131, Enmienda 2)', async () => {
    const answer = await send('GET', `${URL}/directory`, { who: 's' });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toEqual({
      items: [
        { id: 4, code: 'BODEGA', name: 'Bodega' },
        { id: 7, code: 'NORTE', name: 'Norte' },
      ],
    });
    // Its own list still shows only the store it works in (FC 127 T1.3).
    const own = await send('GET', URL, { who: 's' });
    expect(own.json().items).toHaveLength(1);
  });

  it('refuses a role without inventory:read', async () => {
    const refused = await send('GET', `${URL}/directory`, { who: 'c' });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().detail).toBe('PERMISSION_DENIED');
  });
});

describe('POST /v1/admin/locations', () => {
  const NEW = { code: 'CENTRO', name: 'Centro' };

  it('creates a store, inactive, once per key', async () => {
    const first = await send('POST', URL, {
      who: 'w',
      key: 'k-2',
      payload: NEW,
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ id: 12, isActive: false });
    const again = await send('POST', URL, {
      who: 'w',
      key: 'k-2',
      payload: NEW,
    });
    expect(again.headers['idempotency-status']).toBe('IDEMP_REPLAY_SUCCESS');
    expect(store.created).toBe(1);
  });

  it('answers 409 to a code taken, and 400 without a key or with a body that is not a store', async () => {
    const taken = await send('POST', URL, {
      who: 'w',
      key: 'k-3',
      payload: { code: 'NORTE', name: 'Norte' },
    });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().detail).toBe('LOCATION_CODE_TAKEN');
    expect(
      (await send('POST', URL, { who: 'w', payload: NEW })).json().detail
    ).toBe('IDEMP_KEY_MISSING');
    const active = await send('POST', URL, {
      who: 'w',
      key: 'k-4',
      payload: { ...NEW, isActive: true },
    });
    expect(active.statusCode).toBe(400);
    expect(active.json().detail).toBe('INVALID_REQUEST');
  });
});

describe('PATCH /v1/admin/locations/:id', () => {
  it('renames a store', async () => {
    const answer = await send('PATCH', `${URL}/7`, {
      who: 'w',
      key: 'k-5',
      payload: { name: 'Norte 2' },
    });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toMatchObject({ id: 7, name: 'Norte 2' });
  });

  it('never leaves the online store without its warehouse, and does not know a missing store', async () => {
    const off = await send('PATCH', `${URL}/4`, {
      who: 'w',
      key: 'k-6',
      payload: { isActive: false },
    });
    expect(off.statusCode).toBe(409);
    expect(off.json().detail).toBe('WEB_FULFILLMENT_LOCATION_REQUIRED');
    const missing = await send('PATCH', `${URL}/99`, {
      who: 'w',
      key: 'k-7',
      payload: { name: 'Nada' },
    });
    expect(missing.statusCode).toBe(404);
  });

  it('does not switch off a store with something open (FC 131 T1.5)', async () => {
    const off = (key: string) =>
      send('PATCH', `${URL}/7`, {
        who: 'w',
        key,
        payload: { isActive: false },
      });
    store.openTill = 1;
    const refused = await off('k-9');
    expect(refused.statusCode).toBe(409);
    expect(refused.json().detail).toBe('LOCATION_HAS_ACTIVE_OPERATIONS');
    store.openTill = 0;
    expect((await off('k-10')).json()).toMatchObject({ isActive: false });
  });

  it('is a 400 without a key, with a bad id or with nothing to change', async () => {
    const payload = { name: 'Norte 2' };
    expect(
      (await send('PATCH', `${URL}/7`, { who: 'w', payload })).json().detail
    ).toBe('IDEMP_KEY_MISSING');
    for (const [url, body] of [
      [`${URL}/abc`, payload],
      [`${URL}/7`, {}],
    ] as const) {
      const bad = await send('PATCH', url, {
        who: 'w',
        key: 'k-8',
        payload: body,
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().detail).toBe('INVALID_REQUEST');
    }
  });
});
