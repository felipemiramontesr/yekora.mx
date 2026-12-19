/**
 * FC 085 evidence of the pricing API: the permissions to read and to write (T2.4), the lists by
 * cursor (T2.5), the writes once per UUIDv4 key with their refusals (T1.1), a window without a
 * zone refused as INVALID_WINDOW (T2.11) and DELETE refused on every path (T2.4).
 *
 * The database is an in-memory table of handlers keyed by the start of each statement, so the
 * real guard, routes and services run unchanged.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { tokenHash } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-12-02T18:00:00Z');
const encodeCursor = (key: object) =>
  Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');

const OWNER = 'a0000000-0000-4000-8000-000000000001';
const SELLER = 'a0000000-0000-4000-8000-000000000002';
const BUYER = 'a0000000-0000-4000-8000-000000000003';

/** Session cookies: `w` writes prices, `r` only reads them, `b` has neither. */
const TOKENS = new Map([
  [tokenHash('w'.repeat(43)), OWNER],
  [tokenHash('r'.repeat(43)), SELLER],
  [tokenHash('b'.repeat(43)), BUYER],
]);
const session = (letter: string) =>
  `__Host-yekora_session=${letter.repeat(43)}`;

const PERMISSIONS: Record<string, string[]> = {
  [OWNER]: ['account:self', 'pricing:read', 'pricing:write'],
  [SELLER]: ['account:self', 'pricing:read'],
  [BUYER]: ['account:self'],
};

const PROMOTION_ROW = {
  id: 3,
  product_id: 7,
  sku: 'YEK-MOCH-01',
  name_es: 'Mochila',
  name_en: 'Backpack',
  price_mxn_cents: 185000,
  promo_price_mxn_cents: 149000,
  starts_at: new Date('2026-12-05T06:00:00Z'),
  ends_at: new Date('2026-12-31T06:00:00Z'),
  is_active: 1,
  created_at: NOW,
};
const COUPON_ROW = {
  id: 5,
  code: 'VERANO10',
  discount_type: 'PERCENT',
  discount_value: 10,
  min_subtotal_mxn_cents: 0,
  max_discount_mxn_cents: null,
  max_uses: null,
  max_uses_per_customer: null,
  used_count: 0,
  starts_at: new Date('2026-12-05T06:00:00Z'),
  ends_at: new Date('2026-12-31T06:00:00Z'),
  is_active: 1,
  created_at: NOW,
  scope_product_id: null,
  scope_product_sku: null,
  scope_discipline: null,
};

const store = {
  product: true,
  promotionExists: true,
  codeTaken: false,
  promotions: [] as unknown[][],
  coupons: [] as unknown[][],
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
    'SELECT price_mxn_cents FROM products',
    () => (store.product ? [{ price_mxn_cents: 185000 }] : []),
  ],
  [
    'SELECT product_id FROM product_promotions',
    () => (store.promotionExists ? [{ product_id: 7 }] : []),
  ],
  ['SELECT id FROM product_promotions', () => []],
  [
    'INSERT INTO product_promotions',
    (p) => {
      store.promotions.push([...p]);
      return { insertId: 3 };
    },
  ],
  [
    'SELECT pp.id',
    (p) => {
      store.lastList = p;
      return [PROMOTION_ROW];
    },
  ],
  [
    'SELECT is_active FROM products',
    () => (store.product ? [{ is_active: 1 }] : []),
  ],
  ['SELECT is_active FROM categories', () => [{ is_active: 1 }]],
  ['SELECT id FROM coupons', () => (store.codeTaken ? [{ id: 1 }] : [])],
  [
    'INSERT INTO coupons',
    (p) => {
      store.coupons.push([...p]);
      return { insertId: 5 };
    },
  ],
  [
    'SELECT id, code',
    (p) => {
      store.lastList = p;
      return [COUPON_ROW];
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
  store.product = true;
  store.promotionExists = true;
  store.codeTaken = false;
  store.promotions = [];
  store.coupons = [];
  store.keys.clear();
});

let counter = 0;
const nextKey = () => {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
};

const OFFER = {
  productId: 7,
  promoPriceMxnCents: 149000,
  startsAt: '2026-12-05T00:00:00-06:00',
  endsAt: '2026-12-31T00:00:00-06:00',
};
const COUPON = {
  code: ' verano10 ',
  discountType: 'PERCENT',
  discountValue: 10,
  minSubtotalMxnCents: 0,
  maxDiscountMxnCents: null,
  maxUses: null,
  maxUsesPerCustomer: null,
  startsAt: '2026-12-05T06:00:00Z',
  endsAt: '2026-12-31T06:00:00Z',
};

const send = (
  method: 'POST' | 'PATCH',
  url: string,
  payload: object,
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
    payload,
  });
};

const get = (url: string, who = 'r') =>
  app.inject({ url, headers: { cookie: session(who) } });

describe('permissions of the pricing console (T2.4)', () => {
  it('lets only pricing:read list and only pricing:write change', async () => {
    for (const url of [
      '/v1/admin/pricing/promotions',
      '/v1/admin/pricing/coupons',
    ]) {
      expect((await get(url)).statusCode).toBe(200);
      expect((await get(url, 'b')).statusCode).toBe(403);
    }
    expect(
      (await send('POST', '/v1/admin/pricing/promotions', OFFER, { who: 'r' }))
        .statusCode
    ).toBe(403);
    expect(store.promotions).toEqual([]);
  });
});

describe('the lists go by cursor (T2.5)', () => {
  it('passes the filters and the cursor of the offers, and of the coupons', async () => {
    const cursor = encodeCursor({ t: '2026-12-03T00:00:00.000Z', i: 9 });
    const offers = await get(
      `/v1/admin/pricing/promotions?productId=7&activeOnly=true&limit=10&cursor=${cursor}`
    );
    expect(offers.json().items[0]).toMatchObject({ id: 3, sku: 'YEK-MOCH-01' });
    expect(store.lastList.slice(0, 3)).toEqual([7, 7, 1]);
    expect(store.lastList.at(-1)).toBe(11);
    const coupons = await get(
      `/v1/admin/pricing/coupons?activeOnly=true&cursor=${cursor}`
    );
    expect(coupons.json().items[0]).toMatchObject({ code: 'VERANO10' });
    expect(store.lastList[0]).toBe(1);
    expect(store.lastList[5]).toEqual(new Date('2026-12-03T00:00:00.000Z'));
  });

  it('hands the search and its language to both lists, and refuses a search too long (FC 105 F2)', async () => {
    await get('/v1/admin/pricing/promotions?q=moch&lang=es-MX');
    expect(store.lastList[3]).toBe('%moch%');
    await get('/v1/admin/pricing/coupons?q=Fixed&lang=en');
    expect(store.lastList.slice(1, 4)).toEqual([
      '%Fixed%',
      '%Fixed%',
      ['FIXED_MXN'],
    ]);
    const long = await get(`/v1/admin/pricing/coupons?q=${'a'.repeat(201)}`);
    expect(long.statusCode).toBe(400);
    expect(long.body).not.toContain('aaaa');
  });

  it('refuses the paging of before and a cursor that is not one', async () => {
    for (const url of [
      '/v1/admin/pricing/promotions?page=2',
      '/v1/admin/pricing/coupons?cursor=x',
    ]) {
      const res = await get(url);
      expect(res.statusCode).toBe(400);
    }
    expect(
      (await get('/v1/admin/pricing/coupons?cursor=x')).json().detail
    ).toBe('INVALID_CURSOR');
  });
});

describe('the writes of offers (T1.1, T2.11)', () => {
  it('creates an offer once per key: 201, then the same answer again', async () => {
    const key = nextKey();
    const first = await send('POST', '/v1/admin/pricing/promotions', OFFER, {
      key,
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ id: 3, promoPriceMxnCents: 149000 });
    const again = await send('POST', '/v1/admin/pricing/promotions', OFFER, {
      key,
    });
    expect(again.statusCode).toBe(201);
    expect(store.promotions).toHaveLength(1);
  });

  it.each([
    ['no key', OFFER, null, 400, 'IDEMP_KEY_INVALID'],
    ['a key that is not a UUIDv4', OFFER, 'mine', 400, 'IDEMP_KEY_INVALID'],
    [
      'a window without a zone (local time sent as if it were UTC)',
      { ...OFFER, startsAt: '2026-12-05T00:00:00' },
      undefined,
      400,
      'INVALID_WINDOW',
    ],
    [
      'an unknown field',
      { ...OFFER, note: 'x' },
      undefined,
      400,
      'PRICING_VALIDATION_ERROR',
    ],
    [
      'an offer that is not below the regular price',
      { ...OFFER, promoPriceMxnCents: 185000 },
      undefined,
      400,
      'PROMO_PRICE_NOT_LOWER',
    ],
  ] as const)('refuses %s', async (_case, payload, key, status, code) => {
    const res = await send('POST', '/v1/admin/pricing/promotions', payload, {
      key,
    });
    expect(res.statusCode).toBe(status);
    expect(res.json().detail).toBe(code);
    expect(store.promotions).toEqual([]);
  });

  it('refuses an offer for a product that does not exist with a 404', async () => {
    store.product = false;
    const res = await send('POST', '/v1/admin/pricing/promotions', OFFER);
    expect(res.statusCode).toBe(404);
    expect(res.json().detail).toBe('PRODUCT_NOT_FOUND');
  });

  it('retires an offer (200) and refuses an id that is not one', async () => {
    const res = await send('PATCH', '/v1/admin/pricing/promotions/3', {
      isActive: false,
    });
    expect(res.statusCode).toBe(200);
    const bad = await send('PATCH', '/v1/admin/pricing/promotions/x', {
      isActive: false,
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().detail).toBe('PRICING_VALIDATION_ERROR');
    store.promotionExists = false;
    expect(
      (
        await send('PATCH', '/v1/admin/pricing/promotions/4', {
          isActive: false,
        })
      ).statusCode
    ).toBe(404);
  });
});

describe('the writes of coupons', () => {
  it('creates a coupon with its code normalized, and refuses a code that is taken', async () => {
    const res = await send('POST', '/v1/admin/pricing/coupons', COUPON);
    expect(res.statusCode).toBe(201);
    expect(store.coupons[0][0]).toBe('VERANO10');
    store.codeTaken = true;
    const taken = await send('POST', '/v1/admin/pricing/coupons', COUPON);
    expect(taken.statusCode).toBe(409);
    expect(taken.json().detail).toBe('COUPON_CODE_EXISTS');
  });

  it('refuses a value that does not fit its type and a code that cannot exist', async () => {
    for (const payload of [
      { ...COUPON, discountValue: 95 },
      { ...COUPON, code: 'a b' },
    ]) {
      const res = await send('POST', '/v1/admin/pricing/coupons', payload);
      expect(res.statusCode).toBe(400);
      expect(res.json().detail).toBe('PRICING_VALIDATION_ERROR');
    }
  });

  it('refuses a scope that names two things (400) or something that is not there (422) (FC 113 T1.1)', async () => {
    const both = await send('POST', '/v1/admin/pricing/coupons', {
      ...COUPON,
      scopeProductId: 7,
      scopeDiscipline: 'campismo',
    });
    expect([both.statusCode, both.json().detail]).toEqual([
      400,
      'COUPON_SCOPE_CONFLICT',
    ]);
    store.product = false;
    const gone = await send('POST', '/v1/admin/pricing/coupons', {
      ...COUPON,
      scopeProductId: 7,
    });
    expect([gone.statusCode, gone.json().detail]).toEqual([
      422,
      'COUPON_SCOPE_TARGET_INVALID',
    ]);
    expect(store.coupons).toEqual([]);
  });

  it('changes a coupon but never its code', async () => {
    expect(
      (await send('PATCH', '/v1/admin/pricing/coupons/5', { maxUses: 50 }))
        .statusCode
    ).toBe(200);
    const res = await send('PATCH', '/v1/admin/pricing/coupons/5', {
      code: 'OTRO',
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('an offer or a coupon is retired, never erased (T2.4)', () => {
  it.each([
    ['/v1/admin/pricing/promotions', 'GET, HEAD, POST'],
    ['/v1/admin/pricing/promotions/3', 'PATCH'],
    ['/v1/admin/pricing/coupons', 'GET, HEAD, POST'],
    ['/v1/admin/pricing/coupons/5', 'PATCH'],
  ])('DELETE %s answers 405 PRICING_DELETE_FORBIDDEN', async (url, allow) => {
    const res = await app.inject({
      method: 'DELETE',
      url,
      headers: { cookie: session('w') },
    });
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe(allow);
    expect(res.json().detail).toBe('PRICING_DELETE_FORBIDDEN');
  });
});
