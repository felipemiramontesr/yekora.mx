/**
 * FC 080 F1 evidence: the consent to marketing mail (T1.1, T2.3), the copy of one's data with no
 * secret in it (T1.2, T2.4), and the cancellation with the rows of T1.3a and T1.3b, what it queues
 * and what it deletes (T2.1, T2.2, T2.6, T2.7).
 *
 * The database is a list of handlers keyed by the start of each statement, so the real guard,
 * routes and services run unchanged.
 */
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import {
  codeHash,
  decryptTotpSecret,
  encryptTotpSecret,
  newTotpSecret,
  tokenHash,
} from '../services/authCrypto';
import { encryptPii } from '../services/checkoutCrypto';
import type { Db, Transactional } from '../services/db';
import { hashPassword } from '../services/passwords';

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-11-28T18:00:00Z');
const ANA = 'f0000000-0000-4000-8000-000000000001';
const TOKEN = 'a'.repeat(43);
const NUMBER = 'YEK-2026-AB12CD34';
const CURRENT = 'Ruta-Nevado7#Sur';
const PHRASE = 'ELIMINAR MI CUENTA';
const WHEN = new Date('2026-11-20T10:00:00Z');

const store = {
  hash: '',
  role: 'customer',
  active: 1,
  exports: 0,
  staff: 0,
  open: { orders: 0, returns: 0, invoices: 0 },
  totp: null as { encrypted: string; enabled: number } | null,
  codes: [] as string[],
  consent: null as { opt: number; at: Date | null } | null,
  phone: null as Buffer | null,
  customer: null as string | null,
  deleted: [] as string[],
  /** What a cancellation did to the account's rows, in order (FC 094). */
  trail: [] as string[],
  /** When each order of the account was placed (FC 096). */
  placed: [] as Date[],
  queued: [] as { type: string; payload: Record<string, string> }[],
  audit: [] as { action: string; after: string | null }[],
  fail: '',
  rolledBack: false,
  gone: false,
};

const seal = (field: Parameters<typeof encryptPii>[2], value: string) =>
  encryptPii(KEY, NUMBER, field, value);

const HANDLERS: [string, (params: readonly unknown[]) => unknown][] = [
  [
    'SELECT s.id, s.user_id',
    (p) =>
      p[0] === tokenHash(TOKEN)
        ? [
            {
              id: p[0],
              user_id: ANA,
              email: 'ana@example.test',
              full_name: 'Ana Prueba',
            },
          ]
        : [],
  ],
  [
    'SELECT ur.role_id',
    () => [{ role_id: store.role, permission_id: 'account:self' }],
  ],
  [
    'SELECT is_totp_enabled',
    () => (store.totp ? [{ is_totp_enabled: store.totp.enabled }] : []),
  ],
  [
    'SELECT totp_secret_encrypted',
    () =>
      store.totp
        ? [
            {
              totp_secret_encrypted: store.totp.encrypted,
              is_totp_enabled: store.totp.enabled,
            },
          ]
        : [],
  ],
  [
    'UPDATE two_factor_backup_codes',
    (p) => {
      const found = store.codes.includes(p[2] as string);
      return { affectedRows: found ? 1 : 0 };
    },
  ],
  ['SELECT is_active FROM users', () => [{ is_active: store.active }]],
  [
    'SELECT email, full_name, password_hash',
    () =>
      store.gone
        ? []
        : [
            {
              email: 'ana@example.test',
              full_name: 'Ana Prueba',
              password_hash: store.hash,
              preferred_locale: 'es-MX',
              is_active: store.active,
            },
          ],
  ],
  [
    'SELECT email, full_name, phone_enc',
    () => [
      {
        email: 'ana@example.test',
        full_name: 'Ana Prueba',
        phone_enc: store.phone,
        preferred_locale: 'es-MX',
        created_at: WHEN,
        updated_at: WHEN,
      },
    ],
  ],
  [
    'SELECT marketing_opt_in',
    () =>
      store.consent
        ? [
            {
              marketing_opt_in: store.consent.opt,
              marketing_consent_at: store.consent.at,
            },
          ]
        : [],
  ],
  [
    'INSERT INTO user_privacy_preferences',
    (p) => {
      store.consent = { opt: p[1] as number, at: NOW };
      return [];
    },
  ],
  ['SELECT COUNT(*) AS n FROM audit_log', () => [{ n: store.exports }]],
  [
    'SELECT o.order_number, s.code AS status',
    () => {
      const order = {
        order_number: NUMBER,
        status: 'DELIVERED',
        currency: 'MXN',
        total_mxn_cents: 500000,
        created_at: WHEN,
        paid_at: WHEN,
        customer_name_enc: seal('customer_name', 'Ana Prueba'),
        customer_email_enc: seal('customer_email', 'ana@example.test'),
        customer_phone_enc: seal('customer_phone', '4920000000'),
        shipping_address_enc: seal('shipping_address', '{"street":"Una"}'),
      };
      // A second one, still unpaid.
      return [order, { ...order, paid_at: null }];
    },
  ],
  [
    'SELECT o.order_number, i.sku',
    () => [
      {
        order_number: NUMBER,
        sku: 'DEV-0001',
        quantity: 1,
        line_total_mxn_cents: 500000,
      },
    ],
  ],
  [
    'SELECT o.order_number, r.status, r.reason',
    () => [
      {
        order_number: NUMBER,
        status: 'REFUNDED',
        reason: 'DEFECT',
        comment: null,
        refund_mxn_cents: 1000,
        created_at: WHEN,
      },
      {
        order_number: NUMBER,
        status: 'PREPARED',
        reason: 'CHANGED_MIND',
        comment: 'La caja llegó abierta',
        refund_mxn_cents: null,
        created_at: WHEN,
      },
    ],
  ],
  [
    'SELECT o.order_number, r.status, r.rfc',
    () => [
      {
        order_number: NUMBER,
        status: 'COMPLETED',
        rfc: 'XAXX010101000',
        tax_system: '612',
        cfdi_use: 'G03',
        legal_name_enc: seal('fiscal_legal_name', 'LA ROSA'),
        postal_code_enc: seal('fiscal_postal_code', '98612'),
        email_for_invoice_enc: seal('invoice_email', 'ana@example.test'),
        requested_at: WHEN,
      },
    ],
  ],
  // FC 087: the notes the staff wrote about the customer travel in the copy (ARCO access).
  [
    'SELECT body, created_at FROM customer_notes',
    () => [{ body: 'Prefiere DHL', created_at: WHEN }],
  ],
  // FC 093: what the person saved and waits for travels in the copy too.
  [
    'SELECT p.slug, w.created_at FROM wishlist_items',
    () => [{ slug: 'tent-2p', created_at: WHEN }],
  ],
  [
    'SELECT p.slug, a.created_at FROM stock_alerts',
    () => [{ slug: 'lamp-1', created_at: WHEN }],
  ],
  // FC 094: the reviews travel in the copy, and a cancellation renames their author before the
  // account goes.
  [
    'SELECT r.id, p.slug, r.rating',
    () => [
      {
        id: 3,
        slug: 'tent-2p',
        rating: 4,
        title: 'Bien',
        body: 'Todo bien con ella',
        status: 'PUBLISHED',
        rejection_code: null,
        created_at: WHEN,
      },
    ],
  ],
  [
    'SELECT created_at FROM orders WHERE user_id',
    () => store.placed.map((created_at) => ({ created_at })),
  ],
  [
    'UPDATE orders SET blocked_at',
    (p) => {
      store.trail.push(`block ${p[0] as string}`);
      return [];
    },
  ],
  [
    'UPDATE product_reviews',
    (p) => {
      store.trail.push(`anonymize ${p[0] as string}`);
      return [];
    },
  ],
  ['SELECT (EXISTS', () => [{ n: store.staff }]],
  ['SELECT EXISTS (SELECT 1 FROM orders', () => [store.open]],
  [
    'SELECT stripe_customer_id',
    () => (store.customer ? [{ stripe_customer_id: store.customer }] : []),
  ],
  [
    'DELETE FROM users',
    (p) => {
      store.deleted.push(p[0] as string);
      store.trail.push(`delete ${p[0] as string}`);
      return [];
    },
  ],
  [
    'INSERT INTO outbox_events',
    (p) => {
      store.queued.push({
        type: p[0] as string,
        payload: JSON.parse(p[1] as string),
      });
      return [];
    },
  ],
  [
    'INSERT INTO audit_log',
    (p) => {
      store.audit.push({
        action: p[1] as string,
        after: p[5] as string | null,
      });
      return [];
    },
  ],
];

/** Every statement of the test, to check whose rows it asks for. */
const asked: { text: string; params: readonly unknown[] }[] = [];

/** The one statement that starts so. */
function statement(start: string) {
  const found = asked.filter((one) => one.text.startsWith(start));
  expect(found).toHaveLength(1);
  return found[0];
}

const db: Db & Transactional = {
  async query<Row>(text: string, params: readonly unknown[] = []) {
    asked.push({ text, params });
    if (store.fail && text.startsWith(store.fail)) throw new Error('down');
    const handler = HANDLERS.find(([start]) => text.startsWith(start));
    return (handler ? handler[1](params) : []) as Row[];
  },
  ping: async () => undefined,
  async transaction(work) {
    try {
      return await work(this);
    } catch (error) {
      store.rolledBack = true;
      throw error;
    }
  },
  close: async () => undefined,
};

let app: FastifyInstance;
let currentHash = '';

beforeAll(async () => {
  currentHash = await hashPassword(CURRENT);
  app = await buildApp({
    config: loadConfig({
      DB_HOST: '127.0.0.1',
      DB_USER: 'root',
      DB_NAME: 'yekora_dev',
      AUTH_SECRET: KEY.toString('base64'),
      TOTP_ENCRYPTION_KEY: KEY.toString('base64'),
      CHECKOUT_PII_KEY: KEY.toString('base64'),
      CUSTOMER_EMAIL_HMAC_PEPPER: 'e'.repeat(32),
      ORDER_TOKEN_PEPPER: 't'.repeat(32),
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
  asked.length = 0;
  Object.assign(store, {
    hash: currentHash,
    role: 'customer',
    active: 1,
    exports: 0,
    staff: 0,
    open: { orders: 0, returns: 0, invoices: 0 },
    totp: null,
    codes: [],
    consent: null,
    phone: null,
    customer: null,
    deleted: [],
    trail: [],
    placed: [],
    queued: [],
    audit: [],
    fail: '',
    rolledBack: false,
    gone: false,
  });
});

let address = 0;

/** Each request from its own documentation address (RFC 5737), so limits count them apart. */
const send = (
  method: 'GET' | 'PATCH' | 'POST',
  path: string,
  payload?: unknown
) => {
  address += 1;
  return app.inject({
    method,
    url: `/v1/account/privacy/${path}`,
    remoteAddress: `192.0.2.${address % 250}`,
    headers: {
      cookie: `__Host-yekora_session=${TOKEN}`,
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
};

const actions = () => store.audit.map((entry) => entry.action);

describe('the consent to marketing mail (FC 080 T1.1, T0.3, T2.3)', () => {
  const answer = (payload: unknown) => send('PATCH', 'preferences', payload);

  it('is off until the person says so', async () => {
    expect((await send('GET', 'preferences')).json()).toEqual({
      marketingOptIn: false,
      consentedAt: null,
    });
  });

  it('is stored with its moment and traced, given and taken back', async () => {
    const given = await answer({ marketingOptIn: true });
    expect(given.json()).toEqual({
      success: true,
      marketingOptIn: true,
      consentedAt: NOW.toISOString(),
    });
    expect(store.audit).toEqual([
      {
        action: 'PRIVACY_PREFERENCES_UPDATED',
        after: JSON.stringify({ marketingOptIn: true }),
      },
    ]);
    expect(
      (await answer({ marketingOptIn: false })).json().marketingOptIn
    ).toBe(false);
  });

  it('takes only a true or false, from an active account, and says when it cannot store it', async () => {
    expect((await answer({ marketingOptIn: 'yes' })).json().detail).toBe(
      'INVALID_PREFERENCE_PAYLOAD'
    );
    store.fail = 'INSERT INTO user_privacy_preferences';
    expect((await answer({ marketingOptIn: true })).json().detail).toBe(
      'PREFERENCE_PERSISTENCE_FAILED'
    );
    store.fail = '';
    store.active = 0;
    expect((await answer({ marketingOptIn: true })).statusCode).toBe(403);
    expect((await send('GET', 'preferences')).json().detail).toBe(
      'INACTIVE_ACCOUNT'
    );
    expect(store.consent).toBeNull();
  });
});

describe('the copy of one’s data (FC 080 T1.2, T0.2, T2.4)', () => {
  it('is a file with everything of the account opened, and nothing that opens it', async () => {
    store.phone = encryptPii(KEY, ANA, 'user_phone', '4921111111');
    const secret = newTotpSecret();
    store.totp = {
      encrypted: encryptTotpSecret(KEY, ANA, secret),
      enabled: 1,
    };
    const res = await send('GET', 'export');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="yekora-datos-personales-${ANA}.json"`
    );
    expect(res.headers['cache-control']).toBe('no-store');
    const copy = res.json();
    expect(copy.profile).toMatchObject({
      email: 'ana@example.test',
      phone: '4921111111',
    });
    expect(copy.orders[0]).toMatchObject({
      orderNumber: NUMBER,
      name: 'Ana Prueba',
      shippingAddress: { street: 'Una' },
      items: [{ sku: 'DEV-0001', quantity: 1 }],
    });
    expect(copy.orders[1].paidAt).toBeNull();
    expect(copy.invoices[0]).toMatchObject({ legalName: 'LA ROSA' });
    // FC 136: only the owner's orders, the amount once confirmed, the note without its author.
    expect(copy.returns).toEqual([
      {
        orderNumber: NUMBER,
        status: 'REFUNDED',
        reason: 'DEFECT',
        comment: null,
        refundMxnCents: 1000,
        createdAt: WHEN.toISOString(),
      },
      {
        orderNumber: NUMBER,
        status: 'PREPARED',
        reason: 'CHANGED_MIND',
        comment: 'La caja llegó abierta',
        refundMxnCents: null,
        createdAt: WHEN.toISOString(),
      },
    ]);
    const returns = statement('SELECT o.order_number, r.status, r.reason');
    expect(returns.text).toContain('WHERE o.user_id = ? ORDER BY');
    expect(returns.text).not.toContain('requested_by');
    expect(returns.params).toEqual([ANA]);
    expect(copy.crmNotes).toEqual([
      { body: 'Prefiere DHL', createdAt: WHEN.toISOString() },
    ]);
    expect(copy.wishlist).toEqual([
      { slug: 'tent-2p', addedAt: WHEN.toISOString() },
    ]);
    expect(copy.stockAlerts).toEqual([
      { slug: 'lamp-1', addedAt: WHEN.toISOString() },
    ]);
    expect(copy.reviews).toEqual([
      expect.objectContaining({
        id: 3,
        slug: 'tent-2p',
        status: 'PUBLISHED',
        editableUntil: '2026-12-20T10:00:00.000Z',
      }),
    ]);
    expect(copy.security).toEqual({
      twoFactorEnabled: true,
      openSessions: 0,
      rememberedDevices: 0,
    });
    for (const never of [currentHash, store.totp.encrypted, TOKEN]) {
      expect(res.body).not.toContain(never);
    }
    expect(store.audit[0].action).toBe('PERSONAL_DATA_EXPORTED');
    expect(store.audit[0].after).toContain('"format":"json"');
  });

  it('answers without a phone or a second factor', async () => {
    const copy = (await send('GET', 'export')).json();
    expect(copy.profile.phone).toBeNull();
    expect(copy.security.twoFactorEnabled).toBe(false);
  });

  it('is refused to an inactive account, a sixth time in an hour, or when it cannot be built', async () => {
    store.exports = 5;
    const limited = await send('GET', 'export');
    expect(limited.statusCode).toBe(429);
    expect(limited.json().detail).toBe('EXPORT_RATE_LIMIT_EXCEEDED');
    store.exports = 0;
    store.fail = 'SELECT o.order_number, s.code';
    expect((await send('GET', 'export')).json().detail).toBe(
      'EXPORT_ASSEMBLY_FAILED'
    );
    store.fail = '';
    store.active = 0;
    expect((await send('GET', 'export')).json().detail).toBe(
      'INACTIVE_ACCOUNT'
    );
    expect(actions()).toEqual([]);
  });
});

/** The code an authenticator shows now (RFC 6238), computed apart from the API under test. */
function codeNow(secret: Buffer): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(NOW.getTime() / 30_000)));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const value = mac.readUInt32BE(mac[mac.length - 1] & 0x0f) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, '0');
}

const cancel = (over: Record<string, string> = {}) =>
  send('POST', 'cancel-account', {
    currentPassword: CURRENT,
    confirmationPhrase: PHRASE,
    ...over,
  });

const untouched = () => {
  expect(store.deleted).toEqual([]);
  expect(store.queued).toEqual([]);
  expect(actions()).not.toContain('ACCOUNT_CANCELLED_ARCO');
};

describe('cancelling the account (FC 080 T1.3a, T1.3b, T2.1, T2.2, T2.6)', () => {
  it('deletes it, queues the mail with the address sealed, traces it and ends the cookies', async () => {
    const res = await cancel();
    expect(res.json()).toEqual({
      success: true,
      message: 'ACCOUNT_CANCELLED_SUCCESSFULLY',
    });
    const cookies = [res.headers['set-cookie']].flat().join('\n');
    expect(cookies).toContain('__Host-yekora_session=;');
    expect(cookies).toContain('SameSite=Strict');
    expect(store.deleted).toEqual([ANA]);
    // The reviews lose the name before they lose the account (FC 094, LFPDPPP).
    // The orders are blocked first: once the account is gone they no longer name it (FC 095 T2.3).
    expect(store.trail).toEqual([
      `block ${ANA}`,
      `anonymize ${ANA}`,
      `delete ${ANA}`,
    ]);
    expect(store.queued.map((event) => event.type)).toEqual([
      'ACCOUNT_CANCELLED',
    ]);
    const [{ payload }] = store.queued;
    expect(JSON.stringify(payload)).not.toContain('ana@example.test');
    expect(
      JSON.parse(decryptTotpSecret(KEY, ANA, payload.contact).toString())
    ).toEqual({ email: 'ana@example.test', name: 'Ana Prueba' });
    expect(payload).toMatchObject({
      blockedOrdersCount: 0,
      blockedUntilIso: null,
    });
    expect(store.audit).toEqual([
      {
        action: 'ACCOUNT_CANCELLED_ARCO',
        after: JSON.stringify({ reason: 'ARCO_CANCELLATION' }),
      },
    ]);
  });

  it('tells the mail how many orders are blocked and when the last term ends (FC 096 T2.3)', async () => {
    store.placed = [
      new Date('2019-03-01T10:00:00Z'),
      new Date('2026-11-01T10:00:00Z'),
    ];
    await cancel();
    const [{ payload }] = store.queued;
    // The newest order of 2026 ends on the 1st of May 2037, midnight in Mexico City.
    expect(payload).toMatchObject({
      blockedOrdersCount: 2,
      blockedUntilIso: '2037-05-01T06:00:00.000Z',
    });
  });

  it('queues forgetting the customer at Stripe, if the account has one', async () => {
    store.customer = 'cus_123';
    await cancel();
    expect(store.queued[1]).toEqual({
      type: 'STRIPE_CUSTOMER_DELETED',
      payload: { customerId: 'cus_123' },
    });
  });

  it('asks the second factor of an account that has it: a code or an unused backup code', async () => {
    const secret = newTotpSecret();
    store.totp = {
      encrypted: encryptTotpSecret(KEY, ANA, secret),
      enabled: 1,
    };
    const wrong = codeNow(secret) === '000000' ? '111111' : '000000';
    const tries: Record<string, string>[] = [
      {},
      { totpCode: wrong },
      { totpCode: '87654321' },
    ];
    for (const over of tries) {
      expect((await cancel(over)).json().detail).toBe('INVALID_2FA_CODE');
    }
    untouched();
    store.codes = [codeHash(KEY, '12345678')];
    expect((await cancel({ totpCode: '12345678' })).statusCode).toBe(200);
    store.deleted = [];
    expect((await cancel({ totpCode: codeNow(secret) })).statusCode).toBe(200);
  });

  it.each([
    [{ currentPassword: 'otra' }, 'INVALID_CURRENT_PASSWORD'],
    [{ confirmationPhrase: 'eliminar' }, 'INVALID_CONFIRMATION_PHRASE'],
  ])('refuses %j with %s and undoes the transaction', async (over, code) => {
    const res = await cancel(over);
    expect(res.statusCode).toBe(400);
    expect(res.json().detail).toBe(code);
    expect(store.rolledBack).toBe(true);
    untouched();
    expect(actions().includes('ACCOUNT_CANCELLATION_REFUSED')).toBe(
      code === 'INVALID_CURRENT_PASSWORD'
    );
  });

  it('refuses staff, by role or by what the account once did', async () => {
    store.role = 'admin';
    // A privileged session needs its second factor to reach any route.
    store.totp = {
      encrypted: encryptTotpSecret(KEY, ANA, newTotpSecret()),
      enabled: 1,
    };
    const byRole = await cancel();
    expect(byRole.statusCode).toBe(403);
    expect(byRole.json().detail).toBe('STAFF_ACCOUNT_CANCELLATION_FORBIDDEN');
    store.role = 'customer';
    store.totp = null;
    store.staff = 1;
    expect((await cancel()).json().detail).toBe(
      'STAFF_ACCOUNT_CANCELLATION_FORBIDDEN'
    );
    untouched();
  });

  it.each([
    [{ orders: 1, returns: 0, invoices: 0 }, 'hasActiveOrders'],
    [{ orders: 0, returns: 1, invoices: 0 }, 'hasOpenReturns'],
    [{ orders: 0, returns: 0, invoices: 1 }, 'hasPendingInvoices'],
  ])(
    'waits while something is open and says what (T2.7)',
    async (open, flag) => {
      store.open = open;
      const res = await cancel();
      expect(res.statusCode).toBe(400);
      expect(res.headers['content-type']).toContain('problem+json');
      expect(res.json()).toMatchObject({
        detail: 'PENDING_OPERATIONS_ACTIVE',
        [flag]: true,
      });
      untouched();
    }
  );

  it('asks for the returns by the owner of the order and for the counter work by who received it (FC 136 T1.3, T1.4)', async () => {
    store.open = { orders: 0, returns: 1, invoices: 0 };
    await cancel();
    const history = statement('SELECT (EXISTS');
    expect(history.text).toContain(
      'r.requested_by = ? AND (o.user_id IS NULL OR o.user_id <> ?)'
    );
    const open = statement('SELECT EXISTS (SELECT 1 FROM orders');
    expect(open.text).not.toContain('requested_by');
    for (const [one, length] of [
      [history, 25],
      [open, 4],
    ] as const) {
      expect(one.text.split('?')).toHaveLength(length + 1);
      expect(one.params).toEqual(Array.from({ length }, () => ANA));
    }
  });

  it('refuses a bare request and an inactive account, and fails loudly otherwise', async () => {
    expect((await send('POST', 'cancel-account', {})).json().detail).toBe(
      'INVALID_REQUEST'
    );
    store.active = 0;
    expect((await cancel()).json().detail).toBe('INACTIVE_ACCOUNT');
    store.active = 1;
    store.gone = true;
    expect((await cancel()).json().detail).toBe('INACTIVE_ACCOUNT');
    store.gone = false;
    store.fail = 'DELETE FROM users';
    expect((await cancel()).statusCode).toBe(500);
  });
});
