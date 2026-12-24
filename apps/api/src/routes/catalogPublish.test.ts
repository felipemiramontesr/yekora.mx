/**
 * FC 029 F2c evidence (T2.5): «Publicar cambios» dispatches deploy.yml on main with the
 * fine-grained token, once per Idempotency-Key, with its audit entry; it is closed without the
 * token and never stores a failed dispatch. FC 107 T2.3: with the GitHub App it publishes the
 * catalog snapshot first, and a snapshot GitHub did not take is the same 502.
 */
import type { FastifyInstance } from 'fastify';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { ROUTE_CONTRACTS } from '../contract';
import { tokenHash } from '../services/authCrypto';
import type { AutoPublish } from '../services/autoPublish';
import type { CatalogSync } from '../services/catalogSnapshot';
import type { Db, Transactional } from '../services/db';

const KEY = Buffer.alloc(32, 7).toString('base64');
const EDITOR = 'f0000000-0000-4000-8000-000000000001';
const SESSION = `__Host-yekora_session=${'e'.repeat(43)}`;
const NOW = new Date('2026-11-07T19:30:00Z');

const keys = new Map<string, Record<string, unknown>>();
const audit: unknown[][] = [];

const db: Db & Transactional = {
  async query<Row>(text: string, p: readonly unknown[] = []) {
    if (text.startsWith('SELECT s.id, s.user_id'))
      return (
        p[0] === tokenHash('e'.repeat(43))
          ? [
              {
                id: p[0],
                user_id: EDITOR,
                email: 'x@example.test',
                full_name: 'X',
              },
            ]
          : []
      ) as Row[];
    if (text.startsWith('SELECT ur.role_id'))
      return [
        { role_id: 'staff_catalog', permission_id: 'catalog:write' },
      ] as Row[];
    if (text.startsWith('SELECT is_totp_enabled'))
      return [{ is_totp_enabled: 1 }] as Row[];
    if (text.startsWith('SELECT route, request_hash')) {
      const row = keys.get(p[0] as string);
      return (row ? [row] : []) as Row[];
    }
    if (text.startsWith('INSERT INTO idempotency_keys')) {
      keys.set(p[0] as string, {
        route: p[2],
        request_hash: p[3],
        response_status: p[4],
        response_body: p[6],
        expires_at: p[7],
      });
    }
    if (text.startsWith('INSERT INTO audit_log')) audit.push([...p]);
    if (text.startsWith('SELECT COUNT(*) AS pending_count'))
      return [
        { pending_count: 2, oldest_pending_at: '2026-11-07T19:00:00Z' },
      ] as Row[];
    return [] as Row[];
  },
  ping: async () => undefined,
  transaction(work) {
    return work(this);
  },
  close: async () => undefined,
};

/** The app with or without the GitHub token, or with the GitHub App's sync. */
async function build(
  token?: string,
  catalogSync?: CatalogSync,
  autoPublish?: AutoPublish
) {
  const app = await buildApp({
    config: loadConfig({
      DB_HOST: '127.0.0.1',
      DB_USER: 'root',
      DB_NAME: 'yekora_dev',
      AUTH_SECRET: KEY,
      TOTP_ENCRYPTION_KEY: KEY,
      ...(token && {
        GITHUB_PUBLISH_TOKEN: token,
        GITHUB_REPOSITORY: 'owner/repo',
      }),
    }),
    catalogSync,
    autoPublish,
    db,
    rate: async () => null,
    logger: false,
    now: () => NOW,
  });
  await app.ready();
  return app;
}

let withToken: FastifyInstance;
let withoutToken: FastifyInstance;
const github = vi.fn<typeof fetch>();

// Pay Fastify's cold start once; each test then gets fresh apps, so the publish rate limit
// (3 per 10 minutes and address) of one test never reaches the next.
beforeAll(async () => {
  await (await build()).close();
}, 30_000);

afterEach(async () => {
  await withToken.close();
  await withoutToken.close();
});

beforeEach(async () => {
  withToken = await build('github_pat_x');
  withoutToken = await build();
  keys.clear();
  audit.length = 0;
  github.mockReset();
  github.mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', github);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const publish = (app: FastifyInstance, key: string | null = 'pub-1') =>
  app.inject({
    method: 'POST',
    url: '/v1/admin/catalog/publish',
    headers: { cookie: SESSION, ...(key ? { 'idempotency-key': key } : {}) },
  });

describe('POST /v1/admin/catalog/publish (FC 029 T2.5)', () => {
  it('dispatches deploy.yml on main and answers 202, with its audit entry', async () => {
    const res = await publish(withToken);
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({
      code: 'CAT_PUBLISH_REQUESTED',
      workflow: 'deploy.yml',
      ref: 'main',
      requestedAt: NOW.toISOString(),
    });
    const contract = ROUTE_CONTRACTS.find(
      (r) => r.path === '/v1/admin/catalog/publish'
    );
    expect(contract?.responses[202].safeParse(res.json()).success).toBe(true);
    expect(github).toHaveBeenCalledOnce();
    expect(String(github.mock.calls[0][0])).toBe(
      'https://api.github.com/repos/owner/repo/actions/workflows/deploy.yml/dispatches'
    );
    expect(github.mock.calls[0][1]?.headers).toMatchObject({
      Authorization: 'Bearer github_pat_x',
    });
    expect(audit.filter((row) => row[2] === 'publish')).toHaveLength(1);
  });

  it('T2.3d: a repeated key replays the answer without a second dispatch', async () => {
    await publish(withToken);
    const again = await publish(withToken);
    expect(again.statusCode).toBe(202);
    expect(again.headers['idempotency-status']).toBe('IDEMP_REPLAY_SUCCESS');
    expect(github).toHaveBeenCalledOnce();
  });

  it('answers 502 CAT_PUBLISH_FAILED when GitHub does not queue the run, and lets the key retry', async () => {
    github.mockResolvedValueOnce(new Response('{}', { status: 403 }));
    const failed = await publish(withToken);
    expect(failed.statusCode).toBe(502);
    expect(failed.json()).toMatchObject({ detail: 'CAT_PUBLISH_FAILED' });
    expect(keys.size).toBe(0);
    const retried = await publish(withToken);
    expect(retried.statusCode).toBe(202);
  });

  it('stays closed without the token (503) and never calls GitHub', async () => {
    const res = await publish(withoutToken);
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ detail: 'CAT_PUBLISH_UNAVAILABLE' });
    expect(github).not.toHaveBeenCalled();
  });

  it('stays closed (503) with the legacy token but no GITHUB_REPOSITORY (FC 107)', async () => {
    const app = await buildApp({
      config: loadConfig({
        DB_HOST: '127.0.0.1',
        DB_USER: 'root',
        DB_NAME: 'yekora_dev',
        AUTH_SECRET: KEY,
        TOTP_ENCRYPTION_KEY: KEY,
        GITHUB_PUBLISH_TOKEN: 'github_pat_x',
      }),
      db,
      rate: async () => null,
      logger: false,
      now: () => NOW,
    });
    const res = await publish(app);
    await app.close();
    expect(res.json()).toMatchObject({ detail: 'CAT_PUBLISH_UNAVAILABLE' });
    expect(github).not.toHaveBeenCalled();
  });

  it('T1.3: asks for the Idempotency-Key first', async () => {
    const res = await publish(withToken, null);
    expect(res.json()).toMatchObject({ detail: 'IDEMP_KEY_MISSING' });
    expect(github).not.toHaveBeenCalled();
  });

  it('cuts a burst: a fourth publication within 10 minutes is a 429', async () => {
    for (const key of ['b-1', 'b-2', 'b-3']) {
      expect((await publish(withToken, key)).statusCode).toBe(202);
    }
    expect((await publish(withToken, 'b-4')).statusCode).toBe(429);
    expect(github).toHaveBeenCalledTimes(3);
  });
});

describe('POST /v1/admin/catalog/publish · with the GitHub App (FC 107 T2.3)', () => {
  const order: string[] = [];
  const CAPTURED = new Date('2026-11-07T19:29:58.500Z');
  const HASH = 'a'.repeat(64);
  const sync = (
    snapshot: Awaited<ReturnType<CatalogSync['syncSnapshot']>>['outcome']
  ): CatalogSync => ({
    token: async () => 'ghs_app',
    repository: 'owner/app-repo',
    syncSnapshot: async () => {
      order.push('snapshot');
      return {
        outcome: snapshot,
        capturedAt: CAPTURED,
        catalogSha256: HASH,
      };
    },
    startup: async () => ({
      snapshot: 'SNAPSHOT_PUSHED',
      status: 'STATUS_POST_SUCCESS',
      catalogSha256: HASH,
    }),
  });

  beforeEach(() => {
    order.length = 0;
    github.mockImplementation(async () => {
      order.push('dispatch');
      return new Response(null, { status: 204 });
    });
  });

  it('publishes the snapshot on catalog-data before it dispatches, with the App token', async () => {
    const app = await build(undefined, sync('SNAPSHOT_PUSHED'));
    const res = await publish(app, 'app-1');
    await app.close();
    expect(res.statusCode).toBe(202);
    expect(order).toEqual(['snapshot', 'dispatch']);
    // FC 116: the run may take the fast lane, and the trail keeps when the catalog was read; the
    // answer keeps its shape.
    expect(JSON.parse(String(github.mock.calls[0][1]?.body))).toEqual({
      ref: 'main',
      inputs: { catalog_only: 'true' },
    });
    const [entry] = audit.filter((row) => row[2] === 'publish');
    expect(JSON.parse(String(entry[5]))).toEqual({
      workflow: 'deploy.yml',
      ref: 'main',
      requestedAt: NOW.toISOString(),
      snapshotCapturedAt: CAPTURED.toISOString(),
    });
    expect(res.json()).not.toHaveProperty('snapshotCapturedAt');
    expect(String(github.mock.calls[0][0])).toContain('/repos/owner/app-repo/');
    expect(github.mock.calls[0][1]?.headers).toMatchObject({
      Authorization: 'Bearer ghs_app',
    });
  });

  it('answers 502 CAT_PUBLISH_FAILED, and dispatches nothing, when GitHub did not take the snapshot', async () => {
    const app = await build(undefined, sync('SNAPSHOT_PUSH_FAILED'));
    const res = await publish(app, 'app-2');
    await app.close();
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ detail: 'CAT_PUBLISH_FAILED' });
    expect(order).toEqual(['snapshot']);
    expect(keys.size).toBe(0);
  });

  it('tells the automatic publication what it sent, once, and not what failed (FC 130 T2.7)', async () => {
    const recordManualDispatch = vi.fn(async () => undefined);
    const auto = { recordManualDispatch } as unknown as AutoPublish;
    const app = await build(undefined, sync('SNAPSHOT_PUSHED'), auto);
    github.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    expect((await publish(app, 'app-3')).statusCode).toBe(502);
    expect(recordManualDispatch).not.toHaveBeenCalled();
    expect((await publish(app, 'app-3')).statusCode).toBe(202);
    const replayed = await publish(app, 'app-3');
    await app.close();
    expect(replayed.headers['idempotency-status']).toBe('IDEMP_REPLAY_SUCCESS');
    expect(recordManualDispatch.mock.calls).toEqual([
      [
        {
          snapshotCapturedAt: CAPTURED,
          catalogSha256: HASH,
          dispatchedAt: NOW,
        },
      ],
    ]);
  });
});

describe('GET /v1/admin/catalog/publish/status (FC 116 T2.2)', () => {
  const status = (app: FastifyInstance, cookie: string | null = SESSION) =>
    app.inject({
      method: 'GET',
      url: '/v1/admin/catalog/publish/status',
      headers: cookie === null ? {} : { cookie },
    });

  it('is a 200 in its contract, also without a way to GitHub', async () => {
    const res = await status(withoutToken);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      state: 'unavailable',
      pendingCount: 2,
      failureReason: null,
    });
    const contract = ROUTE_CONTRACTS.find(
      (r) => r.path === '/v1/admin/catalog/publish/status'
    );
    expect(contract?.responses[200].safeParse(res.json()).success).toBe(true);
    expect(github).not.toHaveBeenCalled();
  });

  it('is closed without a session', async () => {
    expect((await status(withToken, null)).statusCode).toBe(401);
  });

  it('asks GitHub again after a publication, whatever it remembered', async () => {
    github.mockImplementation(async (_url, init) =>
      init?.method === 'POST'
        ? new Response(null, { status: 204 })
        : new Response('{}', { status: 500 })
    );
    expect((await status(withToken)).json()).toMatchObject({
      failureReason: 'github_unreachable',
    });
    await status(withToken);
    expect(github).toHaveBeenCalledTimes(1);
    await publish(withToken);
    await status(withToken);
    expect(github).toHaveBeenCalledTimes(3);
  });
});
