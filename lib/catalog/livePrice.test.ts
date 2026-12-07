/**
 * FC 085 T2.10 evidence of the price confirmed on load: the price of an item and of an offer in
 * force, the catalog read page by page, and the build's price kept when the API cannot answer.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  fetchLiveProduct,
  fetchShownPrice,
  fetchShownPrices,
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

describe('the prices of the catalog, confirmed against the API', () => {
  it('reads every page of the public catalog until the total', async () => {
    const fetchImpl = answering(
      { items: [item('a', 100), item('b', 200, 300)], total: 3 },
      { items: [item('c', 300)], total: 3 }
    );
    const prices = await fetchShownPrices('es-MX', fetchImpl);
    expect([...(prices as Map<string, unknown>).keys()]).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(prices?.get('b')?.regularPriceMxnCents).toBe(300);
    expect(String(fetchImpl.mock.calls[1][0])).toMatch(
      /\/v1\/catalog\?lang=es-MX&page=2&pageSize=48$/
    );
  });

  it('stops on an empty page, even if the total says otherwise', async () => {
    const fetchImpl = answering({ items: [], total: 5 });
    expect((await fetchShownPrices('en', fetchImpl))?.size).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('gives nothing back when a page fails, so the build keeps its prices', async () => {
    expect(
      await fetchShownPrices(
        'es-MX',
        answering(new Response('', { status: 503 }))
      )
    ).toBeNull();
    expect(
      await fetchShownPrices('es-MX', answering({ items: 'x' }))
    ).toBeNull();
    const offline = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await fetchShownPrices('es-MX', offline)).toBeNull();
  });

  it('reads the price of one product, or nothing', async () => {
    expect(
      await fetchShownPrice(
        'mochila',
        'en',
        answering(item('mochila', 149000, 185000))
      )
    ).toEqual({
      priceMxnCents: 149000,
      priceUsdCents: null,
      regularPriceMxnCents: 185000,
    });
    expect(
      await fetchShownPrice(
        'mochila',
        'en',
        answering(new Response('', { status: 404 }))
      )
    ).toBeNull();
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

  it('gives null when the catalog no longer has it or answers outside the contract', async () => {
    expect(await fetchLiveProduct('x', 'en', answering(404, {}))).toBeNull();
    expect(
      await fetchLiveProduct('x', 'en', answering(200, { sku: 1 }))
    ).toBeNull();
  });
});
