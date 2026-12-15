/**
 * FC 088 evidence of the campaigns API: `campaigns:read` to look and estimate, `campaigns:write`
 * to change (T2.4), the list by cursor (T2.5), the deliverability diagnosis (T2.4), each write
 * once per UUIDv4 key with its refusals (T1.1, T1.2, T1.4), a launch that wakes the outbox, and
 * the erasing of a campaign refused with a 405 (T0.3).
 *
 * The database is an in-memory table of handlers keyed by the start of each statement, so the
 * real guard, routes and services run unchanged; the resolver is a fake.
 */
import type { FastifyInstance } from 'fastify';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { tokenHash } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-12-04T18:00:00Z');
const encodeCursor = (key: object) =>
  Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');

const OWNER = 'a0000000-0000-4000-8000-000000000001';
const STAFF = 'a0000000-0000-4000-8000-000000000002';
const BUYER = 'a0000000-0000-4000-8000-000000000003';
const ANA = 'c0000000-0000-4000-8000-000000000001';

/** Session cookies: `w` writes the campaigns, `r` only reads them, `b` has neither. */
const TOKENS = new Map([
  [tokenHash('w'.repeat(43)), OWNER],
  [tokenHash('r'.repeat(43)), STAFF],
  [tokenHash('b'.repeat(43)), BUYER],
]);
const session = (letter: string) =>
  `__Host-yekora_session=${letter.repeat(43)}`;

const PERMISSIONS: Record<string, string[]> = {
  [OWNER]: ['account:self', 'campaigns:read', 'campaigns:write'],
  [STAFF]: ['account:self', 'campaigns:read'],
  [BUYER]: ['account:self'],
};

const CAMPAIGN = {
  id: 9,
  name: 'Diciembre',
  subject_es: 'Hola',
  body_es: 'Cuerpo en español',
  subject_en: 'Hello',
  body_en: 'Body in English',
  cta_label_es: null,
  cta_label_en: null,
  cta_url: null,
  target_tag_id: null,
  target_segment: null,
  status: 'DRAFT',
  recipient_count: 0,
  sent_count: 0,
  failed_count: 0,
  skipped_opt_out_count: 0,
  created_at: NOW,
  launched_at: null,
};

const store = {
  status: 'DRAFT',
  drafts: [] as unknown[][],
  keys: new Map<string, Record<string, unknown>>(),
  lastList: [] as readonly unknown[],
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
        role_id: 'owner',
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
    'SELECT id, name, subject_es',
    (p) => {
      store.lastList = p;
      return [{ ...CAMPAIGN, status: store.status }];
    },
  ],
  ['SELECT u.id FROM users u JOIN', () => [{ id: ANA }]],
  ['SELECT id FROM crm_tags', () => [{ id: 4 }]],
  [
    'INSERT INTO email_campaigns',
    (p) => {
      store.drafts.push([...p]);
      return { insertId: 9 };
    },
  ],
  ['SELECT (SELECT COUNT(*)', () => [{ used: 0 }]],
  ['INSERT INTO outbox_events', () => ({ insertId: 40 })],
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

const dns = {
  resolveTxt: vi.fn(async (name: string) =>
    name.startsWith('_dmarc')
      ? [['v=DMARC1; p=none']]
      : [['v=spf1 include:_spf.mail.hostinger.com ~all']]
  ),
  resolveCname: vi.fn(async () => ['dkim.hostinger.example']),
};
const sendMail = vi.fn(async () => undefined);

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({
    config: loadConfig({
      DB_HOST: '127.0.0.1',
      DB_USER: 'root',
      DB_NAME: 'yekora_dev',
      AUTH_SECRET: KEY.toString('base64'),
      TOTP_ENCRYPTION_KEY: KEY.toString('base64'),
      SMTP_HOST: 'smtp.hostinger.com',
      SMTP_PORT: '465',
      SMTP_USER: 'no-reply@yekora.mx',
      SMTP_PASSWORD: 'mailbox password',
      MAIL_FROM: 'YĒKORA <no-reply@yekora.mx>',
    }),
    db,
    rate: async () => null,
    logger: false,
    now: () => NOW,
    sendMail,
    dns,
  });
  await app.ready();
}, 30_000);

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  store.status = 'DRAFT';
  store.drafts = [];
  store.keys.clear();
});

let counter = 0;
const nextKey = () => {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
};

const post = (
  url: string,
  payload?: object,
  options: { who?: string; key?: string | null } = {}
) => {
  const key = options.key === undefined ? nextKey() : options.key;
  return app.inject({
    method: 'POST',
    url,
    headers: {
      cookie: session(options.who ?? 'w'),
      ...(key === null ? {} : { 'idempotency-key': key }),
    },
    ...(payload === undefined ? {} : { payload }),
  });
};

const get = (url: string, who = 'r') =>
  app.inject({ url, headers: { cookie: session(who) } });

const CAMPAIGNS = '/v1/admin/campaigns';
const DRAFT = {
  name: 'Diciembre',
  subjectEs: 'Hola a todos',
  bodyEs: 'Ya llegó la colección.',
  subjectEn: 'Hello everyone',
  bodyEn: 'The collection is here.',
};

describe('permissions of the campaigns (T2.4)', () => {
  it('lets campaigns:read look and estimate, and only campaigns:write change', async () => {
    for (const url of [CAMPAIGNS, `${CAMPAIGNS}/deliverability`]) {
      expect((await get(url)).statusCode).toBe(200);
      expect((await get(url, 'b')).statusCode).toBe(403);
    }
    const preview = await post(
      `${CAMPAIGNS}/audience-preview`,
      {},
      { who: 'r' }
    );
    expect(preview.statusCode).toBe(200);
    for (const url of [
      CAMPAIGNS,
      `${CAMPAIGNS}/9/launch`,
      `${CAMPAIGNS}/9/cancel`,
    ]) {
      const res = await post(url, url === CAMPAIGNS ? DRAFT : undefined, {
        who: 'r',
      });
      expect(res.statusCode).toBe(403);
    }
    expect(store.drafts).toEqual([]);
  });
});

describe('the list goes by cursor (T2.5)', () => {
  it('passes the cursor and the page size', async () => {
    const cursor = encodeCursor({ t: '2026-12-01T00:00:00.000Z', i: 3 });
    const res = await get(`${CAMPAIGNS}?limit=10&cursor=${cursor}`);
    expect(res.json().items[0]).toMatchObject({ id: 9, status: 'DRAFT' });
    expect(store.lastList.slice(11)).toEqual([3, 11]);
  });

  it('hands the search and its language to the list, and refuses a search too long (FC 105 F2)', async () => {
    await get(`${CAMPAIGNS}?q=borrador&lang=es-MX`);
    expect(store.lastList[0]).toBe('%borrador%');
    expect(store.lastList[7]).toEqual(['DRAFT']);
    const long = await get(`${CAMPAIGNS}?q=${'a'.repeat(201)}`);
    expect(long.statusCode).toBe(400);
    expect(long.body).not.toContain('aaaa');
  });

  it.each([
    `${CAMPAIGNS}?page=2`,
    `${CAMPAIGNS}?cursor=x`,
    `${CAMPAIGNS}?limit=101`,
  ])('refuses %s with a 400', async (url) => {
    expect((await get(url)).statusCode).toBe(400);
  });
});

describe('the deliverability diagnosis (T2.4)', () => {
  it('reads SPF, DKIM and DMARC of the sender domain', async () => {
    const res = await get(`${CAMPAIGNS}/deliverability`);
    expect(res.json()).toMatchObject({
      domain: 'yekora.mx',
      ready: true,
      dmarc: { status: 'ok', policy: 'none' },
    });
    expect(dns.resolveTxt).toHaveBeenCalledWith('_dmarc.yekora.mx');
  });
});

describe('the estimate of an audience (T2.1)', () => {
  it('counts the customers of a target, and refuses an unknown field or segment', async () => {
    const res = await post(`${CAMPAIGNS}/audience-preview`, {
      targetTagId: 4,
    });
    expect(res.json()).toEqual({ eligibleCount: 1 });
    for (const payload of [{ pin: 1 }, { targetSegment: 'GOLD' }]) {
      const bad = await post(`${CAMPAIGNS}/audience-preview`, payload);
      expect(bad.statusCode).toBe(400);
      expect(bad.json().detail).toBe('CAMPAIGN_PAYLOAD_INVALID');
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${CAMPAIGNS}/audience-preview`,
          headers: { cookie: session('r') },
        })
      ).statusCode
    ).toBe(200);
  });
});

describe('the writes run once per key (T1.1, T1.2, T1.4)', () => {
  it('creates a draft once per key: 201, then the same answer again', async () => {
    const key = nextKey();
    const first = await post(CAMPAIGNS, DRAFT, { key });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ id: 9, status: 'DRAFT' });
    const again = await post(CAMPAIGNS, DRAFT, { key });
    expect(again.statusCode).toBe(201);
    expect(store.drafts).toHaveLength(1);
  });

  it.each([
    ['no key', DRAFT, null, 'IDEMP_KEY_INVALID'],
    ['a key that is not a UUIDv4', DRAFT, 'mine', 'IDEMP_KEY_INVALID'],
    [
      'a name too short',
      { ...DRAFT, name: ' ab ' },
      undefined,
      'CAMPAIGN_PAYLOAD_INVALID',
    ],
    [
      'a body too short',
      { ...DRAFT, bodyEs: 'Corto' },
      undefined,
      'CAMPAIGN_PAYLOAD_INVALID',
    ],
    [
      'a link outside the site',
      {
        ...DRAFT,
        ctaUrl: 'https://evil.example/',
        ctaLabelEs: 'Ver',
        ctaLabelEn: 'See',
      },
      undefined,
      'CAMPAIGN_PAYLOAD_INVALID',
    ],
    [
      'a look-alike domain',
      {
        ...DRAFT,
        ctaUrl: 'https://yekora.mx.evil.example/',
        ctaLabelEs: 'Ver',
        ctaLabelEn: 'See',
      },
      undefined,
      'CAMPAIGN_PAYLOAD_INVALID',
    ],
    [
      'a link without its labels',
      { ...DRAFT, ctaUrl: 'https://yekora.mx/catalogo/' },
      undefined,
      'CAMPAIGN_PAYLOAD_INVALID',
    ],
    [
      'labels without a link',
      { ...DRAFT, ctaLabelEs: 'Ver', ctaLabelEn: 'See' },
      undefined,
      'CAMPAIGN_PAYLOAD_INVALID',
    ],
    [
      'an unknown field',
      { ...DRAFT, html: '<b>x</b>' },
      undefined,
      'CAMPAIGN_PAYLOAD_INVALID',
    ],
  ] as const)('refuses %s with a 400', async (_case, payload, key, code) => {
    const res = await post(CAMPAIGNS, payload, { key });
    expect(res.statusCode).toBe(400);
    expect(res.json().detail).toBe(code);
    expect(store.drafts).toEqual([]);
  });

  it('accepts a button inside the site with both labels', async () => {
    const res = await post(CAMPAIGNS, {
      ...DRAFT,
      ctaUrl: 'https://yekora.mx/catalogo/',
      ctaLabelEs: 'Ver catálogo',
      ctaLabelEn: 'Browse catalog',
      targetTagId: 4,
      targetSegment: 'VIP',
    });
    expect(res.statusCode).toBe(201);
    expect(store.drafts[0].slice(7, 10)).toEqual([
      'https://yekora.mx/catalogo/',
      4,
      'VIP',
    ]);
  });

  it('launches a draft (200) and wakes the outbox after the answer', async () => {
    sendMail.mockClear();
    const select = vi.spyOn(db, 'query');
    const res = await post(`${CAMPAIGNS}/9/launch`);
    expect(res.statusCode).toBe(200);
    await vi.waitFor(() =>
      expect(
        select.mock.calls.some(([text]) =>
          String(text).startsWith('SELECT id, event_type')
        )
      ).toBe(true)
    );
    select.mockRestore();
  });

  it('refuses to launch or cancel a campaign that is no longer a draft (409)', async () => {
    store.status = 'COMPLETED';
    for (const action of ['launch', 'cancel']) {
      const res = await post(`${CAMPAIGNS}/9/${action}`);
      expect(res.statusCode).toBe(409);
      expect(res.json().detail).toBe('CAMPAIGN_STATUS_CONFLICT');
    }
  });

  it('cancels a campaign being sent (200) and refuses an id that is not one (400)', async () => {
    store.status = 'QUEUED';
    expect((await post(`${CAMPAIGNS}/9/cancel`)).statusCode).toBe(200);
    for (const id of ['x', '0', '4294967296']) {
      const bad = await post(`${CAMPAIGNS}/${id}/cancel`);
      expect(bad.statusCode).toBe(400);
      expect(bad.json().detail).toBe('CAMPAIGN_PAYLOAD_INVALID');
    }
  });
});

describe('a campaign is never erased (T0.3)', () => {
  it('DELETE answers 405 CAMPAIGN_DELETE_FORBIDDEN', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: `${CAMPAIGNS}/9`,
      headers: { cookie: session('w') },
    });
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe('');
    expect(res.json().detail).toBe('CAMPAIGN_DELETE_FORBIDDEN');
  });
});
