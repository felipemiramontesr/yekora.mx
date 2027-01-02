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

/** The web warehouse and another store. */
const WEB = 4;
const NORTH = 7;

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
  locations: [WEB],
  product: { stock: 10, reserved_stock: 4 },
  movements: [] as unknown[][],
  audit: [] as unknown[][],
  keys: new Map<string, Record<string, unknown>>(),
  stockRows: [] as Record<string, unknown>[],
  ledgerRows: [] as Record<string, unknown>[],
  /** What tells a variant apart, and the totals of its family (FC 148). */
  variantRows: [] as Record<string, unknown>[],
  familyRows: [] as Record<string, unknown>[],
  /** The products of a batch that exist, with what the store has of each. */
  batch: new Map<number, { stock: number; reserved_stock: number }>(),
  lastList: [] as readonly unknown[],
  /** Times the back-in-stock alerts were looked at. */
  alertsRead: 0,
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
        role_id: p[0] === OWNER ? 'owner' : 'staff_catalog',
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
    'SELECT l.id, l.code',
    (p) =>
      store.locations.map((id) => ({
        id,
        is_active: 1,
        is_web_fulfillment: id === WEB ? 1 : 0,
        member: p[0] === OWNER || id === WEB ? 1 : 0,
      })),
  ],
  ['SELECT id FROM store_locations', () => [{ id: WEB }]],
  [
    'SELECT id FROM products WHERE id IN',
    (p) =>
      (p[0] as number[])
        .filter((id) => store.batch.has(id))
        .map((id) => ({ id })),
  ],
  ['SELECT id FROM products', (p) => (p[0] === 1 ? [{ id: 1 }] : [])],
  [
    'SELECT product_id, stock, reserved_stock',
    (p) =>
      (p[1] as number[]).map((id) => ({
        product_id: id,
        ...store.batch.get(id),
      })),
  ],
  [
    'INSERT INTO location_stock (location_id, product_id, stock) VALUES ?',
    (p) => {
      for (const [, id, stock] of p[0] as number[][]) {
        store.batch.set(id, { stock, reserved_stock: 0 });
      }
      return [];
    },
  ],
  ['SELECT p.id AS product_id', () => store.variantRows],
  ['SELECT p.family_id, COUNT', () => store.familyRows],
  [
    'SELECT stock, reserved_stock FROM location_stock',
    () => [{ ...store.product }],
  ],
  [
    'SELECT a.user_id',
    () => {
      store.alertsRead += 1;
      return [];
    },
  ],
  [
    'UPDATE location_stock SET stock = ?',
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
  store.locations = [WEB];
  store.alertsRead = 0;
  store.product = { stock: 10, reserved_stock: 4 };
  store.movements = [];
  store.audit = [];
  store.keys.clear();
  store.stockRows = [];
  store.variantRows = [];
  store.familyRows = [];
  store.batch = new Map([
    [1, { stock: 2, reserved_stock: 2 }],
    [3, { stock: 10, reserved_stock: 0 }],
  ]);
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
      '/v1/admin/inventory/transfers',
    ]) {
      expect((await get(url)).statusCode).toBe(200);
      expect((await get(url, 'b')).statusCode).toBe(403);
    }
    expect((await record({}, { who: 'r' })).statusCode).toBe(403);
    for (const step of ['', '/6/dispatch', '/6/receive', '/6/cancel']) {
      const refused = await app.inject({
        method: 'POST',
        url: `/v1/admin/inventory/transfers${step}`,
        headers: { cookie: session('r') },
      });
      expect(refused.json()).toMatchObject({ detail: 'PERMISSION_DENIED' });
    }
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
      [WEB, 1, 'STOCK_IN', 5, 10, 15, body.reason, OWNER],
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

describe('T1.5 the merchandise of a whole grid (FC 148 T2.6)', () => {
  const ROW = (productId: number, quantityDelta = 5) => ({
    productId,
    quantityDelta,
  });
  const receive = (
    patch: Record<string, unknown> = {},
    options: { who?: string; key?: string } = {}
  ) =>
    app.inject({
      method: 'POST',
      url: '/v1/admin/inventory/adjustments/batch',
      headers: {
        cookie: session(options.who ?? 'w'),
        'idempotency-key': options.key ?? nextKey(),
      },
      payload: {
        items: [ROW(3), ROW(1, 4)],
        reason: ' Factura F-104 ',
        ...patch,
      },
    });
  const batchesAudited = () =>
    store.audit.filter((row) => row[1] === 'INVENTORY_BATCH_RECEIVE');

  it('enters every row with its movement, one audit entry and the alerts of what was sold out', async () => {
    const res = await receive();
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      items: [
        { productId: 3, quantityDelta: 5, stockBefore: 10, stockAfter: 15 },
        { productId: 1, quantityDelta: 4, stockBefore: 2, stockAfter: 6 },
      ],
    });
    expect(store.movements).toEqual([
      [
        [
          [WEB, 3, 'STOCK_IN', 5, 10, 15, 'Factura F-104', OWNER, NOW],
          [WEB, 1, 'STOCK_IN', 4, 2, 6, 'Factura F-104', OWNER, NOW],
        ],
      ],
    ]);
    expect(batchesAudited()).toHaveLength(1);
    // Only product 1 had nothing available: its two units were held by orders.
    expect(store.alertsRead).toBe(1);
  });

  it('answers the same key with the same batch, without receiving it twice', async () => {
    const key = nextKey();
    const first = await receive({}, { key });
    const again = await receive({}, { key });
    expect(again.json()).toEqual(first.json());
    expect(store.movements).toHaveLength(1);
  });

  it('announces nothing when another store receives it', async () => {
    store.locations = [WEB, NORTH];
    const res = await receive({ locationId: NORTH });
    expect(res.statusCode).toBe(201);
    expect(store.alertsRead).toBe(0);
  });

  it.each([
    ['N: no rows', { items: [] }, 400, 'INV_VALIDATION_ERROR'],
    [
      'N: more rows than a family has variants',
      { items: Array.from({ length: 101 }, (_, n) => ROW(n + 1)) },
      400,
      'INV_VALIDATION_ERROR',
    ],
    [
      'N: a product twice',
      { items: [ROW(1), ROW(1)] },
      400,
      'INV_VALIDATION_ERROR',
    ],
    [
      'N: units that do not add',
      { items: [ROW(1, 0)] },
      400,
      'INV_VALIDATION_ERROR',
    ],
    ['N: no reason', { reason: 'ok' }, 400, 'INV_REASON_INVALID'],
    [
      'E: a product that does not exist',
      { items: [ROW(1), ROW(8)] },
      404,
      'INV_PRODUCT_NOT_FOUND',
    ],
    [
      'C: one row over the maximum',
      { items: [ROW(1), ROW(3, 999_991)] },
      400,
      'INV_STOCK_CAP_EXCEEDED',
    ],
    [
      'S: a store that does not exist',
      { locationId: 99 },
      404,
      'LOCATION_NOT_FOUND',
    ],
  ])('refuses the whole of it · %s', async (_case, patch, status, code) => {
    const res = await receive(patch);
    expect(res.statusCode).toBe(status);
    expect(res.json()).toMatchObject({ detail: code });
    expect(store.movements).toEqual([]);
    expect(batchesAudited()).toEqual([]);
    expect(store.batch.get(1)).toEqual({ stock: 2, reserved_stock: 2 });
  });

  it('is only for who may record a movement', async () => {
    expect((await receive({}, { who: 'r' })).statusCode).toBe(403);
    expect(store.movements).toEqual([]);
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

describe('the stores (FC 127 T1.3, T1.4)', () => {
  it('records in the store named, and only the web warehouse answers the alerts', async () => {
    store.locations = [WEB, NORTH];
    store.product = { stock: 0, reserved_stock: 0 };
    expect((await record({ locationId: NORTH })).statusCode).toBe(201);
    expect(store.movements[0][0]).toBe(NORTH);
    expect(store.alertsRead).toBe(0);
    store.product = { stock: 0, reserved_stock: 0 };
    expect((await record({ locationId: WEB })).statusCode).toBe(201);
    expect(store.alertsRead).toBe(1);
  });

  it('asks which store when there are several, and never replaces a wrong one', async () => {
    store.locations = [WEB, NORTH];
    const unsaid = await record();
    expect(unsaid.statusCode).toBe(400);
    expect(unsaid.json()).toMatchObject({ detail: 'LOCATION_REQUIRED' });
    store.locations = [WEB];
    const wrong = await record({ locationId: 99 });
    expect(wrong.statusCode).toBe(404);
    expect(wrong.json()).toMatchObject({ detail: 'LOCATION_NOT_FOUND' });
    expect(store.movements).toEqual([]);
  });

  it.each(['summary', 'movements'])(
    'lists in %s the stores of the person, and refuses another',
    async (list) => {
      store.locations = [WEB, NORTH];
      await get(`/v1/admin/inventory/${list}`, 'w');
      expect(store.lastList[0]).toEqual([WEB, NORTH]);
      await get(`/v1/admin/inventory/${list}`);
      expect(store.lastList[0]).toEqual([WEB]);
      const other = await get(
        `/v1/admin/inventory/${list}?locationId=${NORTH}`
      );
      expect(other.statusCode).toBe(403);
      expect(other.json()).toMatchObject({
        detail: 'LOCATION_ACCESS_FORBIDDEN',
      });
    }
  );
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
    location_id: WEB,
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
          locationId: WEB,
        },
      ],
      nextCursor: encodeCursor({ k: 'Mochila 1', i: 1, l: WEB }),
      hasMore: true,
      limit: 1,
    });
    // The wildcards and the backslash the person typed are searched as text.
    expect(store.lastList[0]).toEqual([WEB]);
    expect(store.lastList[1]).toBe('%100\\%\\_\\\\%');
    // The SKU, both names, the bar code and both names of the family (FC 148).
    expect(new Set(store.lastList.slice(1, 8))).toEqual(
      new Set(['%100\\%\\_\\\\%'])
    );
    expect(store.lastList[10]).toBe(1);
    await get(
      `/v1/admin/inventory/summary?cursor=${res.json().nextCursor as string}`
    );
    expect(store.lastList.slice(12)).toEqual([
      'Mochila 1',
      'Mochila 1',
      'Mochila 1',
      1,
      1,
      WEB,
      51,
    ]);
  });

  it('says the family, the values and the bar code of a variant, and the whole of its family (FC 148 F4)', async () => {
    const value = (
      product_id: number,
      axis: string,
      axis_id: number,
      value: string,
      value_id: number
    ) => ({
      product_id,
      family_id: '9',
      family_es: 'Bota',
      family_en: 'Boot',
      axis_id,
      axis_es: axis,
      axis_en: `${axis} en`,
      value_id,
      value_es: value,
      value_en: `${value} en`,
      position: '4',
    });
    store.stockRows = [{ ...product(1), barcode: '750' }, product(2)];
    store.variantRows = [
      value(1, 'Color', 3, 'Negro', 40),
      value(1, 'Talla', 12, '26', 7),
    ];
    store.familyRows = [
      {
        family_id: '9',
        variants: '6',
        stock: '20',
        reserved_stock: '1',
        low: '2',
      },
    ];
    const res = await get('/v1/admin/inventory/summary');
    const [boot, loose] = (res.json() as { items: object[] }).items;
    expect(boot).toMatchObject({
      barcode: '750',
      family: { id: 9, nameEs: 'Bota', nameEn: 'Boot' },
      values: [
        {
          axisId: 3,
          axisEs: 'Color',
          axisEn: 'Color en',
          valueId: 40,
          valueEs: 'Negro',
          valueEn: 'Negro en',
          position: 4,
        },
        { axisId: 12, valueId: 7 },
      ],
      familyStock: { variants: 6, stock: 20, reservedStock: 1, low: 2 },
    });
    expect(loose).not.toHaveProperty('family');
    expect(loose).not.toHaveProperty('familyStock');
  });

  it('answers an empty page when nothing matches', async () => {
    const res = await get('/v1/admin/inventory/summary?q=nada');
    expect(res.json()).toMatchObject({ items: [], hasMore: false });
  });

  it('pages the ledger newest first, with the order and the return it came from', async () => {
    const row = (
      id: number,
      returned: number | null,
      transferred: number | null = null
    ) => ({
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
      reference_transfer_id: transferred,
      location_id: WEB,
    });
    store.ledgerRows = [row(8, 5), row(7, null, 12), row(6, null)];
    const res = await get(
      '/v1/admin/inventory/movements?limit=2&productId=1&sku=SKU-1&movementType=RETURN_RESTOCK'
    );
    expect(res.json()).toMatchObject({
      items: [
        {
          id: 8,
          returnId: 5,
          transferId: null,
          orderNumber: 'YEK-2026-AB12CD34',
          locationId: WEB,
        },
        {
          id: 7,
          returnId: null,
          transferId: 12,
          createdAt: '2026-11-30T10:00:00.000Z',
        },
      ],
      hasMore: true,
      nextCursor: encodeCursor({ t: '2026-11-30T10:00:00.000Z', i: 7 }),
    });
    await get(
      `/v1/admin/inventory/movements?cursor=${res.json().nextCursor as string}`
    );
    expect(store.lastList.slice(15)).toEqual([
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
