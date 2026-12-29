/**
 * FC 028 F1 evidence: orders are read-only (T2.6a), a buyer reads only their own (T2.6b, T1.2 D),
 * the panel needs `orders:read` and staff's authenticator (T1.2 P, T2.1a), and every answered
 * panel request lands in the audit trail without personal data (T2.5a, T2.5b).
 *
 * The database is an in-memory table of handlers keyed by the start of each statement, so the
 * real guard, routes and repository run unchanged.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { tokenHash } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';
import { ORDER_PATHS, WRITE_METHODS } from './orders';

const KEY = Buffer.alloc(32, 7).toString('base64');
const NOW = new Date('2026-11-03T18:00:00Z');

/** A signed-in user of the fake database. */
interface FakeUser {
  id: string;
  roles: { role: string; permission: string }[];
  totp: number;
}

const BUYER: FakeUser = {
  id: 'b0000000-0000-4000-8000-000000000001',
  roles: [{ role: 'customer', permission: 'account:self' }],
  totp: 0,
};
const STAFF: FakeUser = {
  id: 'c0000000-0000-4000-8000-000000000002',
  roles: [{ role: 'staff_orders', permission: 'orders:read' }],
  totp: 1,
};
const STAFF_WITHOUT_TOTP: FakeUser = {
  ...STAFF,
  id: STAFF.id.replace('c', 'd'),
  totp: 0,
};

/** The owner: the one who holds orders:retention (FC 095). */
const OWNER: FakeUser = {
  id: 'c0000000-0000-4000-8000-0000000000a1',
  roles: [
    { role: 'owner', permission: 'orders:read' },
    { role: 'owner', permission: 'orders:retention' },
  ],
  totp: 1,
};

const TOKENS = new Map<string, FakeUser>([
  [tokenHash('o'.repeat(43)), OWNER],
  [tokenHash('b'.repeat(43)), BUYER],
  [tokenHash('s'.repeat(43)), STAFF],
  [tokenHash('n'.repeat(43)), STAFF_WITHOUT_TOTP],
]);
const cookie = (letter: string) => ({
  cookie: `__Host-yekora_session=${letter.repeat(43)}`,
});

const OWN = 'YEK-2026-OWN00001';
const OTHER = 'YEK-2026-OTHER001';
const GUEST = 'YEK-2026-GUEST001';

const order = (
  id: number,
  orderNumber: string,
  owner: string | null,
  status: string,
  paidAt: Date | null
) => ({
  id,
  user_id: owner,
  order_number: orderNumber,
  status,
  method: 'CARD',
  items_total_mxn_cents: '185000',
  // FC 141: the first order used a coupon, the rest did not.
  discount_mxn_cents: id === 1 ? '100' : '0',
  coupon_code: id === 1 ? 'PRUE10' : null,
  shipping_total_mxn_cents: '15000',
  total_mxn_cents: '200000',
  created_at: new Date('2026-11-01T10:00:00Z'),
  expires_at: new Date('2026-11-01T11:00:00Z'),
  paid_at: paidAt,
  is_test: id === 1 ? 1 : 0,
  // FC 068: the parcel of an order that has not shipped.
  carrier: null,
  tracking_number: null,
  tracking_url: null,
  shipped_at: null,
  delivered_at: null,
  // FC 095: a blocked order belongs to a deleted account.
  blocked_at: null,
});

const ORDERS = [
  order(1, OWN, BUYER.id, 'PAID', new Date('2026-11-01T10:20:00Z')),
  order(
    2,
    OTHER,
    'e0000000-0000-4000-8000-000000000005',
    'PENDING_PAYMENT',
    null
  ),
  order(3, GUEST, null, 'EXPIRED', null),
];

/** An order of a deleted account: blocked, with no owner left (FC 095). */
const BLOCKED = 'YEK-2026-BLOCK001';
const BLOCKED_ORDER = {
  ...order(4, BLOCKED, null, 'DELIVERED', new Date('2026-11-01T10:20:00Z')),
  blocked_at: new Date('2026-11-02T09:00:00Z'),
};

const EVENTS = [
  {
    order_id: 1,
    processor: 'STRIPE',
    event_type: 'checkout.session.completed',
    processor_status: 'paid',
    amount_mxn_cents: '200000',
    resulting_status: 'PAID',
    is_alert: 0,
    received_at: new Date('2026-11-01T10:20:00Z'),
  },
  {
    order_id: 3,
    processor: 'MERCADO_PAGO',
    event_type: 'payment',
    processor_status: null,
    amount_mxn_cents: null,
    resulting_status: null,
    is_alert: 1,
    received_at: new Date('2026-11-01T12:00:00Z'),
  },
];

/** What the fake database saw. */
const seen = {
  sql: [] as { text: string; params: readonly unknown[] }[],
  /** Whether the order belongs to a store that is not open to anyone here. */
  away: false,
  audit: [] as unknown[][],
  failAudit: false,
};

type Handler = (params: readonly unknown[]) => unknown[];

/** The orders a list statement selects: a buyer's, or the panel's by status. */
const listed = (text: string, params: readonly unknown[]) =>
  text.includes('(? IS NULL OR s.code')
    ? ORDERS.filter((row) => params[1] === null || row.status === params[1])
    : ORDERS.filter((row) => row.user_id === params[0]);

/**
 * One page of a list statement, newest first: its last parameters are the cursor (an instant,
 * twice more, and an id) and the LIMIT.
 */
const paged = (text: string, params: readonly unknown[]) => {
  const [at, , , id, limit] = params.slice(-5) as [
    Date | null,
    unknown,
    unknown,
    number | null,
    number,
  ];
  return listed(text, params)
    .toSorted((a, b) => b.id - a.id)
    .filter((row) => at === null || row.id < (id as number))
    .slice(0, limit);
};

const HANDLERS: [string, Handler][] = [
  [
    'SELECT l.id, l.code',
    () => [{ id: 4, is_active: 1, is_web_fulfillment: 1, member: 1 }],
  ],
  [
    'SELECT s.id, s.user_id',
    (p) => {
      const user = TOKENS.get(p[0] as string);
      return user
        ? [
            {
              id: p[0],
              user_id: user.id,
              email: 'x@example.test',
              full_name: 'X',
            },
          ]
        : [];
    },
  ],
  [
    'SELECT ur.role_id',
    (p) =>
      [BUYER, STAFF, STAFF_WITHOUT_TOTP, OWNER]
        .find((user) => user.id === p[0])
        ?.roles.map((r) => ({
          role_id: r.role,
          permission_id: r.permission,
        })) ?? [],
  ],
  [
    'SELECT is_totp_enabled',
    (p) => [
      {
        is_totp_enabled: [STAFF, STAFF_WITHOUT_TOTP, OWNER].find(
          (u) => u.id === p[0]
        )?.totp,
      },
    ],
  ],
  ['SELECT id FROM orders WHERE status_id = 1', () => []],
  [
    'SELECT location_id FROM orders',
    () => [{ location_id: seen.away ? 7 : 4 }],
  ],
  [
    'SELECT o.id, o.user_id',
    (p) =>
      [...ORDERS, BLOCKED_ORDER]
        .filter((row) => row.order_number === p[0])
        .map((row) => ({ channel: 'online', ...row })),
  ],
  [
    'SELECT i.sku',
    (p) =>
      p[0] === 1
        ? [
            {
              sku: 'PACK',
              name_es: 'Paquete de campamento',
              name_en: 'Camping pack',
              quantity: 1,
              unit_price_mxn_cents: '185000',
              line_total_mxn_cents: '185000',
              allows_return: 1,
              returned: '0',
            },
          ]
        : [],
  ],
  [
    'SELECT p.code AS processor',
    (p) => EVENTS.filter((e) => e.order_id === p[0]),
  ],
  [
    'INSERT INTO audit_log',
    (p) => {
      if (seen.failAudit) throw new Error('audit_log is down');
      seen.audit.push([...p]);
      return [];
    },
  ],
];

const db: Db & Transactional = {
  async query<Row>(text: string, params: readonly unknown[] = []) {
    seen.sql.push({ text, params });
    if (text.startsWith('SELECT o.id, o.order_number'))
      return paged(text, params) as Row[];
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

/** Lets the onResponse audit hook, which runs after the answer has left, finish. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

beforeAll(async () => {
  app = await buildApp({
    config: loadConfig({
      DB_HOST: '127.0.0.1',
      DB_USER: 'root',
      DB_NAME: 'yekora_dev',
      AUTH_SECRET: KEY,
      TOTP_ENCRYPTION_KEY: KEY,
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
  seen.sql.length = 0;
  seen.audit.length = 0;
  seen.failAudit = false;
});

describe('T2.6a orders are read-only: every write is refused with 405', () => {
  const writes = ORDER_PATHS.flatMap((path) =>
    WRITE_METHODS.map(
      (method) => [method, path.replace(':order_number', OWN)] as const
    )
  );

  it.each(writes)(
    'OWASP-A01 · %s %s answers 405 and touches nothing',
    async (method, url) => {
      for (const headers of [{}, cookie('b'), cookie('s')]) {
        const response = await app.inject({ method, url, headers });
        expect(response.statusCode).toBe(405);
        expect(response.headers.allow).toBe('GET, HEAD');
        expect(response.json()).toMatchObject({ detail: 'ORDERS_READ_ONLY' });
      }
      // FC 099 T1.2: the only statement is the read of the maintenance window; nothing is written.
      expect(
        seen.sql.filter(({ text }) => !text.includes('FROM store_maintenance'))
      ).toEqual([]);
    }
  );
});

describe('T2.6b a buyer reads only their own orders (T1.2 D)', () => {
  it('OWASP-A01 · lists with the session user as the filter, newest first, 20 per page', async () => {
    const response = await app.inject({
      url: '/v1/account/orders',
      headers: cookie('b'),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      items: [
        {
          orderNumber: OWN,
          status: 'PAID',
          method: 'CARD',
          itemsTotalMxnCents: 185_000,
          shippingTotalMxnCents: 15_000,
          totalMxnCents: 200_000,
          createdAt: '2026-11-01T10:00:00.000Z',
          expiresAt: '2026-11-01T11:00:00.000Z',
          paidAt: '2026-11-01T10:20:00.000Z',
          isTest: true,
          fulfillment: null,
        },
      ],
      nextCursor: null,
      hasMore: false,
      limit: 20,
    });
    const list = seen.sql.find(({ text }) =>
      text.startsWith('SELECT o.id, o.order_number')
    );
    expect(list?.text).toContain('WHERE o.user_id = ?');
    expect(list?.params).toEqual([
      BUYER.id,
      null,
      null,
      [''],
      [''],
      null,
      null,
      null,
      null,
      null,
      null,
      21,
    ]);
  });

  it.each([
    ['page=2', 'INVALID_QUERY_PARAMS'],
    ['pageSize=5', 'INVALID_QUERY_PARAMS'],
    ['limit=0', 'INVALID_LIMIT'],
    ['limit=51', 'INVALID_LIMIT'],
    ['cursor=abc', 'INVALID_CURSOR'],
  ])(
    'OWASP-A01 · refuses %s with 400 %s (FC 084 T1.3)',
    async (query, code) => {
      const response = await app.inject({
        url: `/v1/account/orders?${query}`,
        headers: cookie('b'),
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ detail: code });
    }
  );

  it('FC 105 · searches the own orders by number, SKU, date and the words of a status, still by the session user', async () => {
    const response = await app.inject({
      url: '/v1/account/orders?q=%20Enviado_%20&lang=es-MX',
      headers: cookie('b'),
    });
    expect(response.statusCode).toBe(200);
    const list = seen.sql.find(({ text }) =>
      text.startsWith('SELECT o.id, o.order_number')
    );
    expect(list?.text).toContain('WHERE o.user_id = ?');
    expect(list?.text).toContain(
      'EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.sku LIKE ?'
    );
    expect(list?.params.slice(0, 7)).toEqual([
      BUYER.id,
      String.raw`%Enviado\_%`,
      String.raw`%Enviado\_%`,
      [''],
      [''],
      String.raw`%Enviado\_%`,
      String.raw`%Enviado\_%`,
    ]);
    const shipped = await app.inject({
      url: '/v1/account/orders?q=shipped&lang=en',
      headers: cookie('b'),
    });
    expect(shipped.statusCode).toBe(200);
    expect(seen.sql.at(-1)?.params.slice(3, 5)).toEqual([['SHIPPED'], ['']]);
  });

  it('FC 105 T1.1 · refuses a search longer than 200 characters, or a language it does not know', async () => {
    for (const query of [`q=${'a'.repeat(201)}`, 'q=x&lang=fr']) {
      const response = await app.inject({
        url: `/v1/account/orders?${query}`,
        headers: cookie('b'),
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ detail: 'INVALID_QUERY_PARAMS' });
    }
  });

  it('OWASP-A01 · shows the own order with its lines and payment events', async () => {
    const response = await app.inject({
      url: `/v1/account/orders/${OWN}`,
      headers: cookie('b'),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      orderNumber: OWN,
      // FC 142: the page tells the buyer the term of a final sale bought online.
      channel: 'online',
      discountMxnCents: 100,
      couponCode: 'PRUE10',
      lines: [
        {
          sku: 'PACK',
          // FC 111 A4: the catalog name, read through order_items.product_id.
          nameEs: 'Paquete de campamento',
          nameEn: 'Camping pack',
          quantity: 1,
          unitPriceMxnCents: 185_000,
          lineTotalMxnCents: 185_000,
          allowsReturn: true,
          returnedQuantity: 0,
        },
      ],
      paymentEvents: [
        {
          processor: 'STRIPE',
          eventType: 'checkout.session.completed',
          processorStatus: 'paid',
          amountMxnCents: 200_000,
          resultingStatus: 'PAID',
          isAlert: false,
          receivedAt: '2026-11-01T10:20:00.000Z',
        },
      ],
    });
  });

  it.each([OTHER, GUEST])(
    'OWASP-A01 · refuses %s, not the buyer’s, with 403 DATA_DOMAIN_FORBIDDEN',
    async (orderNumber) => {
      const response = await app.inject({
        url: `/v1/account/orders/${orderNumber}`,
        headers: cookie('b'),
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({
        detail: 'DATA_DOMAIN_FORBIDDEN',
      });
    }
  );

  it.each(['YEK-2026-NOPE0000', 'not-an-order'])(
    'OWASP-A01 · answers 404 to %s',
    async (orderNumber) => {
      const response = await app.inject({
        url: `/v1/account/orders/${orderNumber}`,
        headers: cookie('b'),
      });
      expect(response.statusCode).toBe(404);
    }
  );

  it('OWASP-A01 · answers 401 SESSION_INVALID_OR_EXPIRED without a session', async () => {
    const response = await app.inject({ url: '/v1/account/orders' });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      detail: 'SESSION_INVALID_OR_EXPIRED',
    });
  });

  it('OWASP-A01 · leaves no audit entry: only the panel is audited', async () => {
    await app.inject({ url: '/v1/account/orders', headers: cookie('b') });
    await settle();
    expect(seen.audit).toEqual([]);
  });
});

describe('T1.2 the panel needs orders:read, and staff their authenticator (T2.1a)', () => {
  it('OWASP-A01 · refuses a buyer with 403 PERMISSION_DENIED', async () => {
    const response = await app.inject({
      url: '/v1/admin/orders',
      headers: cookie('b'),
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ detail: 'PERMISSION_DENIED' });
  });

  it('OWASP-A01 · refuses staff without the authenticator with 403 SECOND_FACTOR_REQUIRED', async () => {
    const response = await app.inject({
      url: '/v1/admin/orders',
      headers: cookie('n'),
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ detail: 'SECOND_FACTOR_REQUIRED' });
  });

  it('OWASP-A01 · lists every order for staff, or those of one status', async () => {
    const all = await app.inject({
      url: '/v1/admin/orders',
      headers: cookie('s'),
    });
    expect(all.json()).toMatchObject({
      items: [
        { orderNumber: GUEST },
        { orderNumber: OTHER },
        { orderNumber: OWN },
      ],
      nextCursor: null,
      hasMore: false,
      limit: 20,
    });
    const paid = await app.inject({
      url: '/v1/admin/orders?status=PAID&limit=5',
      headers: cookie('s'),
    });
    expect(paid.json()).toMatchObject({
      items: [{ orderNumber: OWN }],
      hasMore: false,
      limit: 5,
    });
    const list = seen.sql.filter(({ text }) =>
      text.startsWith('SELECT o.id, o.order_number')
    );
    expect(list.map(({ params }) => params)).toEqual([
      [[4], null, null, 0, null, null, null, null, 21],
      [[4], 'PAID', 'PAID', 0, null, null, null, null, 6],
    ]);
  });

  it('FC 105 T1.4 · searches the panel by scanning in keyset order, and says whether its cap cut it', async () => {
    const response = await app.inject({
      url: '/v1/admin/orders?q=YEK-2026-GUEST',
      headers: cookie('s'),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ truncated: false });
    const scan = seen.sql.find(({ text }) => text.includes('AS sql_hit'));
    expect(scan?.text).toContain('LEFT JOIN users u ON u.id = o.user_id');
    expect(scan?.text).toContain('(? = 1 OR o.blocked_at IS NULL)');
    expect(scan?.params.at(-1)).toBe(200);
  });

  it('OWASP-A01 · walks the panel by cursor, newest first, with no gap and no repeat (FC 084 T2.6)', async () => {
    const first = await app.inject({
      url: '/v1/admin/orders?limit=2',
      headers: cookie('s'),
    });
    const page = first.json() as {
      items: { orderNumber: string }[];
      nextCursor: string;
      hasMore: boolean;
    };
    expect(page.items.map((item) => item.orderNumber)).toEqual([GUEST, OTHER]);
    expect(page.hasMore).toBe(true);
    expect(
      JSON.parse(Buffer.from(page.nextCursor, 'base64url').toString())
    ).toEqual({ t: '2026-11-01T10:00:00.000Z', i: 2 });
    const second = await app.inject({
      url: `/v1/admin/orders?limit=2&cursor=${page.nextCursor}`,
      headers: cookie('s'),
    });
    expect(second.json()).toMatchObject({
      items: [{ orderNumber: OWN }],
      nextCursor: null,
      hasMore: false,
    });
  });

  it.each([
    ['page=1', 'INVALID_QUERY_PARAMS'],
    ['status=NOPE', 'INVALID_QUERY_PARAMS'],
    ['limit=51', 'INVALID_LIMIT'],
    ['cursor=%00', 'INVALID_CURSOR'],
  ])('OWASP-A01 · refuses %s on the panel with 400 %s', async (query, code) => {
    const response = await app.inject({
      url: `/v1/admin/orders?${query}`,
      headers: cookie('s'),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ detail: code });
  });

  it('OWASP-A01 · shows any order to staff, a guest purchase included', async () => {
    const response = await app.inject({
      url: `/v1/admin/orders/${GUEST}`,
      headers: cookie('s'),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      orderNumber: GUEST,
      status: 'EXPIRED',
      paidAt: null,
      isTest: false,
      lines: [],
      paymentEvents: [
        {
          amountMxnCents: null,
          resultingStatus: null,
          isAlert: true,
          processorStatus: null,
        },
      ],
    });
  });

  it('FC 068 · shows the parcel of a shipped order, and a delivered one, with its step apart from a status that stays PAID', async () => {
    const shipped = ORDERS[0];
    Object.assign(shipped, {
      status: 'SHIPPED',
      carrier: 'DHL',
      tracking_number: '1234567890',
      tracking_url: 'https://www.dhl.com/track?id=1234567890',
      shipped_at: new Date('2026-11-02T09:00:00Z'),
    });
    const first = await app.inject({
      url: `/v1/admin/orders/${OWN}`,
      headers: cookie('s'),
    });
    expect(first.json()).toMatchObject({
      status: 'PAID',
      fulfillment: 'SHIPPED',
      carrier: 'DHL',
      trackingNumber: '1234567890',
      trackingUrl: 'https://www.dhl.com/track?id=1234567890',
      shippedAt: '2026-11-02T09:00:00.000Z',
      deliveredAt: null,
    });
    Object.assign(shipped, {
      status: 'DELIVERED',
      delivered_at: new Date('2026-11-04T16:00:00Z'),
    });
    const delivered = await app.inject({
      url: `/v1/admin/orders/${OWN}`,
      headers: cookie('s'),
    });
    expect(delivered.json()).toMatchObject({
      status: 'PAID',
      fulfillment: 'DELIVERED',
      deliveredAt: '2026-11-04T16:00:00.000Z',
    });
    Object.assign(shipped, {
      status: 'PAID',
      carrier: null,
      tracking_number: null,
      tracking_url: null,
      shipped_at: null,
      delivered_at: null,
    });
  });

  it('OWASP-A01 · answers 404 to an unknown order and 400 to an unknown status', async () => {
    const unknown = await app.inject({
      url: '/v1/admin/orders/YEK-2026-NOPE0000',
      headers: cookie('s'),
    });
    expect(unknown.statusCode).toBe(404);
    const status = await app.inject({
      url: '/v1/admin/orders?status=LOST',
      headers: cookie('s'),
    });
    expect(status.statusCode).toBe(400);
  });
});

describe('T2.5 every answered panel request is audited, without personal data', () => {
  it('records who read what, from where, after the answer', async () => {
    await app.inject({
      url: `/v1/admin/orders/${OWN}`,
      headers: cookie('s'),
      remoteAddress: '203.0.113.9',
    });
    await settle();
    expect(seen.audit).toEqual([
      [
        STAFF.id,
        'GET /v1/admin/orders/:order_number',
        'orders',
        OWN,
        null,
        JSON.stringify({ query: {}, status: 200 }),
        '203.0.113.9',
      ],
    ]);
  });

  it('redacts e-mails, names and the like wherever they appear (T2.5b)', async () => {
    const response = await app.inject({
      url: '/v1/admin/orders?q=ana@example.com&name=Ana&tag=a&tag=b',
      headers: cookie('s'),
    });
    expect(response.statusCode).toBe(400);
    await settle();
    const after = JSON.parse(seen.audit[0][5] as string) as unknown;
    expect(after).toEqual({
      query: { q: '[redacted]', name: '[redacted]', tag: ['a', 'b'] },
      status: 400,
    });
    expect(seen.audit[0][3]).toBe('*');
  });

  it('keeps answering when the trail cannot be written', async () => {
    seen.failAudit = true;
    const response = await app.inject({
      url: '/v1/admin/orders',
      headers: cookie('s'),
    });
    expect(response.statusCode).toBe(200);
    await settle();
    expect(seen.audit).toEqual([]);
  });
});

describe('FC 095 T1.2 · the orders of a deleted account are blocked', () => {
  const auditOf = (action: string) =>
    seen.sql.filter(
      ({ text, params }) =>
        text.startsWith('INSERT INTO audit_log') && params[1] === action
    );

  beforeEach(() => {
    seen.sql.length = 0;
  });

  it('keeps a blocked order out of the detail for staff: it answers as one that does not exist', async () => {
    const response = await app.inject({
      url: `/v1/admin/orders/${BLOCKED}`,
      headers: cookie('s'),
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ status: 404 });
    // Staff asking for it explicitly learn no more: it is the same 404, and nothing is traced.
    const asked = await app.inject({
      url: `/v1/admin/orders/${BLOCKED}?includeBlocked=1&accessReason=Requerimiento%20SAT`,
      headers: cookie('s'),
    });
    expect(asked.statusCode).toBe(404);
    expect(asked.json()).toEqual(response.json());
    expect(auditOf('BLOCKED_ORDER_ACCESSED')).toEqual([]);
  });

  it('hides it from the owner too until the owner asks, and asks for a reason of five characters', async () => {
    const plain = await app.inject({
      url: `/v1/admin/orders/${BLOCKED}`,
      headers: cookie('o'),
    });
    expect(plain.statusCode).toBe(404);
    const noReason = await app.inject({
      url: `/v1/admin/orders/${BLOCKED}?includeBlocked=1&accessReason=ab`,
      headers: cookie('o'),
    });
    expect(noReason.statusCode).toBe(400);
    expect(noReason.json()).toMatchObject({
      detail: 'BLOCKED_ACCESS_REASON_REQUIRED',
    });
    expect(auditOf('BLOCKED_ORDER_ACCESSED')).toEqual([]);
  });

  it('shows it to the owner who asks with a legal reason, and traces the reading without personal data', async () => {
    const response = await app.inject({
      url: `/v1/admin/orders/${BLOCKED}?includeBlocked=1&accessReason=%20Requerimiento%20del%20SAT%20`,
      headers: cookie('o'),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ orderNumber: BLOCKED });
    const [entry] = auditOf('BLOCKED_ORDER_ACCESSED');
    expect(entry?.params.slice(0, 5)).toEqual([
      OWNER.id,
      'BLOCKED_ORDER_ACCESSED',
      'orders',
      BLOCKED,
      null,
    ]);
    // Free text may carry a name: only its length and its fingerprint are kept, never the words.
    expect(entry?.params[5]).toBe(
      '{"reasonLength":21,"reasonSha256":"717603a8d7fc6ae74dcf26c79f4a1fe8bf28a3aee23dcf5b9d5197be6eb27a70"}'
    );
    expect(entry?.params[5]).not.toContain('SAT');
  });

  it('serves an order that is not blocked as always, whatever the query says', async () => {
    const response = await app.inject({
      url: `/v1/admin/orders/${OWN}?includeBlocked=1`,
      headers: cookie('s'),
    });
    expect(response.statusCode).toBe(200);
    expect(auditOf('BLOCKED_ORDER_ACCESSED')).toEqual([]);
  });

  it('shows the panel only the orders of the stores of its reader (FC 127 T1.3)', async () => {
    const list = await app.inject({
      url: '/v1/admin/orders?locationId=7',
      headers: cookie('s'),
    });
    expect(list.statusCode).toBe(404);
    expect(list.json()).toMatchObject({ detail: 'LOCATION_NOT_FOUND' });
    seen.away = true;
    const detail = await app.inject({
      url: `/v1/admin/orders/${OWN}`,
      headers: cookie('s'),
    });
    seen.away = false;
    expect(detail.statusCode).toBe(404);
    expect(detail.json()).toMatchObject({ detail: 'LOCATION_NOT_FOUND' });
  });

  it('refuses a detail query that names anything else', async () => {
    const response = await app.inject({
      url: `/v1/admin/orders/${OWN}?includeBlocked=2`,
      headers: cookie('s'),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ detail: 'INVALID_QUERY_PARAMS' });
  });

  it('keeps blocked orders out of the list, and lets in only the owner who asks with a reason', async () => {
    const list = () =>
      seen.sql.filter(({ text }) =>
        text.startsWith('SELECT o.id, o.order_number')
      );
    await app.inject({ url: '/v1/admin/orders', headers: cookie('s') });
    expect(list().at(-1)?.text).toContain('o.blocked_at IS NULL');
    expect(list().at(-1)?.params[3]).toBe(0);

    const forbidden = await app.inject({
      url: '/v1/admin/orders?includeBlocked=1&accessReason=Requerimiento%20SAT',
      headers: cookie('s'),
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toMatchObject({
      detail: 'BLOCKED_ACCESS_FORBIDDEN',
    });

    const noReason = await app.inject({
      url: '/v1/admin/orders?includeBlocked=1',
      headers: cookie('o'),
    });
    expect(noReason.statusCode).toBe(400);

    const allowed = await app.inject({
      url: '/v1/admin/orders?includeBlocked=1&accessReason=Requerimiento%20SAT',
      headers: cookie('o'),
    });
    expect(allowed.statusCode).toBe(200);
    expect(list().at(-1)?.params[3]).toBe(1);
    const [entry] = auditOf('BLOCKED_ORDER_ACCESSED');
    expect(entry?.params.slice(2, 4)).toEqual(['orders', '*']);
  });
});
