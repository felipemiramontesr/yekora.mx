/**
 * FC 102 F0 evidence of the mail panel's API (T2.1): `GET /v1/admin/mail/templates` behind
 * `mail:templates` and the second factor. It lists the 25 kinds × 2 languages with their rules,
 * words and preview, and writes nothing.
 *
 * The database is an in-memory table of handlers keyed by the start of each statement, so the real
 * guard, route and services run unchanged.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mailTemplateListSchema } from '../../../../lib/account/mailTemplateTypes';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { tokenHash } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-12-13T18:00:00Z');
const ADMIN = 'f1020000-0000-4000-8000-0000000000a1';
const SELLER = 'f1020000-0000-4000-8000-0000000000a2';
const NO_TOTP = 'f1020000-0000-4000-8000-0000000000a3';
const session = (letter: string) =>
  `__Host-yekora_session=${letter.repeat(43)}`;

const TOKENS = new Map([
  [tokenHash('a'.repeat(43)), ADMIN],
  [tokenHash('s'.repeat(43)), SELLER],
  [tokenHash('n'.repeat(43)), NO_TOTP],
]);
const GRANTS: Record<string, { role: string; permissions: string[] }> = {
  [ADMIN]: { role: 'admin', permissions: ['users:manage', 'mail:templates'] },
  [SELLER]: { role: 'staff_orders', permissions: ['orders:read'] },
  [NO_TOTP]: { role: 'admin', permissions: ['mail:templates'] },
};

const store = {
  templates: [] as Record<string, unknown>[],
  sql: [] as string[],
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
      GRANTS[p[0] as string].permissions.map((permission) => ({
        role_id: GRANTS[p[0] as string].role,
        permission_id: permission,
      })),
  ],
  [
    'SELECT is_totp_enabled',
    (p) => [{ is_totp_enabled: p[0] === NO_TOTP ? 0 : 1 }],
  ],
  ['SELECT t.event_type', () => store.templates],
];

const db: Db & Transactional = {
  async query<Row>(text: string, params: readonly unknown[] = []) {
    store.sql.push(text);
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
  store.templates = [];
  store.sql.length = 0;
});

let caller = 0;

const list = (cookie?: string) =>
  app.inject({
    method: 'GET',
    url: '/v1/admin/mail/templates',
    remoteAddress: `10.9.${Math.floor(++caller / 250)}.${caller % 250}`,
    headers: cookie === undefined ? {} : { cookie },
  });

/** The writes the route itself made: the audit interceptor traces every panel request apart. */
const wrote = () =>
  store.sql.filter(
    (text) =>
      /^(INSERT|UPDATE|DELETE)/.test(text) && !text.includes('audit_log')
  );

describe('who opens the mail panel (FC 102 T2.1)', () => {
  it('refuses no session (401), a role without mail:templates and an account without 2FA (403)', async () => {
    expect((await list()).statusCode).toBe(401);
    const seller = await list(session('s'));
    expect(seller.statusCode).toBe(403);
    expect(seller.json()).toMatchObject({ detail: 'PERMISSION_DENIED' });
    const noTotp = await list(session('n'));
    expect(noTotp.statusCode).toBe(403);
    expect(noTotp.json()).toMatchObject({ detail: 'SECOND_FACTOR_REQUIRED' });
    expect(store.sql.some((text) => text.includes('mail_templates'))).toBe(
      false
    );
  });
});

describe('GET /v1/admin/mail/templates', () => {
  it('lists the 25 kinds in both languages, 11 rewritable and 14 locked, and writes nothing', async () => {
    const answer = await list(session('a'));
    expect(answer.statusCode).toBe(200);
    const { templates } = mailTemplateListSchema.parse(answer.json());
    expect(templates).toHaveLength(50);
    expect(templates.filter((t) => t.editable)).toHaveLength(22);
    expect(templates.every((t) => t.source === 'default')).toBe(true);
    const invite = templates.find(
      (t) => t.eventType === 'STAFF_INVITED' && t.locale === 'en'
    );
    expect(invite).toMatchObject({
      category: 'staff',
      editableFields: ['paragraphs[0]'],
      requiredTokens: ['roles'],
      version: 0,
      updatedAt: null,
      updatedByName: null,
    });
    expect(invite?.preview.html).toContain('<html lang="en">');
    expect(wrote()).toEqual([]);
  });
});
