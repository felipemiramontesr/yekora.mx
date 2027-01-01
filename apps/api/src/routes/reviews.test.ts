/**
 * FC 094 F1 evidence of the reviews API: the public list of a product (open, by cursor, one star at
 * a time), the account's own reviews behind `account:self`, written once per `Idempotency-Key`
 * with the anti-bot answer and refused by name, and the moderation queue behind `reviews:moderate`,
 * with the bulk approval of FC 125.
 *
 * The database is an in-memory table of handlers keyed by the start of each statement, so the real
 * guard, routes, gates and services run unchanged.
 */
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { tokenHash } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-12-07T18:00:00Z');
const ANA = 'f0000000-0000-4000-8000-000000000009';
const MOD = 'f0000000-0000-4000-8000-0000000000aa';
const session = (letter: string) =>
  `__Host-yekora_session=${letter.repeat(43)}`;
const BUYER = session('a');
const MODERATOR = session('m');
const encodeCursor = (key: object) =>
  Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');

const TOKENS = new Map([
  [tokenHash('a'.repeat(43)), ANA],
  [tokenHash('m'.repeat(43)), MOD],
]);
const PERMISSIONS: Record<string, string[]> = {
  [ANA]: ['account:self'],
  [MOD]: ['account:self', 'reviews:moderate'],
};

const store = {
  keys: new Map<string, Record<string, unknown>>(),
  nonces: 0,
  product: true,
  line: {} as Record<string, unknown>,
  review: { status: 'PENDING', created_at: NOW } as Record<
    string,
    unknown
  > | null,
  writes: [] as { text: string; params: readonly unknown[] }[],
  /** What the moderation queue was last read with. */
  queue: [] as unknown[],
  /** The reviews a bulk approval finds (FC 125). */
  batch: [] as { id: number; status: string }[],
};

const PUBLISHED = {
  id: 5,
  rating: 5,
  title: 'Muy buena',
  body: 'Cumple lo que promete',
  display_name: 'Ana F.',
  created_at: NOW,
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
        role_id: p[0] === MOD ? 'owner' : 'customer',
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
    'INSERT IGNORE INTO auth_challenge_nonces',
    () => {
      store.nonces += 1;
      return { affectedRows: 1 };
    },
  ],
  [
    'SELECT full_name, preferred_locale',
    () => [{ full_name: 'Ana Karen Flores', preferred_locale: 'es-MX' }],
  ],
  [
    'SELECT oi.product_id',
    () => [
      {
        product_id: 7,
        owner: ANA,
        status: 'DELIVERED',
        refunded: 0,
        reviewed: 0,
        ...store.line,
      },
    ],
  ],
  ['INSERT INTO product_reviews', () => ({ insertId: 41 })],
  [
    'SELECT status, created_at',
    () => (store.review === null ? [] : [store.review]),
  ],
  ['SELECT id, status FROM product_reviews', () => store.batch],
  [
    'SELECT status FROM product_reviews',
    () => (store.review === null ? [] : [store.review]),
  ],
  [
    'SELECT r.id, p.slug, r.rating, r.title, r.body, r.status',
    () => [
      {
        id: 3,
        slug: 'tent',
        rating: 4,
        title: 'Bien',
        body: 'Todo bien con ella',
        status: 'PENDING',
        rejection_code: null,
        created_at: NOW,
      },
    ],
  ],
  [
    'SELECT oi.id',
    () => [{ id: 11, order_number: 'YEK-2026-1', slug: 'lamp' }],
  ],
  [
    'SELECT r.id, p.slug, r.rating, r.title, r.body, r.display_name',
    (params) => {
      store.queue = [...params];
      return [
        {
          ...PUBLISHED,
          slug: 'tent',
          locale: 'es-MX',
          status: 'PENDING',
          rejection_code: null,
          rejection_reason: null,
          moderated_at: null,
        },
      ];
    },
  ],
  ['SELECT DISTINCT m.id', () => (store.product ? [{ id: 7 }] : [])],
  ['SELECT r.id, r.rating, r.title', () => [PUBLISHED]],
  ['SELECT rating, COUNT', () => [{ rating: 5, n: 1 }]],
];

const db: Db & Transactional = {
  async query<Row>(text: string, params: readonly unknown[] = []) {
    if (/^(INSERT INTO product_reviews|UPDATE product_reviews)/.test(text)) {
      store.writes.push({ text, params });
    }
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
  store.nonces = 0;
  store.product = true;
  store.line = {};
  store.review = { status: 'PENDING', created_at: NOW };
  store.writes = [];
  store.batch = [
    { id: 3, status: 'PENDING' },
    { id: 4, status: 'PUBLISHED' },
  ];
});

/** Solves the anti-bot challenge as the browser does. */
async function solved(): Promise<string> {
  const challenge = (await app.inject('/v1/auth/bot-challenge')).json<{
    challenge: string;
    salt: string;
  }>();
  const sha = (value: string) =>
    createHash('sha256').update(value).digest('hex');
  let number = 0;
  while (sha(`${challenge.salt}${number}`) !== challenge.challenge) number += 1;
  return Buffer.from(JSON.stringify({ ...challenge, number })).toString(
    'base64'
  );
}

/** The one address that spends its limit on purpose. */
const LIMITED_ADDRESS = ['10', '8', '8', '8'].join('.');

/** Every call comes from its own address, so the limit of one never spends the next one's. */
let caller = 0;

const call = (
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  options: {
    cookie?: string;
    key?: string | null;
    payload?: object;
    from?: string;
  } = {}
) =>
  app.inject({
    method,
    url,
    remoteAddress:
      options.from ?? `10.9.${Math.floor(++caller / 250)}.${caller % 250}`,
    payload: options.payload,
    headers: {
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      ...(options.key === null
        ? {}
        : { 'idempotency-key': options.key ?? 'k-1' }),
    },
  });

const EDIT = {
  rating: 5,
  title: 'Muy buena',
  body: 'Cumple lo que promete',
};
const GOOD = { orderItemId: 5, ...EDIT };

describe('GET /v1/catalog/products/:slug/reviews (public, FC 094 F1)', () => {
  it('answers the published reviews and the summary to anyone, with no session', async () => {
    const res = await call('GET', '/v1/catalog/products/tent/reviews');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      items: [{ id: 5, displayName: 'Ana F.', verified: true }],
      hasMore: false,
      summary: { averageRating: 5, reviewCount: 1 },
    });
  });

  it('takes one star and a cursor, and refuses what the list does not know', async () => {
    const cursor = encodeCursor({ t: NOW.toISOString(), i: 9 });
    expect(
      (
        await call(
          'GET',
          `/v1/catalog/products/tent/reviews?rating=5&limit=10&cursor=${cursor}`
        )
      ).statusCode
    ).toBe(200);
    for (const query of [
      'rating=6',
      'rating=0',
      'limit=51',
      'cursor=%25%25',
      'page=2',
    ]) {
      expect(
        (await call('GET', `/v1/catalog/products/tent/reviews?${query}`))
          .statusCode
      ).toBe(400);
    }
    expect(
      (await call('GET', '/v1/catalog/products/NOT_A_SLUG/reviews')).statusCode
    ).toBe(400);
  });

  it('answers 404 for a product that is not in the store', async () => {
    store.product = false;
    const res = await call('GET', '/v1/catalog/products/nope/reviews');
    expect(res.statusCode).toBe(404);
    expect(res.json().detail).toBe('PRODUCT_NOT_FOUND');
  });
});

describe('the account’s reviews (account:self, FC 094 F1)', () => {
  it('is closed to a visitor, for every verb', async () => {
    expect((await call('GET', '/v1/account/reviews')).statusCode).toBe(401);
    expect(
      (await call('POST', '/v1/account/reviews', { payload: GOOD })).statusCode
    ).toBe(401);
    expect(
      (await call('PATCH', '/v1/account/reviews/9', { payload: GOOD }))
        .statusCode
    ).toBe(401);
  });

  it('lists its reviews and the lines it may review', async () => {
    const res = await call('GET', '/v1/account/reviews', { cookie: BUYER });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      items: [{ id: 3, slug: 'tent', status: 'PENDING' }],
      eligible: [{ orderItemId: 11, orderNumber: 'YEK-2026-1', slug: 'lamp' }],
    });
  });

  it('writes a review once per key, with a spent challenge, and it waits for moderation', async () => {
    const payload = { ...GOOD, altcha: await solved() };
    const first = await call('POST', '/v1/account/reviews', {
      cookie: BUYER,
      payload,
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ id: 41, status: 'PENDING' });
    const again = await call('POST', '/v1/account/reviews', {
      cookie: BUYER,
      payload,
    });
    expect(again.statusCode).toBe(201);
    expect(again.json()).toEqual({ id: 41, status: 'PENDING' });
    expect(store.nonces).toBe(1);
    expect(store.writes).toHaveLength(1);
  });

  it('asks for the key, the right body and the anti-bot answer before writing anything', async () => {
    const send = (options: Parameters<typeof call>[2]) =>
      call('POST', '/v1/account/reviews', { cookie: BUYER, ...options });
    expect((await send({ payload: GOOD, key: null })).json().detail).toBe(
      'IDEMP_KEY_MISSING'
    );
    expect((await send({ payload: { ...GOOD, rating: 9 } })).statusCode).toBe(
      400
    );
    expect((await send({ payload: { ...GOOD, extra: true } })).statusCode).toBe(
      400
    );
    const noBot = await send({ payload: GOOD });
    expect([noBot.statusCode, noBot.json().detail]).toEqual([
      400,
      'BOT_CHALLENGE_REQUIRED',
    ]);
    expect(store.writes).toEqual([]);
  });

  it.each([
    [{ owner: 'someone-else' }, 404, 'REVIEW_ORDER_NOT_OWNED'],
    [{ status: 'SHIPPED' }, 409, 'REVIEW_ORDER_NOT_DELIVERED'],
    [{ refunded: 1 }, 409, 'REVIEW_LINE_REFUNDED'],
    [{ reviewed: 1 }, 409, 'REVIEW_PRODUCT_ALREADY_REVIEWED'],
  ])('refuses the line %j with %i %s', async (line, status, code) => {
    store.line = line;
    const res = await call('POST', '/v1/account/reviews', {
      cookie: BUYER,
      payload: { ...GOOD, altcha: await solved() },
    });
    expect([res.statusCode, res.json().detail]).toEqual([status, code]);
    expect(store.writes).toEqual([]);
  });

  it('refuses a text with a link, or of the wrong size, as a 400', async () => {
    const link = await call('POST', '/v1/account/reviews', {
      cookie: BUYER,
      payload: {
        ...GOOD,
        body: 'compra en www.sitio.example ahora mismo',
        altcha: await solved(),
      },
    });
    expect([link.statusCode, link.json().detail]).toEqual([
      400,
      'REVIEW_TEXT_NOT_PLAIN',
    ]);
    const short = await call('POST', '/v1/account/reviews', {
      cookie: BUYER,
      payload: { ...GOOD, title: 'ab', altcha: await solved() },
    });
    expect(short.json().detail).toBe('REVIEW_TEXT_LENGTH');
  });

  it('edits its own review and sends it back to moderation', async () => {
    const res = await call('PATCH', '/v1/account/reviews/9', {
      cookie: BUYER,
      payload: { rating: 3, title: 'Regular', body: 'Pensé que sería mejor' },
    });
    expect([res.statusCode, res.json()]).toEqual([
      200,
      { id: 9, status: 'PENDING' },
    ]);
  });

  it('refuses what is not editable, in the same words as the service', async () => {
    const patch = (id: string, payload: object = EDIT, key?: string | null) =>
      call('PATCH', `/v1/account/reviews/${id}`, {
        cookie: BUYER,
        payload,
        key,
      });
    store.review = null;
    expect((await patch('9')).json().detail).toBe('REVIEW_NOT_FOUND');
    store.review = { status: 'HIDDEN', created_at: NOW };
    expect((await patch('9')).json().detail).toBe('REVIEW_EDIT_NOT_ALLOWED');
    expect((await patch('abc')).statusCode).toBe(400);
    expect((await patch('9', { rating: 3 })).statusCode).toBe(400);
    expect((await patch('9', EDIT, null)).statusCode).toBe(400);
  });
});

describe('the limit of the writes of one address', () => {
  it('lets 10 writes a minute through and answers 429 to the next', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      const res = await call('PATCH', '/v1/account/reviews/9', {
        cookie: BUYER,
        payload: EDIT,
        key: `k-limit-${i}`,
        from: LIMITED_ADDRESS,
      });
      statuses.push(res.statusCode);
    }
    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe('the moderation queue (reviews:moderate, FC 094 F1)', () => {
  it('is closed to an account that is not a moderator, and to a visitor', async () => {
    expect((await call('GET', '/v1/admin/reviews')).statusCode).toBe(401);
    expect(
      (await call('GET', '/v1/admin/reviews', { cookie: BUYER })).statusCode
    ).toBe(403);
    expect(
      (
        await call('PATCH', '/v1/admin/reviews/9/moderate', {
          cookie: BUYER,
          payload: { action: 'APPROVE' },
        })
      ).statusCode
    ).toBe(403);
  });

  it('lists the queue by cursor, of one state or of all, and refuses what it does not know', async () => {
    const res = await call('GET', '/v1/admin/reviews?status=PENDING&limit=10', {
      cookie: MODERATOR,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      items: [{ id: 5, slug: 'tent', status: 'PENDING', rejectionCode: null }],
      hasMore: false,
    });
    expect(
      (await call('GET', '/v1/admin/reviews', { cookie: MODERATOR })).statusCode
    ).toBe(200);
    for (const query of ['status=DELETED', 'limit=99', 'rating=1']) {
      expect(
        (await call('GET', `/v1/admin/reviews?${query}`, { cookie: MODERATOR }))
          .statusCode
      ).toBe(400);
    }
  });

  it('searches the queue by any word a review shows, the state and the reason read in words (FC 105 F2)', async () => {
    const res = await call('GET', '/v1/admin/reviews?q=Spam&lang=es-MX', {
      cookie: MODERATOR,
    });
    expect(res.statusCode).toBe(200);
    expect(store.queue.slice(0, 12)).toEqual([
      null,
      null,
      ...Array.from({ length: 10 }, () => '%Spam%'),
    ]);
    expect(store.queue.slice(12, 14)).toEqual([[''], ['SPAM']]);
    await call('GET', '/v1/admin/reviews?q=hidden&lang=en', {
      cookie: MODERATOR,
    });
    expect(store.queue.slice(12, 14)).toEqual([['HIDDEN'], ['']]);
    await call('GET', '/v1/admin/reviews', { cookie: MODERATOR });
    expect(store.queue[2]).toBeNull();
    const long = await call('GET', `/v1/admin/reviews?q=${'x'.repeat(201)}`, {
      cookie: MODERATOR,
    });
    expect(long.statusCode).toBe(400);
    expect(long.body).not.toContain('xxxx');
  });

  it('applies a moderation once per key and says where the review stands', async () => {
    const moderate = (payload: object, key: string | null = 'k-1') =>
      call('PATCH', '/v1/admin/reviews/9/moderate', {
        cookie: MODERATOR,
        payload,
        key,
      });
    const approved = await moderate({ action: 'APPROVE' });
    expect([approved.statusCode, approved.json()]).toEqual([
      200,
      { id: 9, status: 'PUBLISHED' },
    ]);
    store.review = { status: 'PUBLISHED', created_at: NOW };
    const rejected = await moderate(
      { action: 'REJECT', rejectionCode: 'SPAM' },
      'k-2'
    );
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json().detail).toBe('REVIEW_INVALID_TRANSITION');
  });

  it('refuses a rejection without a code of the catalog, a missing review and a bad request', async () => {
    const moderate = (
      id: string,
      payload: object,
      key: string | null = 'k-3'
    ) =>
      call('PATCH', `/v1/admin/reviews/${id}/moderate`, {
        cookie: MODERATOR,
        payload,
        key,
      });
    const noReason = await moderate('9', { action: 'REJECT' });
    expect([noReason.statusCode, noReason.json().detail]).toEqual([
      400,
      'REVIEW_REASON_REQUIRED',
    ]);
    store.review = null;
    expect((await moderate('9', { action: 'APPROVE' }, 'k-4')).statusCode).toBe(
      404
    );
    expect((await moderate('abc', { action: 'APPROVE' })).statusCode).toBe(400);
    expect((await moderate('9', { action: 'DELETE' })).statusCode).toBe(400);
    expect((await moderate('9', { action: 'APPROVE' }, null)).statusCode).toBe(
      400
    );
  });
});

describe('POST /v1/admin/reviews/bulk-approve (reviews:moderate, FC 125 T1.3)', () => {
  const approve = (
    payload: object,
    options: { cookie?: string; key?: string | null } = {}
  ) =>
    call('POST', '/v1/admin/reviews/bulk-approve', {
      cookie: MODERATOR,
      key: 'k-bulk',
      payload,
      ...options,
    });

  it('is closed to a visitor and to an account that is not a moderator, with or without a key', async () => {
    for (const key of ['k-bulk', null]) {
      expect(
        (await approve({ ids: [3] }, { cookie: undefined, key })).statusCode
      ).toBe(401);
      expect(
        (await approve({ ids: [3] }, { cookie: BUYER, key })).statusCode
      ).toBe(403);
      expect(
        (await approve({ ids: [0] }, { cookie: BUYER, key })).statusCode
      ).toBe(403);
    }
    expect(store.writes).toEqual([]);
  });

  it('asks for the key before the batch, and takes 1 to 50 positive ids only', async () => {
    const noKey = await approve({ ids: [3] }, { key: null });
    expect([noKey.statusCode, noKey.json().detail]).toEqual([
      400,
      'IDEMP_KEY_MISSING',
    ]);
    expect((await approve({ ids: [] }, { key: null })).statusCode).toBe(400);
    const tooMany = Array.from({ length: 51 }, (_, i) => i + 1);
    for (const payload of [
      { ids: [] },
      { ids: tooMany },
      { ids: [0] },
      { ids: [-2] },
      { ids: [1.5] },
      { ids: ['3'] },
      { ids: [3], status: 'PUBLISHED' },
      {},
    ]) {
      const res = await approve(payload);
      expect([res.statusCode, res.json().detail]).toEqual([
        400,
        'INVALID_REQUEST',
      ]);
    }
    expect(store.writes).toEqual([]);
  });

  it('publishes the pending ones once per key, reports the rest, and answers the same on a replay', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => i + 1);
    const first = await approve({ ids: fifty });
    expect(first.statusCode).toBe(200);
    const answer = {
      approved: [3],
      skipped: [
        ...[1, 2].map((id) => ({ id, code: 'REVIEW_NOT_FOUND' })),
        { id: 4, code: 'REVIEW_INVALID_TRANSITION' },
        ...fifty.slice(4).map((id) => ({ id, code: 'REVIEW_NOT_FOUND' })),
      ],
    };
    expect(first.json()).toEqual(answer);
    expect(store.writes).toHaveLength(1);
    expect(store.writes[0].params.at(-1)).toEqual([3]);
    const replay = await approve({ ids: fifty });
    expect([replay.statusCode, replay.json()]).toEqual([200, answer]);
    expect(store.writes).toHaveLength(1);
    const reused = await approve({ ids: [3] });
    expect(reused.statusCode).toBe(409);
  });
});
