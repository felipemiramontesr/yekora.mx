/**
 * FC 087 evidence of the CRM service: the metrics net of refunds and their segment (T2.1), the
 * directory and the card read in a fixed number of statements, the phone opened only with the
 * key, and every write checked before it writes (T1.1–T1.4) and audited without the text of a note.
 *
 * The database is a table of answers keyed by the start of each statement; every statement and
 * its parameters are kept, so the tests read what was asked as well as what came back.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { encryptPii } from './checkoutCrypto';
import {
  addNote,
  assignTag,
  createTag,
  listCustomers,
  listTags,
  patchTag,
  readCustomer,
  unassignTag,
} from './crm';
import type { Db } from './db';

const KEY = Buffer.alloc(32, 9);
const ANA = 'c0000000-0000-4000-8000-000000000001';
const LUIS = 'c0000000-0000-4000-8000-000000000002';
const STAFF = 'a0000000-0000-4000-8000-000000000009';
const ACTOR = { userId: STAFF, ip: '203.0.113.5' };
const AT = new Date('2026-12-01T18:00:00Z');

const customerRow = (id: string, extra: object = {}) => ({
  id,
  email: `${id}@x.test`,
  full_name: 'Ana',
  created_at: AT,
  opt_in: 1,
  ...extra,
});

const tagRow = (extra: object = {}) => ({
  id: 4,
  slug: 'mayoreo',
  name: 'Mayoreo',
  description: null,
  is_active: 1,
  created_at: AT,
  ...extra,
});

type Answer = (params: readonly unknown[], text: string) => unknown;

/** What each statement answers, set by each test over the defaults. */
let answers: Record<string, Answer>;
/** Every statement run, with its parameters. */
let calls: { text: string; params: readonly unknown[] }[];

const DEFAULTS: Record<string, Answer> = {
  'SELECT u.id, u.email, u.full_name, u.created_at': () => [
    customerRow(ANA),
    customerRow(LUIS, { opt_in: 0 }),
  ],
  'SELECT user_id, COUNT(*)': () => [
    {
      user_id: ANA,
      order_count: 2,
      gross: '300000',
      last_order_at: AT,
    },
    { user_id: LUIS, order_count: 1, gross: 10000, last_order_at: AT },
  ],
  'SELECT o.user_id, SUM(r.refund_mxn_cents)': () => [
    { user_id: ANA, refunded: '100000' },
    // More back than paid can only come from bad data: the value never goes below zero.
    { user_id: LUIS, refunded: 20000 },
  ],
  'SELECT l.user_id, t.id': () => [
    { user_id: ANA, id: 4, slug: 'mayoreo', name: 'Mayoreo', is_active: 1 },
    // A row of an account outside the set is ignored.
    { user_id: STAFF, id: 5, slug: 'x', name: 'X', is_active: 0 },
  ],
  'SELECT u.id, u.email, u.full_name, u.phone_enc': () => [
    customerRow(ANA, {
      phone_enc: encryptPii(KEY, ANA, 'user_phone', '5512345678'),
      preferred_locale: 'es',
    }),
  ],
  'SELECT o.order_number': () => [
    {
      order_number: 'YK-1',
      status: 'DELIVERED',
      total_mxn_cents: '150000',
      is_test: 0,
      created_at: AT,
    },
  ],
  'SELECT n.id, n.body': () => [
    { id: 7, body: 'Prefiere DHL', author_name: 'Staff', created_at: AT },
  ],
  'SELECT u.id FROM users u': (params) => [{ id: params[0] }],
  'INSERT INTO customer_notes': () => ({ insertId: 7 }),
  'SELECT id, slug, name, description': () => [tagRow()],
  'SELECT id FROM crm_tags WHERE slug': () => [],
  'INSERT INTO crm_tags': () => ({ insertId: 4 }),
  'SELECT tag_id FROM customer_tag_links': () => [],
  'SELECT t.slug FROM customer_tag_links': () => [{ slug: 'mayoreo' }],
};

const db = {
  async query<Row>(text: string, params: readonly unknown[] = []) {
    calls.push({ text, params });
    const start = Object.keys(answers).find((prefix) =>
      text.startsWith(prefix)
    );
    return (start === undefined ? [] : answers[start](params, text)) as Row[];
  },
} as Db;

const ran = (start: string) =>
  calls.filter((call) => call.text.startsWith(start));
const audits = () =>
  ran('INSERT INTO audit_log').map((call) => ({
    action: call.params[1],
    entityId: call.params[3],
    before: call.params[4],
    after: call.params[5],
  }));

beforeEach(() => {
  answers = { ...DEFAULTS };
  calls = [];
});

describe('the directory (T2.1, T2.5)', () => {
  it('reads a page and its metrics, refunds and tags in four statements', async () => {
    const page = await listCustomers(db, { limit: 50, cursor: null });
    expect(calls).toHaveLength(4);
    expect(page.items[0]).toMatchObject({
      id: ANA,
      marketingOptIn: true,
      metrics: {
        orderCount: 2,
        ltvMxnCents: 200000,
        avgTicketMxnCents: 100000,
        lastOrderAt: AT.toISOString(),
        segment: 'REPEAT',
      },
      tags: [{ id: 4, slug: 'mayoreo', isActive: true }],
    });
    expect(page.items[1]).toMatchObject({
      marketingOptIn: false,
      metrics: { ltvMxnCents: 0, segment: 'NEW' },
      tags: [],
    });
  });

  it('reads a customer who never bought as a prospect', async () => {
    answers['SELECT user_id, COUNT(*)'] = () => [];
    answers['SELECT o.user_id, SUM(r.refund_mxn_cents)'] = () => [];
    const page = await listCustomers(db, { limit: 50, cursor: null });
    expect(page.items[0].metrics).toEqual({
      orderCount: 0,
      ltvMxnCents: 0,
      avgTicketMxnCents: 0,
      lastOrderAt: null,
      segment: 'PROSPECT',
    });
  });

  it('binds the filters and the cursor, and a search is only ever a prefix', async () => {
    await listCustomers(db, {
      limit: 10,
      cursor: { t: AT.toISOString(), u: LUIS },
      tagSlug: 'mayoreo',
      marketingOptIn: false,
      search: '50%_a\\b',
    });
    expect(ran('SELECT u.id, u.email')[0].params).toEqual([
      'mayoreo',
      'mayoreo',
      0,
      0,
      String.raw`50\%\_a\\b%`,
      String.raw`50\%\_a\\b%`,
      String.raw`50\%\_a\\b%`,
      0,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      [''],
      null,
      0,
      1_000_000,
      5,
      [''],
      0,
      -1,
      null,
      -1,
      AT,
      AT,
      AT,
      LUIS,
      11,
    ]);
  });

  it('finds any word a row shows, and reads the segment only when the words name one (FC 105 F2)', async () => {
    await listCustomers(db, {
      limit: 10,
      cursor: null,
      q: ' prospecto ',
      lang: 'es-MX',
    });
    await listCustomers(db, {
      limit: 10,
      cursor: null,
      q: 'aceptado',
      lang: 'es-MX',
    });
    const [segment, consent] = ran('SELECT u.id, u.email');
    expect(segment.params.slice(16, 25)).toEqual([
      '%prospecto%',
      '%prospecto%',
      '%prospecto%',
      [''],
      '%prospecto%',
      1,
      1_000_000,
      5,
      ['PROSPECT'],
    ]);
    // «Aceptado» and «No aceptado» both hold the word; no segment does, so none is computed.
    expect(consent.params.slice(19, 22)).toEqual([['0', '1'], '%aceptado%', 0]);
    expect(consent.params[24]).toEqual(['']);
    // No figure in words: the figures are not computed.
    expect(consent.params.slice(25, 29)).toEqual([0, -1, null, -1]);
  });

  it('finds the figures a row shows, a count of orders or an LTV, and bounds the page by range (FC 105 F3b, T1.5)', async () => {
    await listCustomers(db, { limit: 10, cursor: null, q: '3' });
    await listCustomers(db, { limit: 10, cursor: null, q: '$1,500.50' });
    await listCustomers(db, {
      limit: 10,
      cursor: null,
      minOrders: 2,
      maxLtvMxnCents: 500_000,
    });
    const [count, amount, ranged] = ran('SELECT u.id, u.email');
    expect(count.params.slice(25, 29)).toEqual([1, 3, '3%', -1]);
    expect(amount.params.slice(25, 29)).toEqual([1, -1, null, 150_050]);
    expect(ranged.params.slice(7, 16)).toEqual([
      1,
      2,
      2,
      null,
      null,
      null,
      null,
      500_000,
      500_000,
    ]);
    expect(ranged.params.slice(25, 29)).toEqual([0, -1, null, -1]);
  });

  it('continues each list from the last row it shows', async () => {
    const decode = (cursor: string | null) =>
      JSON.parse(Buffer.from(cursor as string, 'base64url').toString('utf8'));
    const customers = await listCustomers(db, { limit: 1, cursor: null });
    expect(customers.hasMore).toBe(true);
    expect(decode(customers.nextCursor)).toEqual({
      t: AT.toISOString(),
      u: ANA,
    });
    answers['SELECT id, slug, name, description'] = () => [
      tagRow(),
      tagRow({ id: 5 }),
    ];
    const tags = await listTags(db, {
      activeOnly: false,
      limit: 1,
      cursor: null,
    });
    expect(decode(tags.nextCursor)).toEqual({ k: 'Mayoreo', i: 4 });
    answers['SELECT n.id, n.body'] = () => [
      { id: 8, body: 'b', author_name: 'S', created_at: AT },
      { id: 7, body: 'a', author_name: 'S', created_at: AT },
    ];
    const card = await readCustomer(db, null, ANA, { limit: 1, cursor: null });
    expect(decode(card?.notes.nextCursor ?? null)).toEqual({
      t: AT.toISOString(),
      i: 8,
    });
  });

  it('answers an empty page without asking for metrics', async () => {
    answers['SELECT u.id, u.email, u.full_name, u.created_at'] = () => [];
    const page = await listCustomers(db, {
      limit: 50,
      cursor: null,
      marketingOptIn: true,
    });
    expect(page).toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
      limit: 50,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].params.slice(0, 4)).toEqual([null, null, 1, 1]);
  });
});

describe('the card of one customer', () => {
  it('opens the phone with the key and pages the notes', async () => {
    const card = await readCustomer(db, KEY, ANA, {
      limit: 20,
      cursor: { t: AT.toISOString(), i: 9 },
    });
    expect(card).toMatchObject({
      id: ANA,
      phone: '5512345678',
      preferredLocale: 'es',
      recentOrders: [
        {
          orderNumber: 'YK-1',
          status: 'PAID',
          fulfillment: 'DELIVERED',
          totalMxnCents: 150000,
          isTest: false,
        },
      ],
      notes: {
        items: [{ id: 7, body: 'Prefiere DHL', authorName: 'Staff' }],
        nextCursor: null,
        hasMore: false,
      },
    });
    expect(ran('SELECT n.id, n.body')[0].params).toEqual([
      ANA,
      AT,
      AT,
      AT,
      9,
      21,
    ]);
  });

  it('reads no phone without the key or without a stored one', async () => {
    expect(
      (await readCustomer(db, null, ANA, { limit: 20, cursor: null }))?.phone
    ).toBeNull();
    answers['SELECT u.id, u.email, u.full_name, u.phone_enc'] = () => [
      customerRow(ANA, { phone_enc: null, preferred_locale: 'en' }),
    ];
    expect(
      (await readCustomer(db, KEY, ANA, { limit: 20, cursor: null }))?.phone
    ).toBeNull();
  });

  it('answers null for an account that is not a customer of the CRM', async () => {
    answers['SELECT u.id, u.email, u.full_name, u.phone_enc'] = () => [];
    expect(
      await readCustomer(db, KEY, STAFF, { limit: 20, cursor: null })
    ).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe('the notes (T1.3)', () => {
  it('writes a note and audits its length, never its text', async () => {
    expect(await addNote(db, ANA, 'Prefiere DHL', ACTOR)).toMatchObject({
      id: 7,
      body: 'Prefiere DHL',
    });
    expect(audits()).toEqual([
      {
        action: 'CRM_NOTE_CREATED',
        entityId: `customer:${ANA}`,
        before: null,
        after: JSON.stringify({ noteId: 7, length: 12 }),
      },
    ]);
  });

  it('refuses a note about an account that is not a customer, before writing', async () => {
    answers['SELECT u.id FROM users u'] = () => [];
    expect(await addNote(db, STAFF, 'Nota', ACTOR)).toBe('CUSTOMER_NOT_FOUND');
    expect(ran('INSERT')).toEqual([]);
  });
});

describe('the tags (T1.1, T1.4)', () => {
  it('lists by name from the cursor, only the active ones if asked', async () => {
    const page = await listTags(db, {
      activeOnly: true,
      limit: 50,
      cursor: { k: 'Ma', i: 2 },
    });
    expect(page.items[0]).toEqual({
      id: 4,
      slug: 'mayoreo',
      name: 'Mayoreo',
      description: null,
      isActive: true,
      createdAt: AT.toISOString(),
    });
    expect(calls[0].params).toEqual([
      1,
      null,
      null,
      null,
      null,
      [''],
      'Ma',
      'Ma',
      'Ma',
      2,
      51,
    ]);
    await listTags(db, { activeOnly: false, limit: 50, cursor: null });
    expect(calls[1].params).toEqual([
      0,
      null,
      null,
      null,
      null,
      [''],
      null,
      null,
      null,
      null,
      51,
    ]);
    // FC 105 F2: the name, the slug, the description and the state in words.
    await listTags(db, {
      activeOnly: false,
      q: 'Inactive',
      lang: 'en',
      limit: 50,
      cursor: null,
    });
    expect(calls[2].params.slice(1, 6)).toEqual([
      '%Inactive%',
      '%Inactive%',
      '%Inactive%',
      '%Inactive%',
      ['0'],
    ]);
  });

  it('creates a tag and audits its terms without its name', async () => {
    const tag = await createTag(
      db,
      { slug: 'mayoreo', name: 'Mayoreo' },
      ACTOR
    );
    expect(tag).toMatchObject({ id: 4, slug: 'mayoreo' });
    expect(ran('INSERT INTO crm_tags')[0].params).toEqual([
      'mayoreo',
      'Mayoreo',
      null,
      STAFF,
    ]);
    expect(audits()[0]).toMatchObject({
      action: 'CRM_TAG_CREATED',
      entityId: 'tag:4',
      after: JSON.stringify({
        slug: 'mayoreo',
        hasDescription: false,
        isActive: true,
      }),
    });
  });

  it('refuses a slug that exists, before writing', async () => {
    answers['SELECT id FROM crm_tags WHERE slug'] = () => [{ id: 1 }];
    expect(
      await createTag(
        db,
        { slug: 'mayoreo', name: 'Mayoreo', description: 'B2B' },
        ACTOR
      )
    ).toBe('CRM_TAG_SLUG_EXISTS');
    expect(ran('INSERT')).toEqual([]);
  });

  it('retires a tag and keeps what it does not change', async () => {
    let stored = tagRow({ description: 'B2B' });
    answers['SELECT id, slug, name, description'] = () => [stored];
    answers['UPDATE crm_tags'] = (params) => {
      stored = tagRow({
        name: params[0],
        description: params[1],
        is_active: params[2],
      });
      return [];
    };
    const tag = await patchTag(db, 4, { isActive: false }, ACTOR);
    expect(tag).toMatchObject({ name: 'Mayoreo', isActive: false });
    expect(ran('UPDATE crm_tags')[0].params).toEqual(['Mayoreo', 'B2B', 0, 4]);
    expect(audits()[0]).toMatchObject({
      action: 'CRM_TAG_UPDATED',
      before: JSON.stringify({
        slug: 'mayoreo',
        hasDescription: true,
        isActive: true,
      }),
    });
    await patchTag(db, 4, { isActive: true }, ACTOR);
    expect(ran('UPDATE crm_tags')[1].params[2]).toBe(1);
  });

  it('refuses to change a tag that does not exist', async () => {
    answers['SELECT id, slug, name, description'] = () => [];
    expect(await patchTag(db, 99, { name: 'Otra' }, ACTOR)).toBe(
      'CRM_TAG_NOT_FOUND'
    );
    expect(ran('UPDATE')).toEqual([]);
  });
});

describe('a tag on a customer (T1.2: C → T → N)', () => {
  it('gives a tag, audits it and answers the tags the customer carries', async () => {
    expect(await assignTag(db, ANA, 4, ACTOR)).toEqual({
      customerId: ANA,
      tags: [{ id: 4, slug: 'mayoreo', name: 'Mayoreo', isActive: true }],
    });
    expect(audits()[0]).toMatchObject({
      action: 'CRM_TAG_ASSIGNED',
      after: JSON.stringify({ tagId: 4, slug: 'mayoreo' }),
    });
  });

  it.each([
    ['an account that is not a customer', 'SELECT u.id FROM users u', []],
    ['a tag that does not exist', 'SELECT id, slug, name, description', []],
    [
      'a retired tag',
      'SELECT id, slug, name, description',
      [tagRow({ is_active: 0 })],
    ],
    [
      'a tag the customer has',
      'SELECT tag_id FROM customer_tag_links',
      [{ tag_id: 4 }],
    ],
  ])('refuses %s, before writing', async (_case, statement, rows) => {
    answers[statement] = () => rows;
    expect(await assignTag(db, ANA, 4, ACTOR)).toBe(
      {
        'SELECT u.id FROM users u': 'CUSTOMER_NOT_FOUND',
        'SELECT id, slug, name, description': 'CRM_TAG_NOT_FOUND',
        'SELECT tag_id FROM customer_tag_links': 'CRM_TAG_ALREADY_ASSIGNED',
      }[statement]
    );
    expect(ran('INSERT')).toEqual([]);
  });

  it('takes a tag off and keeps the tag itself', async () => {
    answers['SELECT l.user_id, t.id'] = () => [];
    expect(await unassignTag(db, ANA, 4, ACTOR)).toEqual({
      customerId: ANA,
      tags: [],
    });
    expect(ran('DELETE FROM customer_tag_links')[0].params).toEqual([ANA, 4]);
    expect(audits()[0]).toMatchObject({
      action: 'CRM_TAG_UNASSIGNED',
      before: JSON.stringify({ tagId: 4, slug: 'mayoreo' }),
      after: null,
    });
  });

  it('refuses to take off a tag the customer does not have, or from a non-customer', async () => {
    answers['SELECT t.slug FROM customer_tag_links'] = () => [];
    expect(await unassignTag(db, ANA, 4, ACTOR)).toBe(
      'CUSTOMER_TAG_LINK_NOT_FOUND'
    );
    answers['SELECT u.id FROM users u'] = () => [];
    expect(await unassignTag(db, STAFF, 4, ACTOR)).toBe('CUSTOMER_NOT_FOUND');
    expect(ran('DELETE')).toEqual([]);
  });
});
