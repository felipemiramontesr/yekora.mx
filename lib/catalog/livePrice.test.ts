/**
 * FC 085 T2.10 and FC 128 evidence of what the page confirms on load: the price of an item and of
 * an offer in force, the live catalog read once, and nothing when the API cannot answer.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  builtAvailability,
  fetchLiveCatalog,
  fetchLiveCatalogItem,
  fetchLiveProduct,
  shownPriceOf,
} from './livePrice';

const answering = (...bodies: unknown[]) => {
  const queue = [...bodies];
  return vi.fn<typeof fetch>(async () => {
    const next = queue.shift();
    return next instanceof Response ? next : new Response(JSON.stringify(next));
  });
};
const item = (slug: string, price: number, regular: number | null = null) => ({
  slug,
  priceMxnCents: price,
  priceUsdCents: null,
  regularPriceMxnCents: regular,
});

describe('the price an item shows (FC 085 T2.10)', () => {
  it('keeps the regular price only while it is above the price', () => {
    expect(shownPriceOf(item('a', 149000, 185000))).toEqual({
      priceMxnCents: 149000,
      priceUsdCents: null,
      regularPriceMxnCents: 185000,
    });
    expect(
      shownPriceOf(item('a', 185000, 185000)).regularPriceMxnCents
    ).toBeNull();
    expect(
      shownPriceOf({ priceMxnCents: 100, priceUsdCents: 5 })
        .regularPriceMxnCents
    ).toBeNull();
  });
});

describe('the availability of a product of the build (FC 128)', () => {
  it('is its word, or what an older snapshot said of its stock', () => {
    expect(builtAvailability({ inStock: true, availability: 'low' })).toBe(
      'low'
    );
    expect(builtAvailability({ inStock: true })).toBe('ok');
    expect(builtAvailability({ inStock: false })).toBe('none');
  });
});

describe('the live catalog (FC 128)', () => {
  const live = (slug: string, more: object = {}) => ({
    ...item(slug, 149000, 185000),
    promoEndsAt: '2100-01-01T00:00:00.000Z',
    availability: 'low',
    ...more,
  });

  it('gives price, availability and stars by slug, from one request', async () => {
    const fetchImpl = answering({
      items: [
        live('a', { reviewSummary: { averageRating: 4.3, reviewCount: 3 } }),
        live('b'),
      ],
      complete: true,
    });
    const view = await fetchLiveCatalog(fetchImpl);
    const shown = {
      priceMxnCents: 149000,
      priceUsdCents: null,
      regularPriceMxnCents: 185000,
    };
    expect(view?.complete).toBe(true);
    expect([...(view?.entries ?? [])]).toEqual([
      ['a', { shown, availability: 'low', rating: { average: 4.3, count: 3 } }],
      ['b', { shown, availability: 'low' }],
    ]);
    expect(String(fetchImpl.mock.calls[0][0])).toMatch(/\/v1\/catalog\/live$/);
  });

  it('shares a request under way, and asks again once it ended (T2.4)', async () => {
    const body = { items: [], complete: true };
    const fetchImpl = answering(body, body, body);
    const [first, second] = await Promise.all([
      fetchLiveCatalogItem('a', fetchImpl),
      fetchLiveCatalogItem('a', fetchImpl),
      fetchLiveCatalogItem('b', fetchImpl),
    ]);
    expect(first).toBe(second);
    expect(fetchImpl.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringMatching(/live\?slug=a$/),
      expect.stringMatching(/live\?slug=b$/),
    ]);
    await fetchLiveCatalogItem('a', fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('gives nothing back when the API cannot answer within the contract (T1.3)', async () => {
    const offline = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    for (const fetchImpl of [
      answering(new Response('', { status: 503 })),
      answering({ items: [live('a', { availability: 'plenty' })] }),
      offline,
    ]) {
      expect(await fetchLiveCatalog(fetchImpl)).toBeNull();
    }
  });
});

describe('fetchLiveProduct (FC 093 F2)', () => {
  const answering = (status: number, body: unknown) =>
    vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify(body), { status })
    );

  it('gives the product as the catalog has it now, with the price in force', async () => {
    const fetchImpl = answering(200, {
      sku: 'TENT-1',
      slug: 'tienda',
      name: 'Tienda',
      inStock: true,
      priceMxnCents: 80000,
      priceUsdCents: null,
      regularPriceMxnCents: 100000,
    });
    expect(await fetchLiveProduct('tienda', 'es-MX', fetchImpl)).toEqual({
      sku: 'TENT-1',
      slug: 'tienda',
      name: 'Tienda',
      inStock: true,
      shown: {
        priceMxnCents: 80000,
        priceUsdCents: null,
        regularPriceMxnCents: 100000,
      },
    });
    expect(String(fetchImpl.mock.calls[0][0])).toContain(
      '/v1/catalog/tienda?lang=es-MX'
    );
  });

  it('says the family of a variant and what tells it apart there (FC 148)', async () => {
    const boot = {
      sku: 'BOTA-26',
      slug: 'bota-negro-26',
      name: 'Bota — Negro, 26',
      inStock: true,
      priceMxnCents: 80000,
      priceUsdCents: null,
      regularPriceMxnCents: null,
      familySlug: 'bota',
    };
    const read = async (extra: object) =>
      (
        await fetchLiveProduct(
          'bota-negro-26',
          'es-MX',
          answering(200, { ...boot, ...extra })
        )
      )?.family;
    expect(
      await read({
        familyName: 'Bota',
        variantValues: [{ valueName: 'Negro' }, { valueName: '26' }],
      })
    ).toEqual({ slug: 'bota', name: 'Bota', variant: 'Negro, 26' });
    expect(await read({})).toEqual({
      slug: 'bota',
      name: 'Bota — Negro, 26',
      variant: '',
    });
  });

  it('gives null when the catalog no longer has it or answers outside the contract', async () => {
    expect(await fetchLiveProduct('x', 'en', answering(404, {}))).toBeNull();
    expect(
      await fetchLiveProduct('x', 'en', answering(200, { sku: 1 }))
    ).toBeNull();
  });
});
