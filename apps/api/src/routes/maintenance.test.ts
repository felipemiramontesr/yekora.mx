/**
 * FC 099 F1 · T2.4: the maintenance window against the real tree of routes. Every write that
 * Fastify serves must be classified here or in the closed list of services/maintenance.ts, so a
 * new route cannot slip past the window unnoticed; during a window the blocked ones answer 503
 * `STORE_MAINTENANCE` with `Retry-After`, the exempt ones go on, a failed read lets everything
 * through, and the public status says nothing it should not.
 */
import { createHmac } from 'node:crypto';
import fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { ROUTE_CONTRACTS } from '../contract';
import { encryptTotpSecret } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';
import { createMaintenanceWatch } from '../services/maintenance';
import {
  BLOCKED_ADMIN_MUTATIONS,
  EXEMPT_MUTATIONS,
} from '../services/maintenanceGates';
import { registerMaintenanceRoutes } from './maintenance';

const NOW = new Date('2026-12-10T20:00:00Z');
const ENDS = new Date('2026-12-10T20:30:00Z');
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * The writes outside the panel that stop during a window. A new one must be added here (or to the
 * closed list of exemptions, with the FC that allows it) before this suite passes again.
 */
const BLOCKED_OUTSIDE_PANEL = new Set([
  'POST /v1/checkout',
  'POST /v1/auth/register',
  'PATCH /v1/account/profile',
  'POST /v1/account/password',
  'DELETE /v1/account/sessions',
  'DELETE /v1/account/sessions/:id',
  'DELETE /v1/account/devices',
  'DELETE /v1/account/devices/:id',
  'POST /v1/account/2fa/totp/setup',
  'POST /v1/account/2fa/totp/enable',
  'POST /v1/account/2fa/totp/disable',
  'POST /v1/account/2fa/backup-codes/regenerate',
  'PATCH /v1/account/privacy/preferences',
  'POST /v1/account/privacy/cancel-account',
  'PUT /v1/account/wishlist/:slug',
  'DELETE /v1/account/wishlist/:slug',
  'PUT /v1/account/stock-alerts/:slug',
  'DELETE /v1/account/stock-alerts/:slug',
  'POST /v1/account/reviews',
  'PATCH /v1/account/reviews/:id',
  'PUT /v1/account/fiscal-profile',
  'POST /v1/account/addresses',
  'PATCH /v1/account/addresses/:id',
  'DELETE /v1/account/addresses/:id',
  'POST /v1/account/payment-methods/setup',
  'DELETE /v1/account/payment-methods/:id',
  'POST /v1/account/forget-device',
  'POST /v1/orders/:order_number',
  'PUT /v1/orders/:order_number',
  'PATCH /v1/orders/:order_number',
  'DELETE /v1/orders/:order_number',
  'POST /v1/account/orders',
  'PUT /v1/account/orders',
  'PATCH /v1/account/orders',
  'DELETE /v1/account/orders',
  'POST /v1/account/orders/:order_number',
  'PUT /v1/account/orders/:order_number',
  'PATCH /v1/account/orders/:order_number',
  'DELETE /v1/account/orders/:order_number',
  'POST /v1/account/orders/:order_number/returns',
  'POST /v1/account/orders/:order_number/invoice-request',
]);

/** The row of a window that counts until ENDS. */
const OPEN_WINDOW = {
  active: 1,
  reason: 'Cambio de precios',
  public_message_es: 'Volvemos en media hora.',
  public_message_en: 'Back in half an hour.',
  started_at: NOW,
  ends_at: ENDS,
  source: 'panel',
  updated_by_name: 'Ana Admin',
  updated_at: NOW,
};

/** A database that answers only the window: on, off, or failing. */
function windowDb(state: 'on' | 'off' | 'failing') {
  const seen = { reads: 0 };
  const db: Db & Transactional = {
    async query<Row>(sql: string): Promise<Row[]> {
      if (sql.includes('FROM store_maintenance')) {
        seen.reads += 1;
        if (state === 'failing') throw new Error('connection lost');
        return (state === 'on' ? [OPEN_WINDOW] : []) as Row[];
      }
      return [];
    },
    ping: async () => undefined,
    transaction(work) {
      return work(this);
    },
    close: async () => undefined,
  };
  return { db, seen };
}

const appWith = (db: Db & Transactional) =>
  buildApp({
    config: loadConfig({
      DB_HOST: '127.0.0.1',
      DB_USER: 'root',
      DB_NAME: 'yekora_dev',
    }),
    db,
    rate: async () => null,
    logger: false,
    now: () => NOW,
  });

/** A concrete URL for a declared route. */
const urlOf = (path: string) =>
  path.replaceAll(/:[a-z_]+/g, 'x1').replace('*', 'x1');

let app: FastifyInstance;
let writes: { method: string; path: string; key: string }[];

beforeAll(async () => {
  app = await appWith(windowDb('on').db);
  await app.ready();
  writes = ROUTE_CONTRACTS.filter(
    (route) =>
      MUTATING.has(route.method) &&
      app.hasRoute({ method: route.method, url: route.path })
  ).map((route) => ({
    method: route.method,
    path: route.path,
    key: `${route.method} ${route.path}`,
  }));
}, 30_000);

afterAll(async () => {
  await app.close();
});

/** One request from its own address, so the per-IP limit never answers in place of the window. */
let address = 0;
const send = (method: string, path: string) => {
  address += 1;
  return app.inject({
    method: method as 'POST',
    url: urlOf(path),
    remoteAddress: `10.9.${Math.floor(address / 250)}.${address % 250}`,
    payload: {},
  });
};

describe('T2.4 · every write of the tree is classified (anti-drift)', () => {
  it('finds no write outside the closed list, the panel and the blocked list', () => {
    const unclassified = writes
      .map(({ key, path }) => ({ key, path }))
      .filter(
        ({ key, path }) =>
          !EXEMPT_MUTATIONS.has(key) &&
          !BLOCKED_OUTSIDE_PANEL.has(key) &&
          !path.startsWith('/v1/admin/')
      );
    expect(unclassified).toEqual([]);
  });

  it('keeps no stale entry: every listed route is served', () => {
    const served = new Set(writes.map(({ key }) => key));
    for (const key of [
      ...EXEMPT_MUTATIONS,
      ...BLOCKED_ADMIN_MUTATIONS,
      ...BLOCKED_OUTSIDE_PANEL,
    ]) {
      expect(served.has(key), key).toBe(true);
    }
  });
});

describe('T1.2 · a window stops the blocked writes and lets the rest go on', () => {
  it('answers 503 STORE_MAINTENANCE with Retry-After to every blocked write, the counter included', async () => {
    const blocked = writes.filter(
      ({ key }) =>
        BLOCKED_OUTSIDE_PANEL.has(key) || BLOCKED_ADMIN_MUTATIONS.has(key)
    );
    expect(blocked.map(({ key }) => key)).toEqual(
      expect.arrayContaining([
        'POST /v1/admin/pos/checkout',
        'POST /v1/admin/returns/pos',
        'POST /v1/checkout',
      ])
    );
    for (const { method, path, key } of blocked) {
      const res = await send(method, path);
      expect(res.statusCode, key).toBe(503);
      expect(res.headers['retry-after'], key).toBe('1800');
      expect(res.json(), key).toEqual({
        type: 'about:blank',
        title: 'The store is under maintenance',
        status: 503,
        detail: 'STORE_MAINTENANCE',
        endsAt: ENDS.toISOString(),
        messageEs: 'Volvemos en media hora.',
        messageEn: 'Back in half an hour.',
      });
    }
  });

  it('lets the webhooks, the sign-in, the panel, the till and the exempt writes reach their own handler', async () => {
    const exempt = writes.filter(
      ({ key, path }) =>
        EXEMPT_MUTATIONS.has(key) ||
        (path.startsWith('/v1/admin/') && !BLOCKED_ADMIN_MUTATIONS.has(key))
    );
    expect(exempt.map(({ key }) => key)).toEqual(
      expect.arrayContaining([
        'POST /v1/webhooks/stripe',
        'POST /v1/webhooks/mercadopago',
        'POST /v1/auth/login',
        'POST /v1/admin/pos/shifts/open',
        'POST /v1/admin/pos/shifts/movements',
        'POST /v1/admin/pos/shifts/:id/close',
        // FC 100 O1: an invitation to the staff can be resent during a window.
        'POST /v1/admin/users/:id/resend-invite',
        'POST /v1/cart/quote',
      ])
    );
    for (const { method, path, key } of exempt) {
      const res = await send(method, path);
      expect(res.headers['retry-after'], key).toBeUndefined();
      expect(res.body, key).not.toContain('STORE_MAINTENANCE');
    }
  });

  it('never stops a read', async () => {
    const res = await app.inject({ url: '/v1/exchange-rate' });
    expect(res.body).not.toContain('STORE_MAINTENANCE');
  });
});

describe('T1.2 · fail-open and a cache of at most five seconds', () => {
  it('lets a blocked write through when the window cannot be read', async () => {
    const { db, seen } = windowDb('failing');
    const failing = await appWith(db);
    const res = await failing.inject({
      method: 'POST',
      url: '/v1/checkout',
      payload: {},
    });
    await failing.close();
    expect(seen.reads).toBe(1);
    expect(res.body).not.toContain('STORE_MAINTENANCE');
  });

  it('reads the window once while its cache is fresh, and again after five seconds', async () => {
    const { db, seen } = windowDb('on');
    let clock = NOW.getTime();
    const watch = createMaintenanceWatch(db, () => new Date(clock));
    await watch.current();
    clock += 4_999;
    await watch.current();
    expect(seen.reads).toBe(1);
    clock += 1;
    await watch.current();
    expect(seen.reads).toBe(2);
    watch.invalidate();
    await watch.current();
    expect(seen.reads).toBe(3);
  });

  it('reads again when the clock goes back, and tells who listens about a failed read', async () => {
    const { db, seen } = windowDb('failing');
    let clock = NOW.getTime();
    const errors: unknown[] = [];
    const watch = createMaintenanceWatch(
      db,
      () => new Date(clock),
      (error) => errors.push(error)
    );
    await expect(watch.current()).resolves.toMatchObject({ active: false });
    clock -= 1_000;
    await watch.current();
    expect(seen.reads).toBe(2);
    expect(errors).toHaveLength(2);
    const silent = createMaintenanceWatch(db, () => NOW);
    await expect(silent.current()).resolves.toMatchObject({ active: false });
  });
});

describe('GET /v1/status (T2.4)', () => {
  it('tells a visitor the window, its end and its message, never the reason, a name or the payments mode', async () => {
    const res = await app.inject({ url: '/v1/status' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({
      maintenance: {
        active: true,
        endsAt: ENDS.toISOString(),
        message: {
          es: 'Volvemos en media hora.',
          en: 'Back in half an hour.',
        },
      },
    });
    expect(res.body).not.toMatch(/Cambio de precios|Ana Admin|sandbox|live/);
  });

  it('says the store is open, with no end and no message, when there is no window', async () => {
    const open = await appWith(windowDb('off').db);
    const res = await open.inject({ url: '/v1/status' });
    await open.close();
    expect(res.json()).toEqual({
      maintenance: { active: false, endsAt: null, message: { es: '', en: '' } },
    });
  });
});

// The routes of the window alone, with the session the guard would have set.
const SECRET = Buffer.from('12345678901234567890');
const KEY = Buffer.alloc(32, 7);
const OWNER = 'a0000000-0000-4000-8000-000000000001';
const TOKEN = 'd'.repeat(40);

/** The 6-digit code of the authenticator for a moment (RFC 6238). */
function code(at: Date): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at.getTime() / 30_000)));
  const mac = createHmac('sha1', SECRET).update(counter).digest();
  const offset = mac.readUInt8(mac.length - 1) & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(
    6,
    '0'
  );
}

/** A store_maintenance in memory, with the audit, the outbox and the second factor. */
function memory() {
  const state = {
    row: null as null | Record<string, unknown>,
    audit: [] as string[],
    outbox: [] as string[],
    stretched: 0,
  };
  const db: Db & Transactional = {
    async query<Row>(sql: string, p: unknown[] = []): Promise<Row[]> {
      if (sql.startsWith('SELECT m.active')) {
        return (state.row ? [state.row] : []) as Row[];
      }
      if (sql.startsWith('INSERT INTO store_maintenance')) {
        state.row = {
          active: 1,
          reason: p[0],
          public_message_es: p[1],
          public_message_en: p[2],
          started_at: p[3],
          ends_at: p[4],
          source: p[6],
          updated_by_name: p[5] === null ? null : 'Dueño',
          updated_at: p[3],
        };
        return [];
      }
      if (sql.startsWith('UPDATE store_maintenance SET active = 0')) {
        Object.assign(state.row ?? {}, { active: 0, source: p[1] });
        return [];
      }
      if (sql.startsWith('UPDATE orders SET expires_at')) {
        state.stretched += 1;
        return [];
      }
      if (sql.startsWith('SELECT totp_secret_encrypted')) {
        return [
          {
            totp_secret_encrypted: encryptTotpSecret(KEY, OWNER, SECRET),
            is_totp_enabled: 1,
          },
        ] as Row[];
      }
      if (sql.startsWith('SELECT DISTINCT u.id')) {
        return [{ id: OWNER }, { id: 'admin-id' }] as Row[];
      }
      if (sql.startsWith('INSERT INTO audit_log')) {
        state.audit.push(p[1] as string);
        return [];
      }
      if (sql.startsWith('INSERT INTO outbox_events')) {
        state.outbox.push(p[0] as string);
        return [];
      }
      return [];
    },
    ping: async () => undefined,
    transaction(work) {
      return work(this);
    },
    close: async () => undefined,
  };
  return { db, state };
}

// A cold Fastify under the load of the full suite may take a few seconds to start.
describe('the routes of the window (T1.1, T1.3)', { timeout: 30_000 }, () => {
  const routes = async (
    options: { auth?: boolean; deployToken?: string | null } = {}
  ) => {
    const world = memory();
    const server = fastify();
    const warnings: unknown[] = [];
    server.decorateRequest('user', null);
    server.decorateRequest('outboxQueued', false);
    server.addHook('onRequest', async (request) => {
      request.log.warn = ((entry: unknown) => {
        warnings.push(entry);
      }) as never;
    });
    server.addHook('preHandler', async (request) => {
      request.user = { userId: OWNER, roles: ['owner'] } as never;
    });
    const watch = createMaintenanceWatch(world.db, () => NOW);
    registerMaintenanceRoutes(server, {
      db: world.db,
      now: () => NOW,
      auth:
        options.auth === false
          ? null
          : ({ secret: KEY, totpKey: KEY } as never),
      deployToken:
        options.deployToken === undefined ? TOKEN : options.deployToken,
      watch,
    });
    await server.ready();
    return { server, warnings, ...world };
  };
  const enableBody = {
    reason: 'Cambio de precios',
    publicMessageEs: 'Volvemos pronto.',
    publicMessageEn: 'Back soon.',
    durationMinutes: 30,
  };
  const post = (
    server: FastifyInstance,
    url: string,
    payload: object,
    headers: Record<string, string> = {}
  ) => server.inject({ method: 'POST', url, payload, headers });

  it('opens a window with the code, stretches the reservations, audits it and mails the owner and the administrators', async () => {
    const { server, state } = await routes();
    const res = await post(
      server,
      '/v1/admin/maintenance/enable',
      { ...enableBody, totpCode: code(NOW) },
      { 'idempotency-key': 'k-1' }
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      active: true,
      source: 'panel',
      endsAt: ENDS.toISOString(),
      updatedBy: 'Dueño',
    });
    expect(state.stretched).toBe(1);
    expect(state.audit).toContain('MAINTENANCE_ENABLED');
    expect(state.outbox).toEqual([
      'MAINTENANCE_ENABLED',
      'MAINTENANCE_ENABLED',
    ]);
    const read = await server.inject({ url: '/v1/admin/maintenance' });
    expect(read.json()).toMatchObject({
      active: true,
      reason: 'Cambio de precios',
    });
    const status = await server.inject({ url: '/v1/status' });
    expect(status.json()).toMatchObject({ maintenance: { active: true } });
  });

  it('closes the window with the code, audited and mailed', async () => {
    const { server, state } = await routes();
    await post(
      server,
      '/v1/admin/maintenance/enable',
      { ...enableBody, totpCode: code(NOW) },
      { 'idempotency-key': 'k-1' }
    );
    const res = await post(
      server,
      '/v1/admin/maintenance/disable',
      { totpCode: code(NOW) },
      { 'idempotency-key': 'k-2' }
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ active: false });
    expect(state.audit).toContain('MAINTENANCE_DISABLED');
    expect(state.outbox).toContain('MAINTENANCE_DISABLED');
  });

  it('judges the code before the window: 403 MAINT_TOTP_FAILED, then 400 MAINT_WINDOW_INVALID', async () => {
    const { server, state } = await routes();
    const wrongCode = await post(
      server,
      '/v1/admin/maintenance/enable',
      { ...enableBody, durationMinutes: 999, totpCode: '000000' },
      { 'idempotency-key': 'k-1' }
    );
    expect(wrongCode.statusCode).toBe(403);
    expect(wrongCode.json()).toMatchObject({ detail: 'MAINT_TOTP_FAILED' });
    const noCode = await post(
      server,
      '/v1/admin/maintenance/disable',
      {},
      { 'idempotency-key': 'k-2' }
    );
    expect(noCode.json()).toMatchObject({ detail: 'MAINT_TOTP_FAILED' });
    const longWindow = await post(
      server,
      '/v1/admin/maintenance/enable',
      { ...enableBody, durationMinutes: 241, totpCode: code(NOW) },
      { 'idempotency-key': 'k-3' }
    );
    expect(longWindow.statusCode).toBe(400);
    expect(longWindow.json()).toMatchObject({ detail: 'MAINT_WINDOW_INVALID' });
    expect(state.row).toBeNull();
    expect(state.audit).toEqual([
      'MAINTENANCE_TOGGLE_REFUSED',
      'MAINTENANCE_TOGGLE_REFUSED',
      'MAINTENANCE_TOGGLE_REFUSED',
    ]);
  });

  it('asks for the Idempotency-Key, and answers 503 without identity secrets', async () => {
    const { server } = await routes();
    const noKey = await post(server, '/v1/admin/maintenance/enable', {
      ...enableBody,
      totpCode: code(NOW),
    });
    expect(noKey.json()).toMatchObject({ detail: 'IDEMP_KEY_MISSING' });
    const without = await routes({ auth: false });
    const down = await post(
      without.server,
      '/v1/admin/maintenance/disable',
      { totpCode: code(NOW) },
      { 'idempotency-key': 'k-1' }
    );
    expect(down.statusCode).toBe(503);
  });

  it('T1.3 · answers 401 DEPLOY_TOKEN_INVALID to a wrong token and to a missing one, which it logs', async () => {
    const { server, warnings } = await routes();
    for (const authorization of [undefined, 'Bearer nope', `Basic ${TOKEN}`]) {
      const res = await post(
        server,
        '/v1/internal/maintenance/deploy-start',
        {},
        authorization ? { authorization } : {}
      );
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ detail: 'DEPLOY_TOKEN_INVALID' });
    }
    expect(warnings).toEqual([]);
    const missing = await routes({ deployToken: null });
    const res = await post(
      missing.server,
      '/v1/internal/maintenance/deploy-end',
      {},
      { authorization: `Bearer ${TOKEN}` }
    );
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ detail: 'DEPLOY_TOKEN_INVALID' });
    expect(missing.warnings).toEqual([
      { event: 'maintenance.deploy_token_missing' },
    ]);
  });

  it('T1.3 · opens and closes the deploy window of 15 minutes, and keeps a window of the panel', async () => {
    const { server, state } = await routes();
    const auth = { authorization: `Bearer ${TOKEN}` };
    const started = await post(
      server,
      '/v1/internal/maintenance/deploy-start',
      {},
      auth
    );
    expect(started.json()).toEqual({
      code: 'DEPLOY_MAINT_APPLIED',
      endsAt: '2026-12-10T20:15:00.000Z',
    });
    expect(state.row).toMatchObject({
      source: 'deploy',
      updated_by_name: null,
    });
    const ended = await post(
      server,
      '/v1/internal/maintenance/deploy-end',
      {},
      auth
    );
    expect(ended.json()).toEqual({
      code: 'DEPLOY_MAINT_APPLIED',
      endsAt: null,
    });
    await post(
      server,
      '/v1/admin/maintenance/enable',
      { ...enableBody, totpCode: code(NOW) },
      { 'idempotency-key': 'k-1' }
    );
    const kept = await post(
      server,
      '/v1/internal/maintenance/deploy-start',
      {},
      auth
    );
    expect(kept.json()).toEqual({
      code: 'MANUAL_MAINTENANCE_PRESERVED',
      endsAt: ENDS.toISOString(),
    });
    const notClosed = await post(
      server,
      '/v1/internal/maintenance/deploy-end',
      {},
      auth
    );
    expect(notClosed.json()).toMatchObject({
      code: 'MANUAL_MAINTENANCE_PRESERVED',
    });
    expect(state.row).toMatchObject({ active: 1, source: 'panel' });
    expect(state.audit).toEqual(
      expect.arrayContaining([
        'MAINTENANCE_DEPLOY_STARTED',
        'MAINTENANCE_DEPLOY_ENDED',
      ])
    );
  });
});
