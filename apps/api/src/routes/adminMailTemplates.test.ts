/**
 * FC 102 evidence of the mail panel's API, behind `mail:templates` and the second factor: the list
 * of the 25 kinds × 2 languages (F0, T2.1), and the preview (T1.4), the save (T1.1) and the reset
 * (Enmienda 3) of F1 (T2.2), the writes once per `Idempotency-Key`, and the test of F2 (T1.3,
 * T2.4), five an hour and only to the asker.
 *
 * The database is an in-memory table of handlers keyed by the start of each statement, so the real
 * guard, route and services run unchanged.
 */
import type { FastifyInstance, InjectOptions } from 'fastify';

/** What `inject` takes as a body. */
type InjectPayload = InjectOptions['payload'];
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
  keys: new Map<string, Record<string, unknown>>(),
  /** The actions the trail recorded, access lines and domain entries alike. */
  actions: [] as string[],
  sql: [] as string[],
  /** The rows of `outbox_events`: what the test queued. */
  outbox: [] as { eventType: string; payload: Record<string, unknown> }[],
};

/** The saved rows of one pair. */
const pairRows = (p: readonly unknown[]) =>
  store.templates.filter(
    (row) => row.event_type === p[0] && row.locale === p[1]
  );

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
  ['SELECT t.event_type', (p) => (p.length ? pairRows(p) : store.templates)],
  [
    'INSERT INTO audit_log',
    (p) => {
      store.actions.push(p[1] as string);
      return [];
    },
  ],
  [
    'INSERT INTO mail_templates',
    (p) => {
      store.templates.push({
        subject: p[0],
        heading: p[1],
        paragraphs_json: p[2],
        event_type: p[4],
        locale: p[5],
        version: 1,
        updated_at: NOW,
        updated_by_name: 'Ana Karen',
      });
      return [];
    },
  ],
  [
    'UPDATE mail_templates',
    (p) => {
      const [row] = pairRows([p[4], p[5]]);
      Object.assign(row, {
        subject: p[0],
        heading: p[1],
        paragraphs_json: p[2],
        version: Number(row.version) + 1,
      });
      return [];
    },
  ],
  [
    'DELETE FROM mail_templates',
    (p) => {
      store.templates = store.templates.filter(
        (row) => !pairRows(p).includes(row)
      );
      return [];
    },
  ],
  [
    'SELECT COUNT(*) AS sent FROM outbox_events',
    (p) => [
      {
        sent: store.outbox.filter(
          (row) =>
            row.eventType === 'MAIL_TEMPLATE_TEST' &&
            row.payload.userId === p[0]
        ).length,
      },
    ],
  ],
  [
    'INSERT INTO outbox_events',
    (p) => {
      store.outbox.push({
        eventType: p[0] as string,
        payload: JSON.parse(p[1] as string) as Record<string, unknown>,
      });
      return [];
    },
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
  store.keys.clear();
  store.actions.length = 0;
  store.sql.length = 0;
  store.outbox.length = 0;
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

/** The draft of an order mail that passes the gate. */
const DRAFT = {
  subject: 'Tu pedido {order} quedó listo',
  heading: 'Gracias, {name}',
  paragraphs: ['Escríbenos a {support} si algo falla.'],
};

/** One request of F1, as the admin unless another session is given. */
const send = (
  method: 'POST' | 'PUT',
  url: string,
  options: { body?: unknown; key?: string | null; cookie?: string } = {}
) =>
  app.inject({
    method,
    url: `/v1/admin/mail/templates/${url}`,
    remoteAddress: `10.8.${Math.floor(++caller / 250)}.${caller % 250}`,
    headers: {
      cookie: options.cookie ?? session('a'),
      ...(options.key === null
        ? {}
        : { 'idempotency-key': options.key ?? `k-${caller}` }),
    },
    payload: options.body as InjectPayload | undefined,
  });

/** The domain entries of the trail, apart from the access line of every request. */
const domainAudits = () =>
  store.actions.filter((action) => action.startsWith('MAIL_'));

describe('who writes in the mail panel', () => {
  it.each([
    ['POST', 'ORDER_CONFIRMED/es-MX/preview'],
    ['PUT', 'ORDER_CONFIRMED/es-MX'],
    ['POST', 'ORDER_CONFIRMED/es-MX/reset'],
    ['POST', 'ORDER_CONFIRMED/es-MX/test-send'],
  ] as const)(
    '%s %s refuses a role without mail:templates and an account without 2FA',
    async (method, url) => {
      const seller = await send(method, url, {
        body: DRAFT,
        cookie: session('s'),
      });
      expect(seller.statusCode).toBe(403);
      const noTotp = await send(method, url, {
        body: DRAFT,
        cookie: session('n'),
      });
      expect(noTotp.json()).toMatchObject({ detail: 'SECOND_FACTOR_REQUIRED' });
      expect(wrote()).toEqual([]);
    }
  );
});

describe('POST …/:event_type/:locale/preview · T1.4', () => {
  it('renders the draft and writes neither the table nor a domain entry of the trail', async () => {
    const answer = await send('POST', 'ORDER_CONFIRMED/es-MX/preview', {
      body: DRAFT,
      key: null,
    });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toMatchObject({
      subject: 'Tu pedido YEK-2026-000123 quedó listo',
    });
    expect(answer.json().html).toContain('contacto@yekora.mx');
    expect(wrote()).toEqual([]);
    expect(domainAudits()).toEqual([]);
  });

  it.each([
    ['PASSWORD_RESET/en', DRAFT, 403, 'TEMPLATE_LOCKED'],
    ['NOT_A_KIND/en', DRAFT, 404, 'TEMPLATE_NOT_FOUND'],
    ['ORDER_CONFIRMED/fr', DRAFT, 404, 'TEMPLATE_NOT_FOUND'],
    [`${'X'.repeat(65)}/en`, DRAFT, 404, 'TEMPLATE_NOT_FOUND'],
    [
      'ORDER_CONFIRMED/en',
      { ...DRAFT, heading: 'ana@x.test' },
      400,
      'TEMPLATE_CONTENT_INVALID',
    ],
    [
      'ORDER_CONFIRMED/en',
      { ...DRAFT, subject: 'Hola' },
      400,
      'TEMPLATE_TOKENS_INVALID',
    ],
  ])(
    'refuses %s with the status and code of its row',
    async (pair, body, status, code) => {
      const answer = await send('POST', `${pair}/preview`, { body });
      expect(answer.statusCode).toBe(status);
      expect(answer.json()).toMatchObject({ detail: code });
    }
  );
});

describe('PUT …/:event_type/:locale · T1.1', () => {
  it('saves at version 1, then 2, traces MAIL_TEMPLATE_UPDATED and the list shows it', async () => {
    const first = await send('PUT', 'ORDER_CONFIRMED/es-MX', { body: DRAFT });
    expect(first.statusCode).toBe(200);
    expect(first.json().template).toMatchObject({
      source: 'custom',
      version: 1,
      subject: DRAFT.subject,
    });
    const second = await send('PUT', 'ORDER_CONFIRMED/es-MX', {
      body: { ...DRAFT, heading: 'Listo, {name}' },
    });
    expect(second.json().template).toMatchObject({ version: 2 });
    expect(domainAudits()).toHaveLength(2);
    const { templates } = mailTemplateListSchema.parse(
      (await list(session('a'))).json()
    );
    expect(
      templates.find(
        (t) => t.eventType === 'ORDER_CONFIRMED' && t.locale === 'es-MX'
      )
    ).toMatchObject({ heading: 'Listo, {name}', updatedByName: 'Ana Karen' });
  });

  it('replays the answer of a key and refuses the key for another body (409)', async () => {
    const once = await send('PUT', 'ORDER_CONFIRMED/en', {
      body: DRAFT,
      key: 'same',
    });
    const again = await send('PUT', 'ORDER_CONFIRMED/en', {
      body: DRAFT,
      key: 'same',
    });
    expect(again.json()).toEqual(once.json());
    expect(again.headers['idempotency-status']).toBe('IDEMP_REPLAY_SUCCESS');
    expect(domainAudits()).toHaveLength(1);
    const other = await send('PUT', 'ORDER_CONFIRMED/en', {
      body: { ...DRAFT, heading: 'Otro' },
      key: 'same',
    });
    expect(other.statusCode).toBe(409);
  });

  it('refuses a write without Idempotency-Key, before anything else', async () => {
    const answer = await send('PUT', 'PASSWORD_RESET/en', {
      body: DRAFT,
      key: null,
    });
    expect(answer.statusCode).toBe(400);
    expect(wrote()).toEqual([]);
  });

  it.each([
    ['PASSWORD_RESET/en', DRAFT, 403, 'TEMPLATE_LOCKED'],
    ['NOT_A_KIND/en', DRAFT, 404, 'TEMPLATE_NOT_FOUND'],
    [
      'STAFF_INVITED/en',
      { subject: 'X', paragraphs: ['Hi {roles}'] },
      400,
      'TEMPLATE_CONTENT_INVALID',
    ],
    [
      'ORDER_CONFIRMED/en',
      { ...DRAFT, paragraphs: ['https://x.test'] },
      400,
      'TEMPLATE_CONTENT_INVALID',
    ],
    [
      'ORDER_CONFIRMED/en',
      { ...DRAFT, subject: '{roles} {order}' },
      400,
      'TEMPLATE_TOKENS_INVALID',
    ],
  ])(
    'refuses %s with the status and code of its row, and writes nothing',
    async (pair, body, status, code) => {
      const answer = await send('PUT', pair, { body });
      expect(answer.statusCode).toBe(status);
      expect(answer.json()).toMatchObject({ detail: code });
      expect(wrote()).toEqual([]);
    }
  );
});

describe('POST …/:event_type/:locale/reset (Enmienda 3)', () => {
  it('restores the defaults once, traces MAIL_TEMPLATE_RESET, and answers the same again', async () => {
    await send('PUT', 'ORDER_SHIPPED/en', {
      body: {
        subject: 'On its way {order}',
        heading: 'Gone',
        paragraphs: ['With {carrier}: {tracking}.'],
      },
    });
    const reset = await send('POST', 'ORDER_SHIPPED/en/reset');
    expect(reset.statusCode).toBe(200);
    expect(reset.json().template).toMatchObject({
      source: 'default',
      subject: 'Your order {order} is on its way',
    });
    expect(store.templates).toEqual([]);
    const again = await send('POST', 'ORDER_SHIPPED/en/reset');
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(reset.json());
    expect(
      domainAudits().filter((action) => action === 'MAIL_TEMPLATE_RESET')
    ).toHaveLength(1);
  });

  it('refuses a reset without Idempotency-Key and writes nothing', async () => {
    const answer = await send('POST', 'ORDER_SHIPPED/en/reset', { key: null });
    expect(answer.statusCode).toBe(400);
    expect(wrote()).toEqual([]);
  });

  it('refuses a locked kind (403) and an unknown one (404)', async () => {
    expect((await send('POST', 'TOTP_ENABLED/en/reset')).statusCode).toBe(403);
    expect((await send('POST', 'NOPE/en/reset')).statusCode).toBe(404);
  });
});

describe('POST …/:event_type/:locale/test-send · T1.3', () => {
  it('P ∧ L: queues 202 to the asker alone, a locked kind too, whatever the body names', async () => {
    const answer = await send('POST', 'TOTP_ENABLED/en/test-send', {
      body: { to: 'someone@else.test', userId: SELLER },
    });
    expect(answer.statusCode).toBe(202);
    expect(answer.json()).toEqual({ code: 'TEST_MAIL_QUEUED' });
    expect(store.outbox).toEqual([
      {
        eventType: 'MAIL_TEMPLATE_TEST',
        payload: { kind: 'TOTP_ENABLED', locale: 'en', userId: ADMIN },
      },
    ]);
    expect(store.sql).toContain('SELECT id FROM users WHERE id = ? FOR UPDATE');
  });

  it('replays the answer of a key without queueing again', async () => {
    const first = await send('POST', 'ORDER_CONFIRMED/es-MX/test-send', {
      key: 'same',
    });
    const again = await send('POST', 'ORDER_CONFIRMED/es-MX/test-send', {
      key: 'same',
    });
    expect(again.statusCode).toBe(202);
    expect(again.headers['idempotency-status']).toBe('IDEMP_REPLAY_SUCCESS');
    expect(again.json()).toEqual(first.json());
    expect(store.outbox).toHaveLength(1);
  });

  it('P ∧ ¬L: the sixth test of the hour is refused 429 and queues nothing', async () => {
    for (let sent = 0; sent < 5; sent += 1) {
      expect(
        (await send('POST', 'ORDER_CONFIRMED/es-MX/test-send')).statusCode
      ).toBe(202);
    }
    const sixth = await send('POST', 'ORDER_CONFIRMED/en/test-send');
    expect(sixth.statusCode).toBe(429);
    expect(sixth.headers['content-type']).toContain('application/problem+json');
    expect(sixth.json()).toMatchObject({ detail: 'TEST_MAIL_RATE_LIMITED' });
    expect(store.outbox).toHaveLength(5);
  });

  it('¬P: an unknown kind or language is refused 404, with L or not', async () => {
    for (const pair of [
      'NOPE/en',
      'ORDER_CONFIRMED/fr',
      `${'X'.repeat(65)}/en`,
    ]) {
      const answer = await send('POST', `${pair}/test-send`);
      expect(answer.statusCode).toBe(404);
      expect(answer.json()).toMatchObject({ detail: 'TEMPLATE_NOT_FOUND' });
    }
    expect(store.outbox).toEqual([]);
  });

  it('refuses a test without Idempotency-Key and queues nothing', async () => {
    const answer = await send('POST', 'ORDER_CONFIRMED/en/test-send', {
      key: null,
    });
    expect(answer.statusCode).toBe(400);
    expect(store.outbox).toEqual([]);
  });
});
