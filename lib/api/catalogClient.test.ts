import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import {
  CatalogNetExhausted,
  fetchCatalog,
  isAllowedApiBase,
  warmCatalogApi,
} from './catalogClient';

const [harness, backpack] = fixture.products.en;
const FIX = fixture.exchangeRate;
const BASE = 'https://apiv1.yekora.mx';

// The listing returns products without their gallery.
function listItem(product: typeof harness) {
  const item: Partial<typeof harness> = { ...product };
  delete item.images;
  return item;
}

/** Fake API: answers each path from a table and records the requests. */
function fakeApi(routes: Record<string, unknown>, status = 200) {
  return vi.fn(async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    const body = routes[url.pathname + url.search];
    return body === undefined
      ? new Response('{}', { status: 404 })
      : new Response(JSON.stringify(body), { status });
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('isAllowedApiBase', () => {
  it.each([
    ['https://apiv1.yekora.mx', true],
    ['http://localhost:3091', true],
    ['http://127.0.0.1:3091', true],
    ['not a url', false],
  ])('%s → %s', (base, allowed) => {
    expect(isAllowedApiBase(base)).toBe(allowed);
  });

  // Insecure schemes are the negatives under test, so they are built by downgrading https.
  it.each(['http:', 'ftp:'])(
    'refuses the production host downgraded to %s',
    (protocol) => {
      const url = new URL(BASE);
      url.protocol = protocol;
      expect(url.protocol).toBe(protocol);
      expect(isAllowedApiBase(url.href)).toBe(false);
    }
  );
});

describe('fetchCatalog', () => {
  it('reads every listing page, then each product detail, validated', async () => {
    const api = fakeApi({
      '/v1/catalog?lang=en&page=1&pageSize=48': {
        items: [listItem(harness)],
        page: 1,
        pageSize: 48,
        total: 2,
        exchangeRate: FIX,
      },
      '/v1/catalog?lang=en&page=2&pageSize=48': {
        items: [listItem(backpack)],
        page: 2,
        pageSize: 48,
        total: 2,
        exchangeRate: FIX,
      },
      '/v1/catalog/e2e-arnes-alpino?lang=en': { ...harness, exchangeRate: FIX },
      '/v1/catalog/e2e-mochila-ligera-28l?lang=en': {
        ...backpack,
        images: [
          {
            path: '/v1/media/cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
            alt: 'Backpack',
          },
        ],
        exchangeRate: FIX,
      },
    });
    const catalog = await fetchCatalog(BASE, 'en', api);
    expect(catalog.exchangeRate).toEqual(FIX);
    expect(catalog.products.map((p) => p.slug)).toEqual([
      'e2e-arnes-alpino',
      'e2e-mochila-ligera-28l',
    ]);
    expect(catalog.products[0].priceUsdCents).toBe(26216);
    expect(catalog.products[1].images).toEqual([
      {
        path: '/v1/media/cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
        alt: 'Backpack',
      },
    ]);
    const [, init] = api.mock.calls[0] as unknown as [URL, RequestInit];
    expect(init.headers).toEqual({ Accept: 'application/json' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('accepts an empty catalog without a FIX (production until K-07)', async () => {
    const api = fakeApi({
      '/v1/catalog?lang=es-MX&page=1&pageSize=48': {
        items: [],
        page: 1,
        pageSize: 48,
        total: 0,
        exchangeRate: null,
      },
    });
    await expect(fetchCatalog(BASE, 'es-MX', api)).resolves.toEqual({
      exchangeRate: null,
      products: [],
    });
    expect(api).toHaveBeenCalledOnce();
  });

  it('stops on an empty page even if the total says more (no endless loop)', async () => {
    const api = fakeApi({
      '/v1/catalog?lang=en&page=1&pageSize=48': {
        items: [],
        page: 1,
        pageSize: 48,
        total: 5,
        exchangeRate: null,
      },
    });
    await expect(fetchCatalog(BASE, 'en', api)).resolves.toMatchObject({
      products: [],
    });
  });

  it('fails the build at once on a refusal that cannot pass (FC 101 T1.1 R=⊥)', async () => {
    const api = fakeApi({ '/v1/catalog?lang=en&page=1&pageSize=48': {} }, 500);
    const sleep = vi.fn(async () => undefined);
    await expect(fetchCatalog(BASE, 'en', api, { sleep })).rejects.toThrow(
      'Catalog API answered 500 for /v1/catalog?lang=en&page=1&pageSize=48'
    );
    expect(api).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('tries a 503 again after 2, 4 and 8 s, then stops the build on the network (FC 101 T1.1 · FC 104 T2.2)', async () => {
    const api = fakeApi({ '/v1/catalog?lang=en&page=1&pageSize=48': {} }, 503);
    const sleep = vi.fn(async () => undefined);
    const onWait = vi.fn();
    const read = fetchCatalog(BASE, 'en', api, { sleep, onWait });
    await expect(read).rejects.toThrow(
      'CATALOG_NET_EXHAUSTED: Catalog API answered 503 for /v1/catalog?lang=en&page=1&pageSize=48 (4 attempts)'
    );
    await expect(read).rejects.toBeInstanceOf(CatalogNetExhausted);
    expect(api).toHaveBeenCalledTimes(4);
    expect(sleep.mock.calls).toEqual([[2_000], [4_000], [8_000]]);
    expect(onWait).toHaveBeenNthCalledWith(
      1,
      '/v1/catalog?lang=en&page=1&pageSize=48: Catalog API answered 503 for /v1/catalog?lang=en&page=1&pageSize=48; attempt 2 of 4 in 2 s'
    );
  });

  it('reads the catalog once the API woke from a timeout and a dropped connection (Node and Bun)', async () => {
    const empty = {
      items: [],
      page: 1,
      pageSize: 48,
      total: 0,
      exchangeRate: null,
    };
    const timeout = Object.assign(new Error('The operation timed out.'), {
      name: 'TimeoutError',
    });
    const api = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(timeout)
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      // Bun, which runs the build, reports the network with a system code.
      .mockRejectedValueOnce(
        Object.assign(new Error('Unable to connect.'), {
          code: 'ConnectionRefused',
        })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(empty)));
    const sleep = vi.fn(async () => undefined);
    await expect(fetchCatalog(BASE, 'en', api, { sleep })).resolves.toEqual({
      exchangeRate: null,
      products: [],
    });
    expect(api).toHaveBeenCalledTimes(4);
  });

  it('never asks an origin that is not allowed', async () => {
    const api = vi.fn<typeof fetch>();
    await expect(
      fetchCatalog('http://evil.example', 'en', api)
    ).rejects.toThrow('CATALOG_ORIGIN_FORBIDDEN');
    expect(api).not.toHaveBeenCalled();
  });

  it('fails the build when the API breaks its contract', async () => {
    const api = fakeApi({
      '/v1/catalog?lang=en&page=1&pageSize=48': {
        items: [{ ...listItem(harness), priceMxnCents: -1 }],
        page: 1,
        pageSize: 48,
        total: 1,
        exchangeRate: FIX,
      },
    });
    await expect(fetchCatalog(BASE, 'en', api)).rejects.toThrow();
  });

  it('rejects an image outside the API media route (only /v1/media/<sha256>)', async () => {
    const api = fakeApi({
      '/v1/catalog?lang=en&page=1&pageSize=48': {
        items: [listItem(harness)],
        page: 1,
        pageSize: 48,
        total: 1,
        exchangeRate: FIX,
      },
      '/v1/catalog/e2e-arnes-alpino?lang=en': {
        ...harness,
        images: [{ path: 'https://evil.example/x.webp', alt: '' }],
        exchangeRate: FIX,
      },
    });
    await expect(fetchCatalog(BASE, 'en', api)).rejects.toThrow();
  });

  it('uses the global fetch by default', async () => {
    vi.stubGlobal(
      'fetch',
      fakeApi({
        '/v1/catalog?lang=en&page=1&pageSize=48': {
          items: [],
          page: 1,
          pageSize: 48,
          total: 0,
          exchangeRate: null,
        },
      })
    );
    await expect(fetchCatalog(BASE, 'en')).resolves.toEqual({
      exchangeRate: null,
      products: [],
    });
  });
});

describe('warmCatalogApi (FC 101 F0)', () => {
  const health = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status });
  const READY = { status: 'ok', version: '0.8.6', db: 'connected' };

  it('asks /health once when the API is awake', async () => {
    const api = vi.fn<typeof fetch>().mockResolvedValue(health(200, READY));
    await warmCatalogApi(BASE, api);
    expect(String(api.mock.calls[0][0])).toBe(`${BASE}/health`);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('waits while the API wakes: a timeout, a 503 without its database, a 200 that is not ready', async () => {
    const timeout = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const api = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(timeout)
      .mockResolvedValueOnce(
        health(503, { status: 'degraded', db: 'unreachable' })
      )
      .mockResolvedValueOnce(new Response('starting', { status: 200 }))
      .mockResolvedValueOnce(health(200, READY));
    const sleep = vi.fn(async () => undefined);
    const onWait = vi.fn();
    await warmCatalogApi(BASE, api, { sleep, onWait });
    expect(api).toHaveBeenCalledTimes(4);
    expect(onWait.mock.calls.map(([line]) => line)).toEqual([
      '/health: aborted; attempt 2 of 4 in 2 s',
      '/health: API not ready: /health answered 503 (status degraded, db unreachable); attempt 3 of 4 in 4 s',
      '/health: API not ready: /health answered 200 (status undefined, db undefined); attempt 4 of 4 in 8 s',
    ]);
  });

  it('stops the build when the API answers but never wakes: not a network failure (FC 104 T2.2)', async () => {
    const api = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        health(200, { status: 'ok', db: 'unreachable' })
      );
    const warm = warmCatalogApi(BASE, api, { sleep: async () => undefined });
    await expect(warm).rejects.toThrow('CATALOG_RETRIES_EXHAUSTED');
    await expect(warm).rejects.not.toBeInstanceOf(CatalogNetExhausted);
    expect(api).toHaveBeenCalledTimes(4);
  });

  it.each([
    [
      'a timeout',
      Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
    ],
    [
      'a refused connection',
      Object.assign(new Error('refused'), { code: 'ConnectionRefused' }),
    ],
    ['a fetch TypeError', new TypeError('fetch failed')],
  ])(
    'marks the build as a network failure when %s outlasts every attempt (FC 104 T2.2)',
    async (_case, error) => {
      const api = vi.fn<typeof fetch>().mockRejectedValue(error);
      const warm = warmCatalogApi(BASE, api, { sleep: async () => undefined });
      await expect(warm).rejects.toThrow(
        /^CATALOG_NET_EXHAUSTED: .+ \(4 attempts\)$/
      );
      await expect(warm).rejects.toBeInstanceOf(CatalogNetExhausted);
      expect(api).toHaveBeenCalledTimes(4);
    }
  );

  it('marks a gateway that answers 502 on /health every time as a network failure (FC 104 T2.2)', async () => {
    const api = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => health(502, {}));
    await expect(
      warmCatalogApi(BASE, api, { sleep: async () => undefined })
    ).rejects.toBeInstanceOf(CatalogNetExhausted);
  });

  it('stops at once on a 4xx', async () => {
    const api = vi.fn<typeof fetch>().mockResolvedValue(health(404, {}));
    await expect(warmCatalogApi(BASE, api)).rejects.toThrow(
      'Catalog API answered 404 for /health'
    );
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('waits with a real timer and the global fetch by default', async () => {
    vi.useFakeTimers();
    const api = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(health(503, {}))
      .mockResolvedValueOnce(health(200, READY));
    vi.stubGlobal('fetch', api);
    const warmed = warmCatalogApi(BASE);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(warmed).resolves.toBeUndefined();
    expect(api).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
