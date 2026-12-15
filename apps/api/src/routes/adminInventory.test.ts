/**
 * FC 084 evidence of the inventory API: the permissions to read and to record (T2.5), the gate of
 * a manual movement (T1.1) and of its balance (T1.2, T2.3), once per UUIDv4 key with its audit
 * entry (T2.4), the two lists by cursor (T1.3) and the refusal of every change of the ledger
 * (T2.2).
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
/** A cursor as a page hands it out. */
const encodeCursor = (key: object) =>
  Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');
const NOW = new Date('2026-11-30T18:00:00Z');

const OWNER = 'a0000000-0000-4000-8000-000000000001';
const SELLER = 'a0000000-0000-4000-8000-000000000002';
const BUYER = 'a0000000-0000-4000-8000-000000000003';

/** Session cookies: `w` writes the inventory, `r` only reads it, `b` has neither. */
const TOKENS = new Map([
  [tokenHash('w'.repeat(43)), OWNER],
  [tokenHash('r'.repeat(43)), SELLER],
  [tokenHash('b'.repeat(43)), BUYER],
]);
const session = (letter: string) =>
  `__Host-yekora_session=${letter.repeat(43)}`;

const PERMISSIONS: Record<string, string[]> = {
  [OWNER]: ['account:self', 'inventory:read', 'inventory:write'],
  [SELLER]: ['account:self', 'inventory:read'],
  [BUYER]: ['account:self'],
};

const store = {
  product: { stock: 10, reserved_stock: 4 },
  movements: [] as unknown[][],
  audit: [] as unknown[][],
  keys: new Map<string, Record<string, unknown>>(),
  stockRows: [] as Record<string, unknown>[],
  ledgerRows: [] as Record<string, unknown>[],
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
    'SELECT stock, reserved_stock FROM products',
    (p) => (p[0] === 1 ? [{ ...store.product }] : []),
  ],
  [
    'UPDATE products SET stock = ?',
    (p) => {
      store.product.stock = p[0] as number;
      return [];
    },
  ],
  [
    'INSERT INTO inventory_movements',
    (p) => {
      store.movements.push([...p]);
      return { insertId: store.movements.length };
    },
  ],
  [
    'SELECT p.id, p.sku, p.name_es',
    (p) => {
      store.lastList = p;
      return store.stockRows;
    },
  ],
  [
    'SELECT m.id, m.created_at',
    (p) => {
      store.lastList = p;
      return store.ledgerRows;
    },
  ],
  [
    'INSERT INTO audit_log',
    (p) => {
      store.audit.push([...p]);
      return [];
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
  store.product = { stock: 10, reserved_stock: 4 };
  store.movements = [];
  store.audit = [];
  store.keys.clear();
  store.stockRows = [];
  store.ledgerRows = [];
});

let counter = 0;
const nextKey = () => {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
};

const body = {
  productId: 1,
  movementType: 'STOCK_IN',
  quantityDelta: 5,
  reason: 'Recepción de proveedor F-104',
};

const record = (
  patch: Record<string, unknown> = {},
  options: { who?: string; key?: string | null } = {}
) => {
  const key = options.key === undefined ? nextKey() : options.key;
  return app.inject({
    method: 'POST',
    url: '/v1/admin/inventory/movements',
    headers: {
      cookie: session(options.who ?? 'w'),
      ...(key === null ? {} : { 'idempotency-key': key }),
    },
    payload: { ...body, ...patch },
  });
};

const get = (url: string, who = 'r') =>
  app.inject({ url, headers: { cookie: session(who) } });

/** The audit entries of the service (the hook writes one more per request). */
const movementsAudited = () =>
  store.audit.filter((row) => row[1] === 'INVENTORY_MOVEMENT');

describe('permissions of the inventory (T2.5)', () => {
  it('lets only inventory:read list and only inventory:write record', async () => {
    for (const url of [
      '/v1/admin/inventory/summary',
      '/v1/admin/inventory/movements',
    ]) {
      expect((await get(url)).statusCode).toBe(200);
      expect((await get(url, 'b')).statusCode).toBe(403);
    }
    expect((await record({}, { who: 'r' })).statusCode).toBe(403);
    expect(store.movements).toEqual([]);
  });
});

describe('T1.1 gate of a manual movement', () => {
  it.each([
    ['no key', {}, null, 'IDEMP_KEY_INVALID'],
    ['a key that is not a UUIDv4', {}, 'mine', 'IDEMP_KEY_INVALID'],
    [
      'an automatic type',
      { movementType: 'POS_SALE' },
      undefined,
      'INV_VALIDATION_ERROR',
    ],
    [
      'a stock-in that subtracts',
      { quantityDelta: -1 },
      undefined,
      'INV_VALIDATION_ERROR',
    ],
    [
      'shrinkage that adds',
      { movementType: 'SHRINKAGE' },
      undefined,
      'INV_VALIDATION_ERROR',
    ],
    [
      'an adjustment of nothing',
      { movementType: 'MANUAL_ADJUSTMENT', quantityDelta: 0 },
      undefined,
      'INV_VALIDATION_ERROR',
    ],
    ['an unknown field', { note: 'x' }, undefined, 'INV_VALIDATION_ERROR'],
    ['a short reason', { reason: ' ab ' }, undefined, 'INV_REASON_INVALID'],
    [
      'an address in the reason',
      { reason: 'de ana@x.test' },
      undefined,
      'INV_REASON_INVALID',
    ],
    [
      'a phone in the reason',
      { reason: 'llamar 5512345678' },
      undefined,
      'INV_REASON_INVALID',
    ],
    [
      'a reason too long',
      { reason: 'a'.repeat(256) },
      undefined,
      'INV_REASON_INVALID',
    ],
  ])('refuses %s', async (_case, patch, key, code) => {
    const res = await record(patch, { key });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ detail: code });
    expect(store.movements).toEqual([]);
  });
});

describe('T1.2 balance of a manual movement (T2.3)', () => {
  it('records the movement, the new stock and the audit entry together', async () => {
    const res = await record();
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      id: 1,
      productId: 1,
      movementType: 'STOCK_IN',
      quantityDelta: 5,
      stockBefore: 10,
      stockAfter: 15,
    });
    expect(store.product.stock).toBe(15);
    expect(store.movements).toEqual([
      [1, 'STOCK_IN', 5, 10, 15, body.reason, OWNER],
    ]);
    expect(movementsAudited()).toHaveLength(1);
  });

  it('takes an adjustment down to exactly what is reserved', async () => {
    const res = await record({
      movementType: 'MANUAL_ADJUSTMENT',
      quantityDelta: -6,
    });
    expect(res.json()).toMatchObject({ stockAfter: 4 });
  });

  it.each([
    [{ productId: 2 }, 404, 'INV_PRODUCT_NOT_FOUND'],
    [
      { movementType: 'SHRINKAGE', quantityDelta: -11 },
      409,
      'INV_STOCK_NEGATIVE_REJECT',
    ],
    [
      { movementType: 'SHRINKAGE', quantityDelta: -7 },
      409,
      'INV_STOCK_BELOW_RESERVED',
    ],
    [{ quantityDelta: 999_991 }, 400, 'INV_STOCK_CAP_EXCEEDED'],
  ])('refuses %j and writes nothing', async (patch, status, code) => {
    const res = await record(patch);
    expect(res.statusCode).toBe(status);
    expect(res.json()).toMatchObject({ detail: code });
    expect(store.product.stock).toBe(10);
    expect(store.movements).toEqual([]);
    expect(movementsAudited()).toEqual([]);
  });
});

describe('once per key (T2.4)', () => {
  it('replays the first answer, and refuses the key for another movement', async () => {
    const key = nextKey();
    const first = await record({}, { key });
    const again = await record({}, { key });
    expect(again.json()).toEqual(first.json());
    expect(again.headers['idempotency-status']).toBe('IDEMP_REPLAY_SUCCESS');
    expect(store.movements).toHaveLength(1);
    const other = await record({ quantityDelta: 6 }, { key });
    expect(other.statusCode).toBe(409);
    expect(other.json()).toMatchObject({ detail: 'IDEMP_PAYLOAD_MISMATCH' });
  });
});

describe('the ledger is append-only (T2.2)', () => {
  it.each([
    ['/v1/admin/inventory/movements', 'GET, HEAD, POST'],
    ['/v1/admin/inventory/movements/7', 'OPTIONS'],
  ])('answers 405 to every change of %s', async (url, allow) => {
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
      const res = await app.inject({ method, url });
      expect(res.statusCode).toBe(405);
      expect(res.headers.allow).toBe(allow);
      expect(res.json()).toMatchObject({ detail: 'INV_LEDGER_IMMUTABLE' });
    }
  });
});

describe('the two lists by cursor (T2.6)', () => {
  const product = (id: number) => ({
    id,
    sku: `SKU-${id}`,
    name_es: `Mochila ${id}`,
    name_en: `Pack ${id}`,
    stock: 3,
    reserved_stock: 1,
    is_active: id === 1 ? 1 : 0,
  });

  it('pages the stock by name and hands back where to go on', async () => {
    store.stockRows = [product(1), product(2)];
    const res = await get(
      '/v1/admin/inventory/summary?limit=1&q=100%25_%5C&lowStockOnly=true'
    );
    expect(res.json()).toEqual({
      items: [
        {
          productId: 1,
          sku: 'SKU-1',
          nameEs: 'Mochila 1',
          nameEn: 'Pack 1',
          stock: 3,
          reservedStock: 1,
          isActive: true,
        },
      ],
      nextCursor: encodeCursor({ k: 'Mochila 1', i: 1 }),
      hasMore: true,
      limit: 1,
    });
    // The wildcards and the backslash the person typed are searched as text.
    expect(store.lastList[0]).toBe('%100\\%\\_\\\\%');
    expect(store.lastList[6]).toBe(1);
    await get(
      `/v1/admin/inventory/summary?cursor=${res.json().nextCursor as string}`
    );
    expect(store.lastList.slice(8)).toEqual([
      'Mochila 1',
      'Mochila 1',
      'Mochila 1',
      1,
      51,
    ]);
  });

  it('pages the ledger newest first, with the order and the return it came from', async () => {
    const row = (id: number, returned: number | null) => ({
      id,
      created_at: new Date('2026-11-30T10:00:00Z'),
      product_id: 1,
      sku: 'SKU-1',
      name_es: 'Mochila',
      name_en: 'Pack',
      movement_type: 'RETURN_RESTOCK',
      quantity_delta: 1,
      stock_before: 2,
      stock_after: 3,
      reason: null,
      order_number: 'YEK-2026-AB12CD34',
      reference_return_id: returned,
    });
    store.ledgerRows = [row(8, 5), row(7, null), row(6, null)];
    const res = await get(
      '/v1/admin/inventory/movements?limit=2&productId=1&sku=SKU-1&movementType=RETURN_RESTOCK'
    );
    expect(res.json()).toMatchObject({
      items: [
        { id: 8, returnId: 5, orderNumber: 'YEK-2026-AB12CD34' },
        { id: 7, returnId: null, createdAt: '2026-11-30T10:00:00.000Z' },
      ],
      hasMore: true,
      nextCursor: encodeCursor({ t: '2026-11-30T10:00:00.000Z', i: 7 }),
    });
    await get(
      `/v1/admin/inventory/movements?cursor=${res.json().nextCursor as string}`
    );
    expect(store.lastList.slice(13)).toEqual([
      new Date('2026-11-30T10:00:00Z'),
      new Date('2026-11-30T10:00:00Z'),
      new Date('2026-11-30T10:00:00Z'),
      7,
      51,
    ]);
    // The kind of movement is searched by the words the ledger shows (FC 105 F2 T1.1).
    await get('/v1/admin/inventory/movements?q=merma&lang=es-MX');
    expect(store.lastList).toContainEqual(['SHRINKAGE']);
  });

  it.each([
    ['summary?page=2', 'INVALID_QUERY_PARAMS'],
    ['summary?limit=101', 'INVALID_LIMIT'],
    ['summary?cursor=abc', 'INVALID_CURSOR'],
    ['movements?offset=2', 'INVALID_QUERY_PARAMS'],
    ['movements?limit=0', 'INVALID_LIMIT'],
    ['movements?cursor=abc', 'INVALID_CURSOR'],
  ])('refuses %s with 400', async (path, code) => {
    const res = await get(`/v1/admin/inventory/${path}`);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ detail: code });
  });
});
