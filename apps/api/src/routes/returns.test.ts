/**
 * FC 071 F1 evidence: the four routes of the returns behind the guard (401, 403
 * SECOND_FACTOR_REQUIRED, 403 PERMISSION_DENIED), the validation of what is sent, the refusals of
 * the services as problems, once per Idempotency-Key for the writes that take one, and four eyes at
 * the confirmation (T1.2, T2.1).
 *
 * The database is an in-memory table of handlers keyed by the start of each statement, so the real
 * guard, routes and services run unchanged.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { tokenHash } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';
import {
  PaymentProcessorError,
  type PaymentProcessorPort,
} from '../services/paymentPort';

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-11-23T18:00:00Z');
const NUMBER = 'YEK-2026-AB12CD34';

const OWNER = 'a0000000-0000-4000-8000-000000000001';
const NO_TOTP = 'a0000000-0000-4000-8000-000000000002';
const BUYER = 'a0000000-0000-4000-8000-000000000003';
const SELLER = 'a0000000-0000-4000-8000-000000000004';

/** Cookies: `w` owner, `n` admin without authenticator, `b` buyer, `s` seller (view and prepare). */
const TOKENS = new Map([
  [tokenHash('w'.repeat(43)), OWNER],
  [tokenHash('n'.repeat(43)), NO_TOTP],
  [tokenHash('b'.repeat(43)), BUYER],
  [tokenHash('s'.repeat(43)), SELLER],
]);
const session = (letter: string) =>
  `__Host-yekora_session=${letter.repeat(43)}`;

const ROLE_OF: Record<string, string> = {
  [OWNER]: 'owner',
  [NO_TOTP]: 'admin',
  [BUYER]: 'customer',
  [SELLER]: 'staff_orders',
};
const PERMISSIONS: Record<string, string[]> = {
  owner: [
    'account:self',
    'returns:view',
    'returns:prepare',
    'returns:confirm',
    'returns:override_cancelled_card',
    'orders:retention',
    'pos:sell',
  ],
  admin: ['account:self', 'returns:view', 'returns:prepare', 'returns:confirm'],
  staff_orders: ['account:self', 'returns:view', 'returns:prepare'],
  customer: ['account:self'],
};

const store = {
  delivered: true,
  finalSale: false,
  /** The store that keeps the request, the one that sold the order, and the active ones. */
  location: 4,
  origin: 4,
  active: [4],
  /** The lines of a request the buyer made that waits in another store (FC 131 P1). */
  waiting: [] as object[],
  status: 'REQUESTED',
  preparedBy: null as string | null,
  processor: 'STRIPE',
  /** `payment_methods.code` of the order (FC 126). */
  method: 'CARD',
  /** What the processor says is already refunded, or null when it fails to answer. */
  refunded: 0 as number | null,
  inserted: [] as unknown[][],
  audit: [] as unknown[][],
  /** The store a new request was given. */
  receiver: null as unknown,
  /** The parameters of the last read of the board. */
  board: [] as readonly unknown[],
  keys: new Map<string, Record<string, unknown>>(),
};

const VIEW = () => ({
  id: 5,
  order_number: NUMBER,
  status: store.status,
  reason: 'DEFECT',
  comment: null,
  refund_mxn_cents: store.status === 'REQUESTED' ? null : 45000,
  restock: store.status === 'REQUESTED' ? null : 1,
  created_at: NOW,
  prepared_at: store.status === 'REQUESTED' ? null : NOW,
  confirmed_at: null,
  method_code: store.method,
  processor_code: store.processor,
  total_mxn_cents: 45000,
});

type Handler = (params: readonly unknown[], text: string) => unknown;

/** The order the counter looks up or prints again (FC 145): whether it exists, is blocked, and how it was sold. */
const looked = {
  exists: true,
  blocked: false,
  channel: 'pos',
  reach: 4,
  /** Whether the person works in the only store. */
  member: 1,
};

/** A read of `orders` that hides a blocked order only when its text asks for it. */
const visible = (text: string) =>
  looked.exists &&
  (!looked.blocked || !text.includes('blocked_at IS NULL')) &&
  (looked.channel === 'pos' || !text.includes("channel = 'pos'"));

const HANDLERS: [string, Handler][] = [
  [
    'SELECT id, location_id, status_id, delivered_at, channel',
    (p, text) =>
      p[0] === NUMBER && visible(text)
        ? [
            {
              id: 7,
              location_id: store.origin,
              status_id: store.delivered ? 9 : 8,
              delivered_at: new Date('2026-11-10T12:00:00Z'),
              channel: looked.channel,
              method_code: store.method,
            },
          ]
        : [],
  ],
  [
    'SELECT i.sku, p.name_es, p.name_en, i.quantity, i.unit_price_mxn_cents, i.allows_return, COALESCE',
    () => [
      {
        sku: 'TENT',
        name_es: 'Casa de campaña',
        name_en: 'Tent',
        quantity: 3,
        unit_price_mxn_cents: '45000',
        allows_return: store.finalSale ? 0 : 1,
        returned: '3',
      },
    ],
  ],
  [
    'SELECT r.id, r.location_id, r.reason, i.sku, ri.quantity',
    () => [
      { id: 5, location_id: 7, reason: 'DEFECT', sku: 'TENT', quantity: 1 },
      { id: 5, location_id: 7, reason: 'DEFECT', sku: 'LAMP', quantity: 1 },
      {
        id: 6,
        location_id: 4,
        reason: 'CHANGED_MIND',
        sku: 'TENT',
        quantity: 2,
      },
    ],
  ],
  [
    'SELECT location_id FROM orders WHERE order_number',
    () => (looked.exists ? [{ location_id: looked.reach }] : []),
  ],
  [
    'SELECT id, paid_at',
    (_p, text) =>
      visible(text)
        ? [
            {
              id: 7,
              paid_at: NOW,
              items_base_mxn_cents: 100000,
              items_tax_mxn_cents: 16000,
              total_mxn_cents: 116000,
              pos_tendered_mxn_cents: 120000,
              pos_change_mxn_cents: 4000,
              pos_terminal_last_four: null,
            },
          ]
        : [],
  ],
  [
    'SELECT l.id, l.code',
    () => [{ id: 4, is_active: 1, member: looked.member }],
  ],
  [
    'SELECT location_id FROM order_returns',
    () => [{ location_id: store.location }],
  ],
  [
    'SELECT id FROM store_locations WHERE id IN',
    (p) =>
      store.active
        .filter((id) => (p[0] as number[]).includes(id))
        .map((id) => ({ id })),
  ],
  ['SELECT ri.return_id, i.sku, ri.quantity FROM orders', () => store.waiting],
  [
    'SELECT status, location_id FROM order_returns',
    () => [{ status: store.status, location_id: 7 }],
  ],
  [
    'SELECT r.location_id, o.location_id AS order_location_id',
    () => [
      {
        location_id: store.location,
        order_location_id: store.origin,
        prepared_by: store.preparedBy,
        method_code: store.method,
      },
    ],
  ],
  [
    'SELECT s.id, s.user_id',
    (p) => {
      const id = TOKENS.get(p[0] as string);
      return id
        ? [
            {
              id: p[0],
              user_id: id,
              email: `${id}@example.test`,
              full_name: 'X',
            },
          ]
        : [];
    },
  ],
  [
    'SELECT ur.role_id',
    (p) =>
      PERMISSIONS[ROLE_OF[p[0] as string]].map((permission) => ({
        role_id: ROLE_OF[p[0] as string],
        permission_id: permission,
      })),
  ],
  [
    'SELECT is_totp_enabled',
    (p) => [{ is_totp_enabled: p[0] === NO_TOTP ? 0 : 1 }],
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
  [
    'SELECT id, location_id, user_id, status_id, delivered_at, (SELECT m.code',
    (p) =>
      p[0] === NUMBER
        ? [
            {
              id: 7,
              location_id: store.origin,
              user_id: BUYER,
              status_id: store.delivered ? 9 : 8,
              delivered_at: store.delivered
                ? new Date('2026-11-10T12:00:00Z')
                : null,
            },
          ]
        : [],
  ],
  [
    'SELECT i.id, i.sku',
    () => [{ id: 11, sku: 'TENT', quantity: 2, allows_return: 1, returned: 0 }],
  ],
  [
    'INSERT INTO order_returns',
    (p) => {
      store.receiver = p[1];
      return { insertId: 5 };
    },
  ],
  [
    'INSERT INTO order_return_items',
    (p) => {
      store.inserted.push(p[0] as unknown[]);
      return { affectedRows: 1 };
    },
  ],
  [
    'SELECT EXISTS(SELECT 1 FROM order_return_items',
    () => [{ found: store.finalSale ? 1 : 0 }],
  ],
  ['SELECT ri.return_id', () => [{ return_id: 5, sku: 'TENT', quantity: 1 }]],
  [
    'SELECT r.id, o.order_number, r.status',
    (p) => {
      store.board = p;
      // The board's search marks what SQL found (FC 105 F2).
      return [{ ...VIEW(), sql_hit: 1 }];
    },
  ],
  ['SELECT COALESCE(SUM', () => [{ n: 0 }]],
  [
    'SELECT r.order_id, r.status',
    () => [{ order_id: 7, status: store.status, total_mxn_cents: 200000 }],
  ],
  [
    "UPDATE order_returns SET status = 'PREPARED'",
    () => {
      store.status = 'PREPARED';
      return { affectedRows: 1 };
    },
  ],
  [
    'SELECT r.order_id, r.location_id, o.order_number',
    () => [
      {
        order_id: 7,
        location_id: store.location,
        order_number: NUMBER,
        status: store.status,
        prepared_by: store.preparedBy,
        refund_mxn_cents: 45000,
        total_mxn_cents: store.processor === 'LOCAL' ? 45000 : 200000,
        payment_resource_id: 'cs_test_1',
        method_code: store.method,
        processor_code: store.processor,
      },
    ],
  ],
  [
    'SELECT p.code AS processor_code, o.payment_resource_id',
    () => [
      { processor_code: store.processor, payment_resource_id: 'cs_test_1' },
    ],
  ],
  [
    'SELECT status, restock FROM order_returns',
    () => [{ status: 'REFUNDING', restock: 1 }],
  ],
  [
    'SELECT status_id, total_mxn_cents FROM orders',
    () => [{ status_id: 9, total_mxn_cents: 200000 }],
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
    return (handler ? handler[1](params, text) : []) as Row[];
  },
  ping: async () => undefined,
  transaction(work) {
    return work(this);
  },
  close: async () => undefined,
};

/** Stripe as a double: what it says is refunded comes from the store, and it refunds anything. */
const stripe = {
  fetchRefundedTotal: async () => {
    if (store.refunded === null) {
      // A restricted key without the permission, as the adapter raises it (FC 109).
      throw new PaymentProcessorError('Stripe: HTTP 403', 403, {
        httpStatus: 403,
        type: 'invalid_request_error',
        code: null,
        param: null,
      });
    }
    return store.refunded;
  },
  createRefund: async () => ({ refundId: 're_route_1' }),
} as unknown as PaymentProcessorPort;

let app: FastifyInstance;

/** The API with cash for a cancelled card switched on or off (FC 126 T1.3). */
const build = (cancelledCardCash: 'true' | 'false') =>
  buildApp({
    config: loadConfig({
      TERMINAL_CANCELLED_CARD_CASH_ENABLED: cancelledCardCash,
      DB_HOST: '127.0.0.1',
      DB_USER: 'root',
      DB_NAME: 'yekora_dev',
      AUTH_SECRET: KEY.toString('base64'),
      TOTP_ENCRYPTION_KEY: KEY.toString('base64'),
    }),
    db,
    processors: { STRIPE: stripe },
    rate: async () => null,
    logger: false,
    now: () => NOW,
  });

beforeAll(async () => {
  app = await build('false');
  await app.ready();
}, 30_000);

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  store.delivered = true;
  store.finalSale = false;
  store.location = 4;
  store.origin = 4;
  store.active = [4];
  store.waiting = [];
  store.receiver = null;
  store.status = 'REQUESTED';
  store.preparedBy = null;
  store.processor = 'STRIPE';
  store.method = 'CARD';
  store.refunded = 0;
  store.inserted = [];
  store.audit = [];
  store.keys.clear();
});

interface Options {
  who?: string | null;
  key?: string | null;
  payload?: unknown;
}

const send = (
  method: 'GET' | 'POST',
  url: string,
  { who = 'w', key = null, payload }: Options = {}
) =>
  app.inject({
    method,
    url,
    headers: {
      ...(who === null ? {} : { cookie: session(who) }),
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
      ...(key === null ? {} : { 'idempotency-key': key }),
    },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });

const REQUEST = {
  items: [{ sku: 'TENT', quantity: 2 }],
  reason: 'DEFECT',
  comment: 'No cierra',
};
const ASK = `/v1/account/orders/${NUMBER}/returns`;

describe('POST /v1/account/orders/:order_number/returns', () => {
  it('creates the request of the buyer: 201, its lines and an audit entry', async () => {
    const answer = await send('POST', ASK, {
      who: 'b',
      key: 'k-1',
      payload: REQUEST,
    });
    expect(answer.statusCode).toBe(201);
    expect(answer.json()).toMatchObject({
      id: 5,
      orderNumber: NUMBER,
      status: 'REQUESTED',
      items: [{ sku: 'TENT', quantity: 1 }],
    });
    expect(store.inserted).toEqual([[[5, 11, 2]]]);
    expect(store.audit.flat()).toContain('RETURN_REQUESTED');
  });

  it('runs once per Idempotency-Key: the second answer is the first, nothing is inserted twice', async () => {
    await send('POST', ASK, { who: 'b', key: 'k-2', payload: REQUEST });
    const again = await send('POST', ASK, {
      who: 'b',
      key: 'k-2',
      payload: REQUEST,
    });
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotency-status']).toBe('IDEMP_REPLAY_SUCCESS');
    expect(store.inserted).toHaveLength(1);
  });

  it('is a 401 without a session', async () => {
    const answer = await send('POST', ASK, {
      who: null,
      key: 'k-3',
      payload: REQUEST,
    });
    expect(answer.statusCode).toBe(401);
  });

  it('is a 400 without an Idempotency-Key, with a malformed order number or with a payload that is not a request', async () => {
    expect(
      (await send('POST', ASK, { who: 'b', payload: REQUEST })).json().detail
    ).toBe('IDEMP_KEY_MISSING');
    const badNumber = await send('POST', '/v1/account/orders/nope/returns', {
      who: 'b',
      key: 'k-4',
      payload: REQUEST,
    });
    expect(badNumber.statusCode).toBe(400);
    expect(badNumber.json().detail).toBe('RETURN_PAYLOAD_INVALID');
    const badBody = await send('POST', ASK, {
      who: 'b',
      key: 'k-5',
      payload: { items: [], reason: 'DEFECT' },
    });
    expect(badBody.statusCode).toBe(400);
    expect(badBody.json().detail).toBe('RETURN_PAYLOAD_INVALID');
  });

  it('turns a refusal of T1.1 into its problem: an order not delivered is a 409, another buyer’s order a 403, an unknown one a 404', async () => {
    store.delivered = false;
    const early = await send('POST', ASK, {
      who: 'b',
      key: 'k-6',
      payload: REQUEST,
    });
    expect(early.statusCode).toBe(409);
    expect(early.json().detail).toBe('ORDER_NOT_DELIVERED_REJECT');
    store.delivered = true;
    store.finalSale = false;
    const foreign = await send('POST', ASK, {
      who: 'w',
      key: 'k-7',
      payload: REQUEST,
    });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json().detail).toBe('DATA_DOMAIN_FORBIDDEN');
    const unknown = await send(
      'POST',
      '/v1/account/orders/YEK-2026-ZZ99ZZ99/returns',
      { who: 'b', key: 'k-8', payload: REQUEST }
    );
    expect(unknown.statusCode).toBe(404);
    expect(store.inserted).toEqual([]);
  });
});

describe('GET /v1/account/returns (FC 134 T1.1)', () => {
  const MINE = '/v1/account/returns';

  it('gives the buyer nine fields of their own requests, asked for by their session and nothing else', async () => {
    const answer = await send('GET', `${MINE}?status=REQUESTED`, { who: 'b' });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toEqual({
      items: [
        {
          id: 5,
          orderNumber: NUMBER,
          status: 'REQUESTED',
          reason: 'DEFECT',
          comment: null,
          items: [{ sku: 'TENT', quantity: 1 }],
          refundMxnCents: null,
          createdAt: NOW.toISOString(),
          confirmedAt: null,
        },
      ],
      nextCursor: null,
      hasMore: false,
      limit: 20,
    });
    expect(store.board.slice(0, 3)).toEqual([BUYER, 'REQUESTED', 'REQUESTED']);
  });

  it('lists every stage without a filter and refuses what the list does not take', async () => {
    expect((await send('GET', MINE, { who: 'b' })).statusCode).toBe(200);
    expect(store.board.slice(0, 3)).toEqual([BUYER, null, null]);
    const refused = await Promise.all(
      [
        ['status=NOPE', 'INVALID_QUERY_PARAMS'],
        ['userId=owner-1', 'INVALID_QUERY_PARAMS'],
        ['includeBlocked=1', 'INVALID_QUERY_PARAMS'],
        ['limit=51', 'INVALID_LIMIT'],
        ['cursor=abc', 'INVALID_CURSOR'],
      ].map(async ([query, code]) => {
        const bad = await send('GET', `${MINE}?${query}`, { who: 'b' });
        return [bad.statusCode, bad.json().detail === code];
      })
    );
    expect(refused).toEqual(Array.from({ length: 5 }, () => [400, true]));
  });

  it('is a 401 without a session', async () => {
    expect((await send('GET', MINE, { who: null })).statusCode).toBe(401);
  });
});

describe('GET /v1/admin/returns', () => {
  it('lists the board for returns:view, filtered by stage', async () => {
    const answer = await send('GET', '/v1/admin/returns?status=REQUESTED', {
      who: 's',
    });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toMatchObject({
      items: [{ id: 5, orderNumber: NUMBER, status: 'REQUESTED' }],
      nextCursor: null,
      hasMore: false,
      limit: 50,
    });
  });

  it('searches the board with the words and their language, and refuses a search too long without echoing it (FC 105 F2)', async () => {
    const found = await send(
      'GET',
      '/v1/admin/returns?q=defectuoso&lang=es-MX',
      {
        who: 's',
      }
    );
    expect(found.json()).toMatchObject({
      items: [{ id: 5, orderNumber: NUMBER }],
      truncated: false,
    });
    expect(store.board.slice(0, 3)).toEqual(['%defectuoso%', [''], ['DEFECT']]);
    const long = await send('GET', `/v1/admin/returns?q=${'a'.repeat(201)}`, {
      who: 's',
    });
    expect(long.statusCode).toBe(400);
    expect(long.body).not.toContain('aaaa');
  });

  it('keeps the board to one channel and refuses a channel that does not exist (FC 105 F3b)', async () => {
    const counter = await send('GET', '/v1/admin/returns?channel=pos', {
      who: 's',
    });
    expect(counter.statusCode).toBe(200);
    expect(store.board.slice(4, 6)).toEqual(['pos', 'pos']);
    const bad = await send('GET', '/v1/admin/returns?channel=web', {
      who: 's',
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().detail).toBe('INVALID_QUERY_PARAMS');
  });

  it('lists every stage without a filter and refuses one that does not exist', async () => {
    expect((await send('GET', '/v1/admin/returns')).statusCode).toBe(200);
    for (const [query, code] of [
      ['status=NOPE', 'INVALID_QUERY_PARAMS'],
      ['page=1', 'INVALID_QUERY_PARAMS'],
      ['limit=0', 'INVALID_LIMIT'],
      ['limit=101', 'INVALID_LIMIT'],
      ['cursor=abc', 'INVALID_CURSOR'],
    ]) {
      const bad = await send('GET', `/v1/admin/returns?${query}`);
      expect(bad.statusCode).toBe(400);
      expect(bad.json().detail).toBe(code);
    }
  });

  it('keeps blocked orders out unless the owner asks with a legal reason, and traces it without the words (FC 096 T1.1, T2.2)', async () => {
    const reason = 'requerimiento SAT oficio 123';
    const base = '/v1/admin/returns?includeBlocked=1';
    const forbidden = await send('GET', base, { who: 's' });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().detail).toBe('BLOCKED_ACCESS_FORBIDDEN');
    const noReason = await send('GET', base, { who: 'w' });
    expect(noReason.statusCode).toBe(400);
    expect(noReason.json().detail).toBe('BLOCKED_ACCESS_REASON_REQUIRED');
    expect(store.audit.flat()).not.toContain('BLOCKED_ORDER_ACCESSED');
    const granted = await send(
      'GET',
      `${base}&accessReason=${encodeURIComponent(reason)}`,
      { who: 'w' }
    );
    expect(granted.statusCode).toBe(200);
    const trace = JSON.stringify(store.audit);
    expect(trace).toContain('BLOCKED_ORDER_ACCESSED');
    expect(trace).toContain('reasonSha256');
    expect(trace).not.toContain('SAT');
    store.audit = [];
    expect((await send('GET', '/v1/admin/returns')).statusCode).toBe(200);
    expect(store.audit.flat()).not.toContain('BLOCKED_ORDER_ACCESSED');
  });

  it('is closed to a buyer, a session without authenticator and no session', async () => {
    expect(
      (await send('GET', '/v1/admin/returns', { who: 'b' })).json().detail
    ).toBe('PERMISSION_DENIED');
    expect(
      (await send('GET', '/v1/admin/returns', { who: 'n' })).json().detail
    ).toBe('SECOND_FACTOR_REQUIRED');
    expect(
      (await send('GET', '/v1/admin/returns', { who: null })).statusCode
    ).toBe(401);
  });
});

describe('POST /v1/admin/returns/:id/prepare', () => {
  const PREPARE = { refundMxnCents: 45000, restock: true };

  it('prepares the refund as a seller with returns:prepare', async () => {
    const answer = await send('POST', '/v1/admin/returns/5/prepare', {
      who: 's',
      key: 'p-1',
      payload: PREPARE,
    });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toMatchObject({
      status: 'PREPARED',
      refundMxnCents: 45000,
      restock: true,
    });
    expect(store.audit.flat()).toContain('RETURN_PREPARED');
  });

  it('answers 409 when the stock of a final sale is asked back (FC 142 T1.2)', async () => {
    store.finalSale = true;
    const answer = await send('POST', '/v1/admin/returns/5/prepare', {
      who: 's',
      key: 'p-final',
      payload: PREPARE,
    });
    expect(answer.statusCode).toBe(409);
    expect(answer.json().detail).toBe('FINAL_SALE_RESTOCK_FORBIDDEN');
  });

  it('counts what Stripe already refunded: 409 when the amount would pass the total, 502 with what Stripe said when it refuses the key (T2.2, FC 109)', async () => {
    store.refunded = 180000;
    const over = await send('POST', '/v1/admin/returns/5/prepare', {
      who: 's',
      key: 'p-over',
      payload: PREPARE,
    });
    expect(over.statusCode).toBe(409);
    expect(over.json().detail).toBe('INVALID_REFUND_AMOUNT_REJECT');
    store.refunded = null;
    const down = await send('POST', '/v1/admin/returns/5/prepare', {
      who: 's',
      key: 'p-down',
      payload: PREPARE,
    });
    expect(down.statusCode).toBe(502);
    expect(down.headers['content-type']).toContain('application/problem+json');
    expect(down.json()).toMatchObject({
      detail: 'REFUND_PROCESSOR_PERMISSION_DENIED',
      processorError: {
        httpStatus: 403,
        type: 'invalid_request_error',
        code: null,
        param: null,
        step: 'fetch_refunded_total',
      },
    });
    expect(store.audit.flat()).toContain('RETURN_REFUND_FAILED');
  });

  it('refuses a request already prepared with 409 and a buyer with 403', async () => {
    store.status = 'PREPARED';
    const again = await send('POST', '/v1/admin/returns/5/prepare', {
      who: 's',
      key: 'p-2',
      payload: PREPARE,
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().detail).toBe('RETURN_STATUS_CONFLICT');
    const buyer = await send('POST', '/v1/admin/returns/5/prepare', {
      who: 'b',
      key: 'p-3',
      payload: PREPARE,
    });
    expect(buyer.statusCode).toBe(403);
  });

  it('is a 400 without a key, with a bad id or with a bad body', async () => {
    expect(
      (
        await send('POST', '/v1/admin/returns/5/prepare', {
          payload: PREPARE,
        })
      ).json().detail
    ).toBe('IDEMP_KEY_MISSING');
    expect(
      (
        await send('POST', '/v1/admin/returns/abc/prepare', {
          key: 'p-4',
          payload: PREPARE,
        })
      ).json().detail
    ).toBe('RETURN_PAYLOAD_INVALID');
    expect(
      (
        await send('POST', '/v1/admin/returns/5/prepare', {
          key: 'p-5',
          payload: { refundMxnCents: -1, restock: 'yes' },
        })
      ).statusCode
    ).toBe(400);
  });
});

describe('POST /v1/admin/returns/:id/confirm', () => {
  it('refuses the person who prepared the refund: four eyes by user id (T2.1)', async () => {
    store.status = 'PREPARED';
    store.preparedBy = OWNER;
    const answer = await send('POST', '/v1/admin/returns/5/confirm', {
      who: 'w',
    });
    expect(answer.statusCode).toBe(403);
    expect(answer.json().detail).toBe('DUAL_CONTROL_VIOLATION_REJECT');
  });

  it('is closed to a seller without returns:confirm, who never reaches the service', async () => {
    store.status = 'PREPARED';
    const answer = await send('POST', '/v1/admin/returns/5/confirm', {
      who: 's',
    });
    expect(answer.statusCode).toBe(403);
    expect(answer.json().detail).toBe('PERMISSION_DENIED');
  });

  it('executes the refund through Stripe: 200 and the request closed', async () => {
    store.status = 'PREPARED';
    store.preparedBy = SELLER;
    const answer = await send('POST', '/v1/admin/returns/5/confirm', {
      who: 'w',
    });
    expect(answer.statusCode).toBe(200);
    expect(store.audit.flat()).toContain('RETURN_REFUNDED');
  });

  it('refuses with 502 when Stripe cannot say how much is refunded, before any intent (T2.2, FC 109)', async () => {
    store.status = 'PREPARED';
    store.preparedBy = SELLER;
    store.refunded = null;
    const answer = await send('POST', '/v1/admin/returns/5/confirm', {
      who: 'w',
    });
    expect(answer.statusCode).toBe(502);
    expect(answer.json().detail).toBe('REFUND_PROCESSOR_PERMISSION_DENIED');
    expect(store.audit.flat()).not.toContain('RETURN_REFUND_INTENT');
    expect(store.audit.flat()).toContain('RETURN_REFUND_FAILED');
  });

  it('executes a refund made by hand at Mercado Pago when the reference comes with it: 200 and the request closed', async () => {
    store.status = 'PREPARED';
    store.preparedBy = SELLER;
    store.processor = 'MERCADO_PAGO';
    const answer = await send('POST', '/v1/admin/returns/5/confirm', {
      who: 'w',
      payload: { manualReference: 'SPEI-778' },
    });
    expect(answer.statusCode).toBe(200);
    expect(store.audit.flat()).toContain('RETURN_REFUNDED');
  });

  it('asks for that reference first: 400 MANUAL_REFERENCE_REQUIRED', async () => {
    store.status = 'PREPARED';
    store.preparedBy = SELLER;
    store.processor = 'MERCADO_PAGO';
    const answer = await send('POST', '/v1/admin/returns/5/confirm', {
      who: 'w',
    });
    expect(answer.statusCode).toBe(400);
    expect(answer.json().detail).toBe('MANUAL_REFERENCE_REQUIRED');
  });

  it('is a 400 for a bad id or a reference that is not text', async () => {
    expect(
      (await send('POST', '/v1/admin/returns/0/confirm')).json().detail
    ).toBe('RETURN_PAYLOAD_INVALID');
    expect(
      (
        await send('POST', '/v1/admin/returns/5/confirm', {
          payload: { manualReference: 7 },
        })
      ).statusCode
    ).toBe(400);
  });
});

describe('the store of a return (FC 127 T1.3, P1)', () => {
  it('keeps the staff to the requests of its stores: board, preparation and confirmation', async () => {
    await send('GET', '/v1/admin/returns');
    expect(store.board[0]).toEqual([4]);
    const other = await send('GET', '/v1/admin/returns?locationId=7');
    expect(other.statusCode).toBe(404);
    expect(other.json().detail).toBe('LOCATION_NOT_FOUND');
    store.location = 7;
    for (const [step, payload] of [
      ['prepare', { refundMxnCents: 45000, restock: true }],
      ['confirm', undefined],
    ] as const) {
      const answer = await send('POST', `/v1/admin/returns/5/${step}`, {
        key: `away-${step}`,
        payload,
      });
      expect(answer.statusCode).toBe(404);
      expect(answer.json().detail).toBe('LOCATION_NOT_FOUND');
    }
    expect(store.status).toBe('REQUESTED');
  });

  it('receives here an order of any store, unless this one is off (FC 131)', async () => {
    const ask = (key: string, locationId?: number) =>
      send('POST', '/v1/admin/returns/pos', {
        key,
        payload: {
          orderNumber: NUMBER,
          items: [{ sku: 'TENT', quantity: 1 }],
          reason: 'DEFECT',
          locationId,
        },
      });
    const unknown = await ask('away-1', 9);
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().detail).toBe('LOCATION_NOT_FOUND');
    store.origin = 7;
    store.active = [];
    const off = await ask('away-2');
    expect(off.statusCode).toBe(404);
    expect(off.json().detail).toBe('LOCATION_NOT_FOUND');
    expect(store.inserted).toEqual([]);
    store.active = [4];
    expect((await ask('away-3')).statusCode).toBe(201);
    expect(store.receiver).toBe(4);
  });

  it('moves here the request the buyer had made for another store: 200, and no second one (FC 131 P1)', async () => {
    store.waiting = [{ return_id: 5, sku: 'TENT', quantity: 1 }];
    const answer = await send('POST', '/v1/admin/returns/pos', {
      key: 'moved-1',
      payload: {
        orderNumber: NUMBER,
        items: [{ sku: 'TENT', quantity: 1 }],
        reason: 'DEFECT',
      },
    });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toMatchObject({ id: 5 });
    expect(store.inserted).toEqual([]);
    expect(store.audit.flat()).toContain('RETURN_REASSIGNED_LOCATION');
  });
});

describe('POST /v1/admin/returns/pos (FC 076 F3)', () => {
  const ask = (body: object, key: string | null = 'pos-key-1') =>
    app.inject({
      method: 'POST',
      url: '/v1/admin/returns/pos',
      payload: body,
      headers: {
        cookie: session('w'),
        ...(key === null ? {} : { 'idempotency-key': key }),
      },
    });
  const body = {
    orderNumber: NUMBER,
    items: [{ sku: 'TENT', quantity: 1 }],
    reason: 'DEFECT',
  };

  it('asks for a key, a reason and a well-formed order number', async () => {
    expect((await ask(body, null)).json()).toMatchObject({
      detail: 'IDEMP_KEY_MISSING',
    });
    const withoutReason: Partial<typeof body> = { ...body };
    delete withoutReason.reason;
    expect((await ask(withoutReason, 'pos-key-2')).json()).toMatchObject({
      detail: 'RETURN_PAYLOAD_INVALID',
    });
    expect(
      (await ask({ ...body, orderNumber: 'X' }, 'pos-key-3')).statusCode
    ).toBe(400);
  });

  it('creates the request for the staff', async () => {
    const answer = await ask(body, 'pos-key-5');
    expect(answer.statusCode).toBe(201);
    expect(answer.json()).toMatchObject({ id: 5 });
  });

  it('answers 404 for an order that does not exist', async () => {
    const answer = await ask(
      { ...body, orderNumber: 'YEK-2026-ZZ99ZZ99' },
      'pos-key-4'
    );
    expect(answer.statusCode).toBe(404);
    expect(answer.json()).toMatchObject({ detail: 'ORDER_NOT_FOUND' });
  });
});

describe('a sale charged on the terminal (FC 126 T1.1, T1.3)', () => {
  const EXCEPTION = {
    refundMethod: 'CASH',
    cancelledCardException: true,
    terminalRejectionRef: 'RECHAZO-51',
    exceptionReason: 'La clienta canceló su tarjeta',
    signedReceiptFolio: `EXCEP-${NUMBER}-5`,
  };
  const confirm = (target: FastifyInstance, payload: object) =>
    target.inject({
      method: 'POST',
      url: '/v1/admin/returns/5/confirm',
      headers: { cookie: session('w') },
      payload,
    });
  const board = async (target: FastifyInstance) =>
    (
      await target.inject({
        method: 'GET',
        url: '/v1/admin/returns',
        headers: { cookie: session('w') },
      })
    ).json().items[0];

  beforeEach(() => {
    store.processor = 'LOCAL';
    store.method = 'POS_CARD_MANUAL';
    store.status = 'PREPARED';
    store.preparedBy = SELLER;
  });

  it('refuses cash with 409, and the exception with 403 while it is switched off', async () => {
    const cash = await confirm(app, { refundMethod: 'CASH' });
    expect(cash.statusCode).toBe(409);
    expect(cash.json()).toMatchObject({ detail: 'REFUND_METHOD_MISMATCH' });
    const off = await confirm(app, EXCEPTION);
    expect(off.statusCode).toBe(403);
    expect(off.json()).toMatchObject({ detail: 'TERMINAL_EXCEPTION_DISABLED' });
    expect(await board(app)).toMatchObject({
      expectedRefundMethod: 'TERMINAL',
      fullOrderOnly: true,
      orderTotalMxnCents: 45000,
      cancelledCardExceptionAllowed: false,
    });
  });

  it('once switched on, offers it only on that sale and asks for its proof', async () => {
    const open = await build('true');
    try {
      expect(await board(open)).toMatchObject({
        cancelledCardExceptionAllowed: true,
      });
      const bare = await confirm(open, {
        refundMethod: 'CASH',
        cancelledCardException: true,
      });
      expect(bare.statusCode).toBe(400);
      expect(bare.json()).toMatchObject({ detail: 'EXCEPTION_PROOF_REQUIRED' });
      // The proof is complete, so the refusal left is the drawer's: no shift is open here.
      expect((await confirm(open, EXCEPTION)).json()).toMatchObject({
        detail: 'POS_SHIFT_CLOSED_REJECT',
      });
      store.method = 'POS_CASH';
      expect(await board(open)).toMatchObject({
        cancelledCardExceptionAllowed: false,
      });
    } finally {
      await open.close();
    }
  });
});

/** The rows of a table of four inputs, ⊥ first, as the contract lists them. */
const ROWS_OF_FOUR = Array.from({ length: 16 }, (_, row) =>
  [8, 4, 2, 1].map((bit) => (row & bit) !== 0)
);

describe('GET /v1/admin/returns/pos/orders/:order_number (FC 145)', () => {
  const PATH = '/v1/admin/returns/pos/orders';
  const look = (who = 's', number = NUMBER) =>
    app.inject({ url: `${PATH}/${number}`, headers: { cookie: session(who) } });

  beforeEach(() => {
    Object.assign(looked, {
      exists: true,
      blocked: false,
      channel: 'pos',
      reach: 4,
    });
    Object.assign(store, { method: 'POS_CASH', origin: 7, finalSale: false });
  });

  it.each(ROWS_OF_FOUR)(
    'T1.1 · A %s, F %s, E %s, B %s',
    async (allowed, formed, exists, blocked) => {
      Object.assign(looked, { exists, blocked });
      const answer = await look(
        allowed ? 's' : 'b',
        formed ? NUMBER : 'YEK-2026-ab12'
      );
      expect(answer.statusCode === 200).toBe(
        allowed && formed && exists && !blocked
      );
      if (!allowed) expect(answer.statusCode).toBe(403);
      else if (!formed) {
        expect(answer.json().detail).toBe('RETURN_PAYLOAD_INVALID');
      } else if (!exists || blocked) {
        // One answer for both, so a number tells nothing.
        expect(answer.statusCode).toBe(404);
        expect(answer.json().detail).toBe('ORDER_NOT_FOUND');
      }
    }
  );

  it('T1.1 A · says no to whoever works in no store', async () => {
    looked.member = 0;
    const answer = await look();
    looked.member = 1;
    expect(answer.statusCode).toBe(403);
    expect(answer.json().detail).toBe('LOCATION_ACCESS_FORBIDDEN');
  });

  it('reads an order of another store without `orders:read`, with what is left and nothing of the buyer', async () => {
    const answer = await look();
    expect(answer.json()).toEqual({
      orderNumber: NUMBER,
      channel: 'pos',
      delivered: true,
      deliveredAt: '2026-11-10T12:00:00.000Z',
      withinWindow: true,
      withinRevocation: false,
      fullOrderOnly: false,
      expectedRefundMethod: 'CASH',
      orderLocationId: 7,
      lines: [
        {
          sku: 'TENT',
          nameEs: 'Casa de campaña',
          nameEn: 'Tent',
          quantity: 3,
          returnedQuantity: 3,
          remainingQuantity: 0,
          allowsReturn: true,
          unitPriceMxnCents: 45000,
        },
      ],
      openRequests: [
        {
          id: 5,
          locationId: 7,
          reason: 'DEFECT',
          items: [
            { sku: 'TENT', quantity: 1 },
            { sku: 'LAMP', quantity: 1 },
          ],
        },
        {
          id: 6,
          locationId: 4,
          reason: 'CHANGED_MIND',
          items: [{ sku: 'TENT', quantity: 2 }],
        },
      ],
    });
  });

  it('says a delivery by the status of the order, not by its date, and a terminal sale as whole', async () => {
    Object.assign(store, {
      delivered: false,
      method: 'POS_CARD_MANUAL',
      finalSale: true,
      origin: null,
    });
    expect((await look()).json()).toMatchObject({
      delivered: false,
      withinWindow: true,
      fullOrderOnly: true,
      expectedRefundMethod: 'TERMINAL',
      orderLocationId: null,
      lines: [{ allowsReturn: false }],
    });
    Object.assign(store, { delivered: true, origin: 4 });
  });

  it('answers 30 times a minute and then asks to wait', async () => {
    const limited = await build('false');
    const ask = () =>
      limited.inject({
        url: `${PATH}/${NUMBER}`,
        headers: { cookie: session('s') },
      });
    const answers = await Promise.all(Array.from({ length: 31 }, ask));
    const codes = answers.map((answer) => answer.statusCode);
    expect(codes.filter((code) => code === 200)).toHaveLength(30);
    expect(codes.filter((code) => code === 429)).toHaveLength(1);
    await limited.close();
  });

  it.each(ROWS_OF_FOUR)(
    'T1.3 · the receipt again: P %s, S %s, C %s, B %s',
    async (sells, reaches, counterSale, blocked) => {
      Object.assign(looked, {
        blocked,
        channel: counterSale ? 'pos' : 'online',
        reach: reaches ? 4 : 9,
      });
      // The store of the owner's role is any; the one that sells and reaches one store is the seller.
      const permissions = PERMISSIONS.staff_orders;
      PERMISSIONS.staff_orders = sells
        ? [...permissions, 'pos:sell']
        : permissions;
      const answer = await app.inject({
        url: `/v1/admin/pos/orders/${NUMBER}/receipt?reprint=1`,
        headers: { cookie: session('s') },
      });
      PERMISSIONS.staff_orders = permissions;
      const allowed = sells && reaches && counterSale && !blocked;
      expect(answer.statusCode === 200).toBe(allowed);
      if (allowed) {
        expect(answer.json().lines.join('\n')).toContain('REIMPRESION');
      }
    }
  );
});
