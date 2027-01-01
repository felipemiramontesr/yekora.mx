import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app';
import { loadConfig } from './config';
import type { AutoPublish } from './services/autoPublish';
import type { ProductRow, PropertyRow } from './services/catalog';
import type { Db, Transactional } from './services/db';
import type { CurrentRate } from './services/exchangeRate';

const config = loadConfig({
  DB_HOST: '127.0.0.1',
  DB_USER: 'root',
  DB_NAME: 'yekora_dev',
});
const FIX: CurrentRate = {
  series: 'SF43718',
  date: '2026-10-16',
  rate: '18.5000',
};

const tent: ProductRow = {
  sku: 'DEV-0002',
  slug: 'tienda-expedicion',
  name_es: 'Tienda de expedición',
  name_en: 'Expedition tent',
  description_es: 'Cuatro estaciones.',
  description_en: 'Four seasons.',
  price_mxn_cents: 485000,
  effective_price_mxn_cents: 485000,
  promo_ends_at: null,
  stock: 0,
  allows_return: 1,
  created_at: new Date('2026-12-01T15:30:00Z'),
  discipline: 'montana',
  discipline_name_es: 'Montaña',
  discipline_name_en: 'Mountaineering',
  brand: 'cumbre',
  brand_name: 'Cumbre',
  product_type: 'refugio',
  product_type_name_es: 'Refugio',
  product_type_name_en: 'Shelter',
  family_slug: null,
  family_name_es: null,
  family_name_en: null,
};
const SIDE = 'a'.repeat(64);
const SOLE = 'b'.repeat(64);
/** The 300 px and 2000 px versions of the side photo (FC 117); the sole one has none. */
const SIDE_THUMB = 'c'.repeat(64);
const SIDE_ZOOM = 'd'.repeat(64);
/** Gallery of the tent: one image with alt texts, one without (FC 029 F1). */
const gallery = [
  {
    sha256: SIDE,
    thumb_sha256: SIDE_THUMB as string | null,
    zoom_sha256: SIDE_ZOOM as string | null,
    alt_text_es: 'Costado',
    alt_text_en: 'Side',
  },
  {
    sha256: SOLE,
    thumb_sha256: null,
    zoom_sha256: null,
    alt_text_es: null,
    alt_text_en: null,
  },
];

/** A property of the tent: one value of an active group (FC 048). */
const material: PropertyRow = {
  group_code: 'material',
  group_name_es: 'Material',
  group_name_en: 'Material',
  is_filterable: 1,
  role: 'descriptive',
  is_ordered: 0,
  value_code: 'nylon',
  value_es: 'Nailon',
  value_en: 'Nylon',
  axis_order: null,
};

/** In-memory catalog behind the Db port: one product, its gallery and its properties. */
function catalogDb(
  products: ProductRow[] = [tent],
  media: typeof gallery = [],
  properties: PropertyRow[] = [material],
  reviews: { stars: { rating: number; n: number }[]; recent: unknown[] } = {
    stars: [],
    recent: [],
  }
): Db & Transactional {
  return {
    async query<Row>(sql: string, params: readonly unknown[] = []) {
      // FC 094: the reviews of the product, answered by the opening of each statement.
      if (sql.startsWith('SELECT id FROM products WHERE slug'))
        return products
          .filter((row) => row.slug === params[0])
          .map(() => ({ id: 1 })) as Row[];
      if (sql.startsWith('SELECT rating, COUNT')) return reviews.stars as Row[];
      if (sql.startsWith('SELECT r.id, r.rating, r.title'))
        return reviews.recent as Row[];
      if (sql.startsWith('SELECT COUNT'))
        return [{ total: products.length }] as Row[];
      if (sql.startsWith('SELECT m.media_sha256')) return media as Row[];
      // FC 114: the tent has its main discipline and another one.
      if (sql.includes('FROM products p JOIN product_categories'))
        return [
          { slug: 'campismo', name_es: 'Campismo', name_en: 'Camping' },
          { slug: 'montana', name_es: 'Montaña', name_en: 'Mountaineering' },
        ] as Row[];
      if (sql.includes('FROM products p JOIN product_facet_links'))
        return (params[0] === tent.slug ? properties : []) as Row[];
      if (sql.includes('WHERE p.slug = ?')) {
        return products.filter((row) => row.slug === params[0]) as Row[];
      }
      return products as Row[];
    },
    ping: async () => undefined,
    // Runs the work on this same fake: no real transaction is needed in memory.
    transaction(work) {
      return work(this);
    },
    close: async () => undefined,
  };
}

let app: FastifyInstance;

async function makeApp(
  db: Db & Transactional = catalogDb(),
  rate: () => Promise<CurrentRate | null> = async () => FIX,
  logger = false
) {
  app = await buildApp({ config, db, rate, logger });
  return app;
}

// Pay Fastify's cold start (plugin loading, first route compile) once, with its own budget, so
// a loaded machine or CI runner cannot time out the first test while each test keeps 5 s.
beforeAll(async () => {
  await (await makeApp()).inject('/health');
  await app.close();
}, 30_000);

afterEach(async () => {
  await app.close();
});

describe('route contract guard (FC 027 Q03, T2.6)', () => {
  it('refuses to register a route that is not in the API contract', async () => {
    const built = await makeApp();
    expect(() => built.get('/v1/undeclared', async () => ({}))).toThrow(
      'Route GET /v1/undeclared is not in apps/api/src/contract.ts'
    );
    expect(() =>
      built.route({
        method: ['GET', 'DELETE'],
        url: '/v1/catalog',
        handler: async () => ({}),
      })
    ).toThrow('Route DELETE /v1/catalog is not in apps/api/src/contract.ts');
  });
});

describe('GET /v1/catalog/live (FC 128)', () => {
  const plain = {
    slug: 'tienda-expedicion',
    price_mxn_cents: 485000,
    promo_price_mxn_cents: null as number | null,
    promo_ends_at: null as Date | null,
    stock: '3',
    rating_sum: null as string | null,
    rating_count: null as string | null,
    next_start: null,
    next_end: null,
  };
  const offered = {
    ...plain,
    slug: 'mochila-30',
    promo_price_mxn_cents: 400000,
    promo_ends_at: new Date('2100-01-01T00:00:00.000Z'),
    stock: 5,
    rating_sum: '13',
    rating_count: '3',
  };
  /** The catalog of these tests, counting how often the live statement runs. */
  function liveDb() {
    const reads = { live: 0 };
    const base = catalogDb();
    const db: Db & Transactional = {
      ...base,
      async query<Row>(sql: string, params: readonly unknown[] = []) {
        if (!sql.includes('AS next_start')) return base.query<Row>(sql, params);
        reads.live += 1;
        return [plain, offered] as Row[];
      },
    };
    return { db, reads };
  }
  const TENT = {
    slug: 'tienda-expedicion',
    priceMxnCents: 485000,
    priceUsdCents: 26216,
    regularPriceMxnCents: null,
    promoEndsAt: null,
    availability: 'low',
  };

  it('answers price, availability in one word and stars, never a number of units', async () => {
    const { db } = liveDb();
    const res = await (await makeApp(db)).inject('/v1/catalog/live');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [
        TENT,
        {
          slug: 'mochila-30',
          priceMxnCents: 400000,
          priceUsdCents: 21622,
          regularPriceMxnCents: 485000,
          promoEndsAt: '2100-01-01T00:00:00.000Z',
          availability: 'ok',
          reviewSummary: { averageRating: 4.3, reviewCount: 3 },
        },
      ],
      complete: true,
    });
    expect(res.headers['cache-control']).toMatch(/^public, max-age=1[0-5]$/);
  });

  it('answers one product from the same read, and nothing for one that is not on sale', async () => {
    const { db, reads } = liveDb();
    await makeApp(db, async () => null);
    const one = await app.inject('/v1/catalog/live?slug=tienda-expedicion');
    expect(one.json()).toEqual({
      items: [{ ...TENT, priceUsdCents: null }],
      complete: true,
    });
    const gone = await app.inject('/v1/catalog/live?slug=retirada');
    expect(gone.json()).toEqual({ items: [], complete: true });
    expect(reads.live).toBe(1);
  });

  it('rejects a slug that cannot be one with a 400 problem', async () => {
    const res = await (
      await makeApp()
    ).inject("/v1/catalog/live?slug=x'%20OR%201=1");
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toContain('application/problem+json');
  });

  it('reads again after a saved change of the console, and only then', async () => {
    const { db, reads } = liveDb();
    await makeApp(db);
    // The hook looks at the method, the path and the answer; the real routes need a session.
    app.addHook('onRequest', async (request, reply) => {
      const answer = request.headers['x-answer'];
      if (answer) return reply.code(Number(answer)).send({});
    });
    const after = async (
      method: 'GET' | 'POST',
      url: string,
      answer: string
    ) => {
      await app.inject({ method, url, headers: { 'x-answer': answer } });
      await app.inject('/v1/catalog/live');
      return reads.live;
    };
    expect(await after('GET', '/v1/catalog', '200')).toBe(1);
    expect(await after('POST', '/v1/admin/pricing/promotions', '400')).toBe(1);
    expect(await after('GET', '/v1/admin/pricing/promotions', '200')).toBe(1);
    expect(await after('POST', '/v1/cart/quote', '200')).toBe(1);
    expect(await after('POST', '/v1/admin/pricing/promotions', '201')).toBe(2);
    expect(await after('POST', '/v1/admin/catalog/products', '201')).toBe(3);
  });
});

describe('an edit of the catalog waits to be published (FC 130 T1.2)', () => {
  it('is noted once per saved edit, and nothing else is', async () => {
    const markEditorialPending = vi.fn(async () => undefined);
    app = await buildApp({
      config,
      db: catalogDb(),
      rate: async () => FIX,
      logger: false,
      autoPublish: { markEditorialPending } as unknown as AutoPublish,
    });
    app.addHook('onRequest', async (request, reply) =>
      reply.code(Number(request.headers['x-answer'])).send({})
    );
    const answer = (method: 'GET' | 'POST', url: string, status: string) =>
      app.inject({ method, url, headers: { 'x-answer': status } });
    await answer('GET', '/v1/admin/catalog/products', '200');
    await answer('POST', '/v1/admin/catalog/products', '409');
    await answer('POST', '/v1/admin/catalog/publish', '202');
    await answer('POST', '/v1/admin/pricing/promotions', '201');
    expect(markEditorialPending).not.toHaveBeenCalled();
    await answer('POST', '/v1/admin/catalog/products', '201');
    expect(markEditorialPending).toHaveBeenCalledOnce();
  });
});

describe('GET /health', () => {
  it('reports the version, the deployed SHA and the database', async () => {
    const res = await (await makeApp()).inject('/health');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'ok',
      version: '0.8.6',
      sha: 'dev',
      db: 'connected',
    });
  });

  it('answers 503 degraded when the database is unreachable', async () => {
    const db = {
      ...catalogDb(),
      ping: vi.fn(async () => Promise.reject(new Error('down'))),
    };
    const res = await (await makeApp(db)).inject('/health');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ status: 'degraded', db: 'unreachable' });
  });

  it('sends the Helmet security headers', async () => {
    const res = await (await makeApp()).inject('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['content-security-policy']).toBeDefined();
  });
});

describe('CORS', () => {
  it('allows the public site', async () => {
    const res = await (
      await makeApp()
    ).inject({
      url: '/health',
      headers: { origin: 'https://yekora.mx' },
    });
    expect(res.headers['access-control-allow-origin']).toBe(
      'https://yekora.mx'
    );
  });

  it('does not allow any other origin', async () => {
    const res = await (
      await makeApp()
    ).inject({
      url: '/health',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('GET /v1/catalog', () => {
  it('lists products in Spanish by default with the USD reference and the FIX used', async () => {
    const res = await (await makeApp()).inject('/v1/catalog');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [
        {
          sku: 'DEV-0002',
          slug: 'tienda-expedicion',
          name: 'Tienda de expedición',
          description: 'Cuatro estaciones.',
          discipline: 'montana',
          disciplineName: 'Montaña',
          disciplines: ['montana', 'campismo'],
          disciplineNames: ['Montaña', 'Campismo'],
          brand: 'cumbre',
          brandName: 'Cumbre',
          productType: 'refugio',
          productTypeName: 'Refugio',
          properties: [
            {
              groupCode: 'material',
              groupName: 'Material',
              valueCode: 'nylon',
              valueName: 'Nailon',
              isFilterable: true,
              role: 'descriptive',
              isOrdered: false,
            },
          ],
          priceMxnCents: 485000,
          priceUsdCents: 26216,
          regularPriceMxnCents: null,
          promoEndsAt: null,
          inStock: false,
          availability: 'none',
          allowsReturn: true,
          createdAt: '2026-12-01T15:30:00.000Z',
          featuredDiscipline: null,
          featuredUntil: null,
        },
      ],
      page: 1,
      pageSize: 24,
      total: 1,
      exchangeRate: FIX,
    });
  });

  it('answers in English, honoring filters and paging', async () => {
    const res = await (
      await makeApp()
    ).inject(
      '/v1/catalog?lang=en&discipline=montana&sort=price_asc&page=2&pageSize=12'
    );
    expect(res.json()).toMatchObject({
      items: [
        {
          name: 'Expedition tent',
          description: 'Four seasons.',
          disciplineName: 'Mountaineering',
          properties: [{ groupName: 'Material', valueName: 'Nylon' }],
        },
      ],
      page: 2,
      pageSize: 12,
    });
  });

  it('is an empty, normal answer while the catalog is empty, in MXN only without a FIX', async () => {
    const res = await (
      await makeApp(catalogDb([]), async () => null)
    ).inject('/v1/catalog');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [],
      page: 1,
      pageSize: 24,
      total: 0,
      exchangeRate: null,
    });
  });

  it('shows no USD price when there is no FIX', async () => {
    const res = await (
      await makeApp(catalogDb(), async () => null)
    ).inject('/v1/catalog');
    expect(res.json().items[0].priceUsdCents).toBeNull();
  });

  it.each([
    'discipline=Montana',
    "discipline=x' OR 1=1 --",
    'sort=random',
    'lang=fr',
    'page=0',
    'pageSize=49',
  ])('rejects %s with a 400 problem', async (query) => {
    const res = await (await makeApp()).inject(`/v1/catalog?${query}`);
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json()).toMatchObject({ status: 400, title: 'Invalid query' });
  });
});

describe('GET /v1/catalog/:slug', () => {
  it('names the family of a variant and its value of each axis, in their order (FC 148)', async () => {
    const axis = (code: string, order: number): PropertyRow => ({
      ...material,
      group_code: code,
      role: 'variant_axis',
      value_code: `${code}-1`,
      axis_order: order,
    });
    const variant = {
      ...tent,
      family_slug: 'tiendas',
      family_name_es: 'Tiendas',
      family_name_en: 'Tents',
    };
    const app = await makeApp(
      catalogDb([variant], gallery, [
        axis('talla', 1),
        material,
        axis('color', 0),
      ])
    );
    const read = async (lang: string) =>
      (await app.inject(`/v1/catalog/tienda-expedicion?lang=${lang}`)).json();
    expect(await read('es-MX')).toMatchObject({
      familySlug: 'tiendas',
      familyName: 'Tiendas',
      variantValues: [
        { groupCode: 'color', valueCode: 'color-1', valueName: 'Nailon' },
        { groupCode: 'talla', valueCode: 'talla-1' },
      ],
    });
    expect(await read('en')).toMatchObject({ familyName: 'Tents' });
  });

  it('shows the offer in force: what the buyer pays now, the regular price and when it ends (FC 085)', async () => {
    const offered = {
      ...tent,
      effective_price_mxn_cents: 399000,
      promo_ends_at: new Date('2026-12-31T06:00:00Z'),
    };
    const res = await (
      await makeApp(catalogDb([offered], gallery))
    ).inject('/v1/catalog/tienda-expedicion');
    expect(res.json()).toMatchObject({
      priceMxnCents: 399000,
      priceUsdCents: 21568,
      regularPriceMxnCents: 485000,
      promoEndsAt: '2026-12-31T06:00:00.000Z',
    });
  });

  it('returns the product in Spanish with its gallery by digest (FC 029 F1)', async () => {
    const res = await (
      await makeApp(catalogDb([tent], gallery))
    ).inject('/v1/catalog/tienda-expedicion');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      name: 'Tienda de expedición',
      priceUsdCents: 26216,
      exchangeRate: FIX,
    });
    // FC 117: each version by its digest, and none named when the photo has none.
    expect(res.json().images).toEqual([
      {
        path: `/v1/media/${SIDE}`,
        thumbPath: `/v1/media/${SIDE_THUMB}`,
        zoomPath: `/v1/media/${SIDE_ZOOM}`,
        alt: 'Costado',
      },
      { path: `/v1/media/${SOLE}`, alt: 'Tienda de expedición' },
    ]);
  });

  it('returns the product in English, in MXN only without a FIX', async () => {
    const res = await (
      await makeApp(catalogDb([tent], gallery), async () => null)
    ).inject('/v1/catalog/tienda-expedicion?lang=en');
    expect(res.json()).toMatchObject({
      name: 'Expedition tent',
      priceUsdCents: null,
      images: [
        { path: `/v1/media/${SIDE}`, alt: 'Side' },
        { path: `/v1/media/${SOLE}`, alt: 'Expedition tent' },
      ],
      exchangeRate: null,
    });
  });

  it('says nothing of ratings without reviews, and carries the average, the count and the latest with them (FC 094)', async () => {
    const without = await (
      await makeApp(catalogDb([tent], gallery))
    ).inject('/v1/catalog/tienda-expedicion');
    expect(without.json()).not.toHaveProperty('reviewSummary');
    await app.close();
    const recent = {
      id: 4,
      rating: 5,
      title: 'Muy buena',
      body: 'Cumple lo que promete',
      display_name: 'Ana F.',
      created_at: new Date('2026-12-01T10:00:00Z'),
    };
    const rated = await (
      await makeApp(
        catalogDb([tent], gallery, [material], {
          stars: [
            { rating: 5, n: 1 },
            { rating: 4, n: 1 },
          ],
          recent: [recent],
        })
      )
    ).inject('/v1/catalog/tienda-expedicion');
    expect(rated.json().reviewSummary).toMatchObject({
      averageRating: 4.5,
      reviewCount: 2,
      recentReviews: [{ id: 4, displayName: 'Ana F.', verified: true }],
    });
  });

  it('returns an empty gallery when the product has no image', async () => {
    const res = await (await makeApp()).inject('/v1/catalog/tienda-expedicion');
    expect(res.json()).toMatchObject({ images: [] });
  });

  it.each([
    '/v1/catalog/Tienda_Expedicion',
    '/v1/catalog/tienda-expedicion?lang=fr',
  ])('rejects %s with a 400 problem', async (url) => {
    const res = await (await makeApp()).inject(url);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ status: 400, title: 'Invalid request' });
  });

  it('answers 404 for an unknown product', async () => {
    const res = await (await makeApp()).inject('/v1/catalog/no-existe');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({
      status: 404,
      title: 'Product not found',
    });
  });
});

describe('GET /v1/exchange-rate', () => {
  it('returns the FIX in use', async () => {
    const res = await (await makeApp()).inject('/v1/exchange-rate');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(FIX);
  });

  it('answers 503 while no FIX has ever been stored', async () => {
    const res = await (
      await makeApp(catalogDb(), async () => null)
    ).inject('/v1/exchange-rate');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      status: 503,
      title: 'Exchange rate unavailable',
    });
  });
});

describe('errors', () => {
  it('answers 404 problem+json for an unknown route', async () => {
    const res = await (await makeApp()).inject('/v1/nope');
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json()).toEqual({
      type: 'about:blank',
      title: 'Not found',
      status: 404,
    });
  });

  it.each([
    ['an unexpected failure', new Error('connect ECONNREFUSED 10.0.0.5:3306')],
    [
      'an upstream 5xx',
      Object.assign(new Error('pool exhausted'), { statusCode: 502 }),
    ],
  ])('hides %s behind a generic 500', async (_case, failure) => {
    const db = {
      ...catalogDb(),
      query: async () => {
        throw failure;
      },
    };
    const res = await (
      await makeApp(db as Db & Transactional)
    ).inject('/v1/catalog');
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      type: 'about:blank',
      title: 'Internal error',
      status: 500,
    });
    expect(res.body).not.toContain('ECONNREFUSED');
    expect(res.body).not.toContain('pool');
  });

  it('rate-limits each client to 120 requests per minute with a 429 problem', async () => {
    await makeApp();
    for (let i = 0; i < 120; i++) {
      expect((await app.inject('/health')).statusCode).toBe(200);
    }
    const res = await app.inject('/health');
    expect(res.statusCode).toBe(429);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json()).toMatchObject({ status: 429 });
  });

  it('logs JSON with the authorization and cookie headers redacted', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    await (
      await makeApp(catalogDb(), async () => FIX, true)
    ).inject({
      url: '/health',
      headers: { authorization: 'Bearer s3cret', cookie: 'sid=s3cret' },
    });
    const logged = write.mock.calls.map(([chunk]) => String(chunk)).join('');
    write.mockRestore();
    expect(logged).toContain('"url":"/health"');
    expect(logged).not.toContain('s3cret');
  });

  it('logs what someone searched as redacted, never the words (FC 105 A09)', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    await (
      await makeApp(catalogDb(), async () => FIX, true)
    ).inject({ url: '/health?q=maria%40correo.mx&limit=5&search=Lopez' });
    const logged = write.mock.calls.map(([chunk]) => String(chunk)).join('');
    write.mockRestore();
    expect(logged).toContain(
      '"url":"/health?q=[REDACTED]&limit=5&search=[REDACTED]"'
    );
    expect(logged).not.toContain('maria');
    expect(logged).not.toContain('Lopez');
  });
});

describe('payment processors (FC 012 wiring)', () => {
  const checkoutSecrets = {
    CHECKOUT_PII_KEY: Buffer.alloc(32, 3).toString('base64'),
    CUSTOMER_EMAIL_HMAC_PEPPER: 'e'.repeat(32),
    ORDER_TOKEN_PEPPER: 't'.repeat(32),
  };

  /** No orders at all: enough for requests that stop in T1.1 or find nothing. */
  const emptyDb: Db & Transactional = {
    ...catalogDb(),
    query: async <Row>() => [] as Row[],
    transaction(work) {
      return work(this);
    },
  };

  async function paymentsApp(env: Record<string, string> = {}) {
    app = await buildApp({
      config: loadConfig({
        DB_HOST: '127.0.0.1',
        DB_USER: 'root',
        DB_NAME: 'yekora_dev',
        ...checkoutSecrets,
        ...env,
      }),
      db: emptyDb,
      rate: async () => FIX,
      logger: false,
    });
    return app;
  }

  /** Status of a checkout that stops in T1.1: 503 when K = ⊥, 400 once the processor exists. */
  async function checkoutStatus(env: Record<string, string>, method: string) {
    const res = await (
      await paymentsApp(env)
    ).inject({
      method: 'POST',
      url: '/v1/checkout',
      payload: { method },
    });
    await app.close();
    return res.statusCode;
  }

  it('builds only the processors whose secrets are configured', async () => {
    const stripe = {
      STRIPE_SECRET_KEY: 'sk_test_1',
      STRIPE_WEBHOOK_SECRET: 'whsec_1',
    };
    const mercadoPago = {
      MP_ACCESS_TOKEN: 'TEST-1',
      MP_WEBHOOK_SECRET: 'mp_1',
    };
    const statuses = [
      await checkoutStatus(stripe, 'CARD'),
      await checkoutStatus(stripe, 'SPEI'),
      await checkoutStatus(mercadoPago, 'OXXO'),
      await checkoutStatus(mercadoPago, 'MERCADO_PAGO_BALANCE'),
    ];
    expect(statuses).toEqual([400, 503, 503, 400]);
    app = await buildApp({
      config,
      db: catalogDb(),
      rate: async () => FIX,
      logger: false,
    });
  });

  it('reads orders with the real clock by default', async () => {
    const res = await (
      await paymentsApp()
    ).inject({
      url: '/v1/orders/YEK-2026-AB12CD34',
      headers: { authorization: `Bearer ${'k'.repeat(43)}` },
    });
    expect(res.statusCode).toBe(404);
  });
});
