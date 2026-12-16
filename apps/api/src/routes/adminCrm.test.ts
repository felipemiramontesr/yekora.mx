/**
 * FC 087 evidence of the CRM API: `crm:read` to look and `crm:write` to change (T2.4), the lists
 * by cursor (T2.5), each write once per UUIDv4 key with its refusals (T1.1–T1.4), a tag taken off
 * with a POST (804_AN) and the erasing of a note or a tag refused with a 405 (T0.2).
 *
 * The database is an in-memory table of handlers keyed by the start of each statement, so the
 * real guard, routes and services run unchanged.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { CRM_RANGE_MAX_LTV_MXN_CENTS, CRM_RANGE_MAX_ORDERS } from '../contract';
import { tokenHash } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-12-03T18:00:00Z');
const encodeCursor = (key: object) =>
  Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');

const OWNER = 'a0000000-0000-4000-8000-000000000001';
const CATALOG = 'a0000000-0000-4000-8000-000000000002';
const BUYER = 'a0000000-0000-4000-8000-000000000003';
const ANA = 'c0000000-0000-4000-8000-000000000001';

/** Session cookies: `w` writes the CRM, `r` only reads it, `b` has neither. */
const TOKENS = new Map([
  [tokenHash('w'.repeat(43)), OWNER],
  [tokenHash('r'.repeat(43)), CATALOG],
  [tokenHash('b'.repeat(43)), BUYER],
]);
const session = (letter: string) =>
  `__Host-yekora_session=${letter.repeat(43)}`;

const PERMISSIONS: Record<string, string[]> = {
  [OWNER]: ['account:self', 'crm:read', 'crm:write'],
  [CATALOG]: ['account:self', 'crm:read'],
  [BUYER]: ['account:self'],
};

const TAG_ROW = {
  id: 4,
  slug: 'mayoreo',
  name: 'Mayoreo',
  description: null,
  is_active: 1,
  created_at: NOW,
};

const store = {
  customer: true,
  slugTaken: false,
  notes: [] as unknown[][],
  links: [] as unknown[][],
  keys: new Map<string, Record<string, unknown>>(),
  lastList: [] as readonly unknown[],
};

type Handler = (params: readonly unknown[]) => unknown;

const HANDLERS: [string, Handler][] = [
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
        role_id: 'owner',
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
  [
    'SELECT u.id, u.email, u.full_name, u.created_at',
    (p) => {
      store.lastList = p;
      return [
        {
          id: ANA,
          email: 'ana@x.test',
          full_name: 'Ana',
          created_at: NOW,
          opt_in: 1,
        },
      ];
    },
  ],
  [
    'SELECT u.id, u.email, u.full_name, u.phone_enc',
    () =>
      store.customer
        ? [
            {
              id: ANA,
              email: 'ana@x.test',
              full_name: 'Ana',
              phone_enc: null,
              preferred_locale: 'es',
              created_at: NOW,
              opt_in: 0,
            },
          ]
        : [],
  ],
  ['SELECT u.id FROM users u', (p) => (store.customer ? [{ id: p[0] }] : [])],
  [
    'INSERT INTO customer_notes',
    (p) => {
      store.notes.push([...p]);
      return { insertId: 7 };
    },
  ],
  [
    'SELECT n.id, n.body',
    () => [{ id: 7, body: 'Prefiere DHL', author_name: 'X', created_at: NOW }],
  ],
  ['SELECT id FROM crm_tags', () => (store.slugTaken ? [{ id: 1 }] : [])],
  ['INSERT INTO crm_tags', () => ({ insertId: 4 })],
  [
    'SELECT id, slug, name, description',
    (p) => {
      store.lastList = p;
      return [TAG_ROW];
    },
  ],
  [
    'INSERT INTO customer_tag_links',
    (p) => {
      store.links.push([...p]);
      return [];
    },
  ],
  ['SELECT t.slug FROM customer_tag_links', () => [{ slug: 'mayoreo' }]],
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
  store.customer = true;
  store.slugTaken = false;
  store.notes = [];
  store.links = [];
  store.keys.clear();
});

let counter = 0;
const nextKey = () => {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
};

const send = (
  method: 'POST' | 'PATCH',
  url: string,
  payload?: object,
  options: { who?: string; key?: string | null } = {}
) => {
  const key = options.key === undefined ? nextKey() : options.key;
  return app.inject({
    method,
    url,
    headers: {
      cookie: session(options.who ?? 'w'),
      ...(key === null ? {} : { 'idempotency-key': key }),
    },
    ...(payload === undefined ? {} : { payload }),
  });
};

const get = (url: string, who = 'r') =>
  app.inject({ url, headers: { cookie: session(who) } });

const CUSTOMERS = '/v1/admin/crm/customers';
const TAGS = '/v1/admin/crm/tags';

describe('permissions of the CRM (T2.4)', () => {
  it('lets crm:read look and only crm:write change', async () => {
    for (const url of [CUSTOMERS, `${CUSTOMERS}/${ANA}`, TAGS]) {
      expect((await get(url)).statusCode).toBe(200);
      expect((await get(url, 'b')).statusCode).toBe(403);
    }
    const res = await send(
      'POST',
      `${CUSTOMERS}/${ANA}/notes`,
      { body: 'Prefiere DHL' },
      { who: 'r' }
    );
    expect(res.statusCode).toBe(403);
    expect(store.notes).toEqual([]);
  });
});

describe('the lists go by cursor (T2.5)', () => {
  it('passes the filters and the cursor of the directory', async () => {
    const cursor = encodeCursor({ t: '2026-12-01T00:00:00.000Z', u: ANA });
    const res = await get(
      `${CUSTOMERS}?tagSlug=mayoreo&marketingOptIn=true&search=ana&limit=10&cursor=${cursor}`
    );
    expect(res.json().items[0]).toMatchObject({
      id: ANA,
      marketingOptIn: true,
      metrics: { segment: 'PROSPECT' },
    });
    expect(store.lastList.slice(0, 5)).toEqual([
      'mayoreo',
      'mayoreo',
      1,
      1,
      'ana%',
    ]);
    expect(store.lastList.at(-1)).toBe(11);
    await get(`${CUSTOMERS}?marketingOptIn=false`);
    expect(store.lastList.slice(2, 4)).toEqual([0, 0]);
  });

  it('passes the cursor of the tags and their filter', async () => {
    const cursor = encodeCursor({ k: 'Ma', i: 2 });
    const res = await get(`${TAGS}?activeOnly=true&cursor=${cursor}`);
    expect(res.json().items[0]).toMatchObject({ id: 4, slug: 'mayoreo' });
    expect(store.lastList).toEqual([
      1,
      null,
      null,
      null,
      null,
      [''],
      'Ma',
      'Ma',
      'Ma',
      2,
      51,
    ]);
  });

  it('hands the search and its language to both lists (FC 105 F2)', async () => {
    await get(`${TAGS}?q=mayo&lang=es-MX`);
    expect(store.lastList.slice(1, 3)).toEqual(['%mayo%', '%mayo%']);
    await get(`${CUSTOMERS}?q=vip&lang=en`);
    expect(store.lastList).toContainEqual(['VIP']);
    const long = await get(`${CUSTOMERS}?q=${'a'.repeat(201)}`);
    expect(long.statusCode).toBe(400);
    expect(long.body).not.toContain('aaaa');
  });

  it('hands the ranges of orders and LTV to the directory, and refuses a range that does not apply (FC 105 F3b, T1.5)', async () => {
    const ok = await get(
      `${CUSTOMERS}?minOrders=2&maxOrders=9&minLtvMxnCents=100&maxLtvMxnCents=500000`
    );
    expect(ok.statusCode).toBe(200);
    expect(store.lastList.slice(7, 16)).toEqual([
      1, 2, 2, 9, 9, 100, 100, 500_000, 500_000,
    ]);
    for (const query of [
      'minOrders=9&maxOrders=2',
      'minLtvMxnCents=500&maxLtvMxnCents=100',
      `maxOrders=${CRM_RANGE_MAX_ORDERS + 1}`,
      `maxLtvMxnCents=${CRM_RANGE_MAX_LTV_MXN_CENTS + 1}`,
      'minOrders=-1',
      'minLtvMxnCents=1.5',
    ]) {
      const bad = await get(`${CUSTOMERS}?${query}`);
      expect(bad.statusCode).toBe(400);
      expect(bad.json().detail).toBe('INVALID_QUERY_PARAMS');
    }
  });

  it.each([
    `${CUSTOMERS}?page=2`,
    `${CUSTOMERS}?cursor=x`,
    `${CUSTOMERS}/${ANA}?cursor=x`,
    `${TAGS}?cursor=x`,
    `${TAGS}?activeOnly=si`,
  ])('refuses %s with a 400', async (url) => {
    expect((await get(url)).statusCode).toBe(400);
  });

  it('names a cursor that is not one', async () => {
    expect((await get(`${TAGS}?cursor=x`)).json().detail).toBe(
      'INVALID_CURSOR'
    );
  });
});

describe('the card of one customer', () => {
  it('answers the card, with no phone where there is no key', async () => {
    const res = await get(`${CUSTOMERS}/${ANA}`);
    expect(res.json()).toMatchObject({
      id: ANA,
      phone: null,
      notes: { items: [{ id: 7 }] },
    });
  });

  it('answers 404 to an id that is not one and to an account that is not a customer', async () => {
    const bad = await get(`${CUSTOMERS}/x`);
    expect(bad.statusCode).toBe(404);
    expect(bad.json().detail).toBe('CUSTOMER_NOT_FOUND');
    store.customer = false;
    const staff = await get(`${CUSTOMERS}/${OWNER}`);
    expect(staff.statusCode).toBe(404);
    expect(staff.json().detail).toBe('CUSTOMER_NOT_FOUND');
  });
});

describe('the writes run once per key (T1.1–T1.4)', () => {
  it('writes a note once per key: 201, then the same answer again', async () => {
    const key = nextKey();
    const url = `${CUSTOMERS}/${ANA}/notes`;
    const first = await send('POST', url, { body: 'Prefiere DHL' }, { key });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ id: 7, body: 'Prefiere DHL' });
    const again = await send('POST', url, { body: 'Prefiere DHL' }, { key });
    expect(again.statusCode).toBe(201);
    expect(store.notes).toHaveLength(1);
  });

  it.each([
    ['no key', { body: 'Nota' }, null, 'IDEMP_KEY_INVALID'],
    [
      'a key that is not a UUIDv4',
      { body: 'Nota' },
      'mine',
      'IDEMP_KEY_INVALID',
    ],
    ['a note too short', { body: ' ok ' }, undefined, 'CRM_PAYLOAD_INVALID'],
    [
      'an unknown field',
      { body: 'Nota', pin: 1 },
      undefined,
      'CRM_PAYLOAD_INVALID',
    ],
  ] as const)('refuses %s with a 400', async (_case, payload, key, code) => {
    const res = await send('POST', `${CUSTOMERS}/${ANA}/notes`, payload, {
      key,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().detail).toBe(code);
    expect(store.notes).toEqual([]);
  });

  it('refuses a note about an account that is not a customer with a 404', async () => {
    store.customer = false;
    const res = await send('POST', `${CUSTOMERS}/${OWNER}/notes`, {
      body: 'Nota',
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().detail).toBe('CUSTOMER_NOT_FOUND');
  });

  it('creates a tag (201) and refuses a slug that is taken (409)', async () => {
    const tag = { slug: 'mayoreo', name: 'Mayoreo' };
    expect((await send('POST', TAGS, tag)).statusCode).toBe(201);
    store.slugTaken = true;
    const taken = await send('POST', TAGS, tag);
    expect(taken.statusCode).toBe(409);
    expect(taken.json().detail).toBe('CRM_TAG_SLUG_EXISTS');
  });

  it('retires a tag (200) and never changes its slug', async () => {
    const res = await send('PATCH', `${TAGS}/4`, { isActive: false });
    expect(res.statusCode).toBe(200);
    for (const [url, payload] of [
      [`${TAGS}/4`, { slug: 'otra' }],
      [`${TAGS}/x`, { isActive: false }],
    ] as const) {
      const bad = await send('PATCH', url, payload);
      expect(bad.statusCode).toBe(400);
      expect(bad.json().detail).toBe('CRM_PAYLOAD_INVALID');
    }
  });

  it('gives a tag (201) and takes it off with a POST without a body (200)', async () => {
    const given = await send('POST', `${CUSTOMERS}/${ANA}/tags`, { tagId: 4 });
    expect(given.statusCode).toBe(201);
    expect(store.links[0]).toEqual([ANA, 4, OWNER]);
    const removed = await send('POST', `${CUSTOMERS}/${ANA}/tags/4/remove`);
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual({ customerId: ANA, tags: [] });
  });
});

describe('a note or a tag is never erased (T0.2)', () => {
  it.each([
    [`${TAGS}/4`, 'PATCH'],
    [`${CUSTOMERS}/${ANA}/notes/7`, ''],
  ])('DELETE %s answers 405 CRM_DELETE_FORBIDDEN', async (url, allow) => {
    const res = await app.inject({
      method: 'DELETE',
      url,
      headers: { cookie: session('w') },
    });
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe(allow);
    expect(res.json().detail).toBe('CRM_DELETE_FORBIDDEN');
  });
});
