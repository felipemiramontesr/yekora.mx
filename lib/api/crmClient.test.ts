/**
 * FC 087 evidence of the CRM client: only the filters given reach the address, the key of
 * idempotency travels with every write to its path, a tag is taken off with a POST (804_AN), and
 * each refusal is named by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  addCustomerNote,
  assignCustomerTag,
  createCrmTag,
  listCrmTags,
  listCustomers,
  patchCrmTag,
  readCustomer,
  removeCustomerTag,
} from './crmClient';

const answering = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify(body), { status })
  );

const ANA = 'c0000000-0000-4000-8000-000000000001';
const empty = { items: [], nextCursor: null, hasMore: false, limit: 50 };
const TAG = {
  id: 4,
  slug: 'mayoreo',
  name: 'Mayoreo',
  description: null,
  isActive: true,
  createdAt: '2026-12-03T18:00:00.000Z',
};
const METRICS = {
  orderCount: 0,
  ltvMxnCents: 0,
  avgTicketMxnCents: 0,
  lastOrderAt: null,
  segment: 'PROSPECT',
};
const CARD = {
  id: ANA,
  email: 'ana@example.test',
  fullName: 'Ana',
  phone: null,
  preferredLocale: 'es-MX',
  createdAt: '2026-12-01T18:00:00.000Z',
  marketingOptIn: false,
  metrics: METRICS,
  tags: [],
  recentOrders: [],
  notes: { items: [], nextCursor: null, hasMore: false, limit: 20 },
};
const NOTE = {
  id: 7,
  body: 'Prefiere DHL',
  authorName: 'Staff',
  createdAt: '2026-12-03T18:00:00.000Z',
};
const addressOf = (fetchImpl: ReturnType<typeof answering>) =>
  String(fetchImpl.mock.calls[0][0]).replace(/^https?:\/\/[^/]+/, '');
const initOf = (fetchImpl: ReturnType<typeof answering>) =>
  fetchImpl.mock.calls[0][1] as RequestInit & {
    headers: Record<string, string>;
  };

describe('the reads', () => {
  it('asks for the customers with only the filters given', async () => {
    const full = answering(200, empty);
    await listCustomers(
      {
        tagSlug: 'mayoreo',
        marketingOptIn: false,
        search: 'ana',
        minOrders: 0,
        maxLtvMxnCents: 150_050,
        cursor: 'abc',
      },
      full
    );
    expect(addressOf(full)).toBe(
      '/v1/admin/crm/customers?tagSlug=mayoreo&marketingOptIn=false&search=ana&minOrders=0&maxLtvMxnCents=150050&cursor=abc'
    );
    const bare = answering(200, empty);
    await expect(listCustomers({}, bare)).resolves.toEqual({
      ok: true,
      data: empty,
    });
    expect(addressOf(bare)).toBe('/v1/admin/crm/customers');
  });

  it('reads a card with the page of its notes, and the tags by their filters', async () => {
    const card = answering(200, CARD);
    await expect(readCustomer(ANA, 'xyz', card)).resolves.toEqual({
      ok: true,
      data: CARD,
    });
    expect(addressOf(card)).toBe(`/v1/admin/crm/customers/${ANA}?cursor=xyz`);
    const tags = answering(200, empty);
    await listCrmTags({ activeOnly: true, limit: 100 }, tags);
    expect(addressOf(tags)).toBe(
      '/v1/admin/crm/tags?activeOnly=true&limit=100'
    );
    const all = answering(200, empty);
    await listCrmTags({ cursor: 'c' }, all);
    expect(addressOf(all)).toBe('/v1/admin/crm/tags?cursor=c');
    // FC 105 F2: the language goes only with words to look for.
    const searchedTags = answering(200, empty);
    await listCrmTags({ q: 'mayo', lang: 'es-MX' }, searchedTags);
    expect(addressOf(searchedTags)).toBe(
      '/v1/admin/crm/tags?q=mayo&lang=es-MX'
    );
    const searched = answering(200, empty);
    await listCustomers({ q: 'vip', lang: 'en' }, searched);
    expect(addressOf(searched)).toBe('/v1/admin/crm/customers?q=vip&lang=en');
    const bare = answering(200, empty);
    await listCustomers({ lang: 'en' }, bare);
    expect(addressOf(bare)).toBe('/v1/admin/crm/customers');
  });

  it('names a refusal by its code, and the limit by itself', async () => {
    await expect(
      readCustomer(
        ANA,
        undefined,
        answering(404, { detail: 'CUSTOMER_NOT_FOUND' })
      )
    ).resolves.toEqual({ ok: false, reason: 'CUSTOMER_NOT_FOUND' });
    await expect(
      listCustomers({}, answering(403, { detail: 'SECOND_FACTOR_REQUIRED' }))
    ).resolves.toEqual({ ok: false, reason: 'SECOND_FACTOR_REQUIRED' });
    await expect(listCrmTags({}, answering(429, {}))).resolves.toEqual({
      ok: false,
      reason: 'rate_limited',
    });
  });
});

describe('the writes', () => {
  it('writes a note and gives a tag with the key, at their paths', async () => {
    const noted = answering(201, NOTE);
    await expect(
      addCustomerNote(ANA, 'Prefiere DHL', 'key-1', noted)
    ).resolves.toEqual({ ok: true, data: NOTE });
    expect(addressOf(noted)).toBe(`/v1/admin/crm/customers/${ANA}/notes`);
    expect(initOf(noted).method).toBe('POST');
    expect(initOf(noted).headers['Idempotency-Key']).toBe('key-1');
    expect(initOf(noted).body).toBe(JSON.stringify({ body: 'Prefiere DHL' }));
    const given = answering(201, { customerId: ANA, tags: [] });
    await assignCustomerTag(ANA, 4, 'key-2', given);
    expect(addressOf(given)).toBe(`/v1/admin/crm/customers/${ANA}/tags`);
    expect(initOf(given).body).toBe(JSON.stringify({ tagId: 4 }));
  });

  it('takes a tag off with a POST, never a DELETE, and a new UUIDv4 when no key is given', async () => {
    const removed = answering(404, { detail: 'CUSTOMER_TAG_LINK_NOT_FOUND' });
    await expect(
      removeCustomerTag(ANA, 4, undefined, removed)
    ).resolves.toEqual({ ok: false, reason: 'CUSTOMER_TAG_LINK_NOT_FOUND' });
    expect(addressOf(removed)).toBe(
      `/v1/admin/crm/customers/${ANA}/tags/4/remove`
    );
    expect(initOf(removed).method).toBe('POST');
    expect(initOf(removed).headers['Idempotency-Key']).toMatch(
      /^[0-9a-f-]{36}$/
    );
  });

  it('creates and retires a tag at its path', async () => {
    const created = answering(409, { detail: 'CRM_TAG_SLUG_EXISTS' });
    await expect(
      createCrmTag({ slug: 'mayoreo', name: 'Mayoreo' }, 'key-3', created)
    ).resolves.toEqual({ ok: false, reason: 'CRM_TAG_SLUG_EXISTS' });
    expect(addressOf(created)).toBe('/v1/admin/crm/tags');
    const changed = answering(200, { ...TAG, isActive: false });
    await patchCrmTag(4, { isActive: false }, 'key-4', changed);
    expect(addressOf(changed)).toBe('/v1/admin/crm/tags/4');
    expect(initOf(changed).method).toBe('PATCH');
  });
});
