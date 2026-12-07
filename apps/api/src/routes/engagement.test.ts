/**
 * FC 093 F1 evidence: the wishlist and the stock alerts behind their guard, written once per
 * Idempotency-Key, listed by their holder, refused by name (unknown product, product with units,
 * full list) and closed to a visitor.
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

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-12-07T18:00:00Z');
const ANA = 'f0000000-0000-4000-8000-000000000009';
const COOKIE = `__Host-yekora_session=${'a'.repeat(43)}`;

const store = {
  keys: new Map<string, Record<string, unknown>>(),
  /** The product the slug names: its stock, or null when it does not exist. */
  stock: 0 as number | null,
  counts: { wishlist: 0, alerts: 0, present: 0 },
  writes: [] as { text: string; params: readonly unknown[] }[],
};

const HANDLERS: [string, (params: readonly unknown[]) => unknown][] = [
  [
    'SELECT s.id, s.user_id',
    (p) =>
      p[0] === tokenHash('a'.repeat(43))
        ? [{ id: p[0], user_id: ANA, email: 'ana@example.test' }]
        : [],
  ],
  [
    'SELECT ur.role_id',
    () => [{ role_id: 'customer', permission_id: 'account:self' }],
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
    'SELECT id, stock FROM products',
    () => (store.stock === null ? [] : [{ id: 7, stock: store.stock }]),
  ],
  ['SELECT (SELECT COUNT(*)', () => [store.counts]],
  ['SELECT p.slug, w.created_at', () => [{ slug: 'tent-2p', created_at: NOW }]],
  ['SELECT p.slug, a.created_at', () => [{ slug: 'lamp-1', created_at: NOW }]],
];

const db: Db & Transactional = {
  async query<Row>(text: string, params: readonly unknown[] = []) {
    if (/^(INSERT (IGNORE )?INTO (wishlist|stock)|DELETE)/.test(text)) {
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
  store.stock = 0;
  store.counts = { wishlist: 0, alerts: 0, present: 0 };
  store.writes = [];
});

const call = (
  method: 'GET' | 'PUT' | 'DELETE',
  url: string,
  key: string | null = 'k-1',
  cookie = COOKIE
) =>
  app.inject({
    method,
    url,
    headers: {
      cookie,
      ...(key === null ? {} : { 'idempotency-key': key }),
    },
  });

describe.each([
  ['/v1/account/wishlist', 'tent-2p', 'wishlist_items'],
  ['/v1/account/stock-alerts', 'lamp-1', 'stock_alerts'],
])('%s (FC 093 F1)', (path, listed, table) => {
  it('is closed to a visitor, for every verb', async () => {
    for (const method of ['GET', 'PUT', 'DELETE'] as const) {
      const url = method === 'GET' ? path : `${path}/tent-2p`;
      expect((await call(method, url, 'k-1', '')).statusCode).toBe(401);
    }
  });

  it('lists what the holder saved', async () => {
    const answer = await call('GET', path);
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toEqual({
      items: [{ slug: listed, addedAt: NOW.toISOString() }],
    });
  });

  it('adds once per key and replays the same answer', async () => {
    const first = await call('PUT', `${path}/tent-2p`);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ saved: true });
    expect(store.writes[0].text).toContain(table);
    expect(store.writes[0].params).toEqual([ANA, 7]);
    const again = await call('PUT', `${path}/tent-2p`);
    expect(again.headers['idempotency-status']).toBe('IDEMP_REPLAY_SUCCESS');
    expect(store.writes).toHaveLength(1);
  });

  it('refuses a write with no Idempotency-Key, and a slug that is not one', async () => {
    const keyless = await call('PUT', `${path}/tent-2p`, null);
    expect(keyless.statusCode).toBe(400);
    for (const method of ['PUT', 'DELETE'] as const) {
      const bad = await call(method, `${path}/Not_A_Slug`);
      expect(bad.statusCode).toBe(400);
      expect(bad.json().detail).toBe('INVALID_REQUEST');
    }
    expect((await call('DELETE', `${path}/tent-2p`, null)).statusCode).toBe(
      400
    );
  });

  it('answers 404 for a product that does not exist', async () => {
    store.stock = null;
    const answer = await call('PUT', `${path}/ghost`);
    expect(answer.statusCode).toBe(404);
    expect(answer.json().detail).toBe('PRODUCT_NOT_FOUND');
  });

  it('answers 409 when the list is full', async () => {
    store.counts = { wishlist: 100, alerts: 50, present: 0 };
    const answer = await call('PUT', `${path}/tent-2p`);
    expect(answer.statusCode).toBe(409);
    expect(answer.json().detail).toBe('ENGAGEMENT_CAP_REACHED');
  });

  it('removes a product, and answers 204 even when it was not there', async () => {
    const answer = await call('DELETE', `${path}/tent-2p`);
    expect(answer.statusCode).toBe(204);
    expect(store.writes[0].params).toEqual([ANA, 'tent-2p']);
  });
});

describe('what only an alert can be asked on', () => {
  it('refuses an alert for a product that still has units, and not a wishlist', async () => {
    store.stock = 5;
    const alert = await call('PUT', '/v1/account/stock-alerts/tent-2p');
    expect(alert.statusCode).toBe(409);
    expect(alert.json().detail).toBe('ENGAGEMENT_PRODUCT_INELIGIBLE');
    const saved = await call('PUT', '/v1/account/wishlist/tent-2p');
    expect(saved.statusCode).toBe(200);
  });
});
