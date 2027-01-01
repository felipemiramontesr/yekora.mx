/**
 * FC 107 F1 evidence (T2.2 · T2.3): the snapshot the API publishes is exactly what the build used
 * to read from its routes, over every page and both languages; the sync runs C1 before C2, never
 * C2 when C1 failed, and asks GitHub nothing while the catalog stays the same.
 */
import { describe, expect, it, vi } from 'vitest';
import { fetchCatalog } from '../../../../lib/api/catalogClient';
import { catalogSha256 } from '../../../../lib/catalog/snapshotEnvelope';
import { snapshotFrom } from '../../../../lib/catalog/snapshot';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import type { DisciplineRow, ProductRow } from './catalog';
import { assembleCatalogSnapshot } from './catalogAssembly';
import { createCatalogSync } from './catalogSnapshot';
import type { Db, Transactional } from './db';

const SHA = 'c'.repeat(40);
/** 23:30 of 30 December in Mexico City, already the 31st in UTC. */
const LATE = new Date('2026-12-31T05:30:00Z');
const RATE = { series: 'SF43718', date: '2026-12-16', rate: '18.5000' };

const row = (index: number): ProductRow => ({
  sku: `SKU-${String(index).padStart(3, '0')}`,
  slug: `product-${index}`,
  name_es: `Producto ${String(index).padStart(3, '0')}`,
  name_en: `Product ${String(index).padStart(3, '0')}`,
  description_es: 'Descripción',
  description_en: 'Description',
  price_mxn_cents: 100_000 + index,
  effective_price_mxn_cents: 100_000 + index,
  promo_ends_at: null,
  stock: index % 3,
  allows_return: 1,
  created_at: new Date('2026-12-01T15:30:00Z'),
  discipline: 'equitation',
  discipline_name_es: 'Equitación',
  discipline_name_en: 'Equitation',
  brand: null,
  brand_name: null,
  product_type: null,
  product_type_name_es: null,
  product_type_name_en: null,
  family_slug: null,
  family_name_es: null,
  family_name_en: null,
});

/** A database with these products; `retired` vanish between the listing and their detail. */
function catalogDb(
  rows: ProductRow[],
  retired: readonly string[] = [],
  linked: readonly DisciplineRow[] = []
): Db & Transactional {
  return {
    async query<Row>(text: string, params: readonly unknown[] = []) {
      if (text.startsWith('SELECT COUNT(*) AS total')) {
        return [{ total: rows.length }] as Row[];
      }
      if (text.startsWith('SELECT p.sku') && text.includes('LIMIT ?')) {
        const [limit, offset] = params.slice(-2) as number[];
        return rows.slice(offset, offset + limit) as Row[];
      }
      if (text.startsWith('SELECT p.sku')) {
        const slug = params[0] as string;
        return rows.filter(
          (product) => product.slug === slug && !retired.includes(slug)
        ) as Row[];
      }
      if (text.startsWith('SELECT c.slug, c.name_es')) return linked as Row[];
      if (text.startsWith('SELECT m.media_sha256')) {
        return [
          {
            sha256: 'd'.repeat(64),
            thumb_sha256: null,
            zoom_sha256: 'e'.repeat(64),
            alt_text_es: null,
            alt_text_en: 'Photo',
          },
        ] as Row[];
      }
      return [] as Row[];
    },
    ping: async () => undefined,
    transaction(work) {
      return work(this);
    },
    close: async () => undefined,
  };
}

const deps = (
  rows: ProductRow[],
  retired: readonly string[] = [],
  linked: readonly DisciplineRow[] = [],
  at: Date = LATE
) => ({
  db: catalogDb(rows, retired, linked),
  rate: async () => RATE,
  now: () => at,
});

describe('assembleCatalogSnapshot (FC 107 C1)', () => {
  it('is the catalog the build read from GET /v1/catalog and /v1/catalog/:slug, over every page', async () => {
    const rows = Array.from({ length: 50 }, (_, index) => row(index + 1));
    const app = await buildApp({
      config: loadConfig({
        DB_HOST: '127.0.0.1',
        DB_USER: 'root',
        DB_NAME: 'yekora_dev',
      }),
      ...deps(rows),
      logger: false,
    });
    await app.ready();
    // The reader the CI used until FC 107, served by this API in memory.
    const served = (async (url: URL) => {
      const answer = await app.inject({
        method: 'GET',
        url: `${url.pathname}${url.search}`,
      });
      return new Response(answer.body, { status: answer.statusCode });
    }) as unknown as typeof fetch;
    const base = 'http://127.0.0.1:3001';
    const read = snapshotFrom(
      await fetchCatalog(base, 'es-MX', served),
      await fetchCatalog(base, 'en', served)
    );
    await app.close();

    const snapshot = await assembleCatalogSnapshot(deps(rows));
    expect(snapshot).toEqual(read);
    expect(snapshot.products['es-MX']).toHaveLength(50);
    expect(snapshot.products.en[0]).toMatchObject({
      name: 'Product 001',
      // FC 117: the zoom travels into the snapshot; a thumbnail the photo lacks stays out.
      images: [
        {
          path: `/v1/media/${'d'.repeat(64)}`,
          zoomPath: `/v1/media/${'e'.repeat(64)}`,
          alt: 'Photo',
        },
      ],
    });
    expect(snapshot.products.en[0].images[0]).not.toHaveProperty('thumbPath');
    expect(snapshot.products['es-MX'][0].images[0].alt).toBe('Producto 001');
    expect(snapshot.exchangeRate).toEqual(RATE);
    expect(catalogSha256(snapshot)).toBe(catalogSha256(read));
  }, 30_000);

  it('leaves out a product retired between the listing and its detail', async () => {
    const snapshot = await assembleCatalogSnapshot(
      deps([row(1), row(2)], ['product-2'])
    );
    expect(snapshot.products.en.map(({ slug }) => slug)).toEqual(['product-1']);
  });

  it('carries every discipline of a product in each language, the main one first and once, even without its row (FC 114 T2.1)', async () => {
    const none = { is_featured: 0, featured_until: null };
    const surf = { slug: 'surf', name_es: 'Surf', name_en: 'Surfing', ...none };
    const main = {
      slug: 'equitation',
      name_es: 'Equitación',
      name_en: 'Equitation',
      ...none,
    };
    for (const linked of [[surf], [surf, main], [main, surf]]) {
      const { products } = await assembleCatalogSnapshot(
        deps([row(1)], [], linked)
      );
      expect(products['es-MX'][0]).toMatchObject({
        discipline: 'equitation',
        disciplines: ['equitation', 'surf'],
        disciplineNames: ['Equitación', 'Surf'],
      });
      expect(products.en[0].disciplineNames).toEqual(['Equitation', 'Surfing']);
    }
  });

  it('says when a product was added and where it is featured, until its last day ends in Mexico City (FC 144 T2.3)', async () => {
    const pinned = (until: string | null) => [
      {
        slug: 'surf',
        name_es: 'Surf',
        name_en: 'Surfing',
        is_featured: 1,
        featured_until: until,
      },
    ];
    const read = async (until: string | null, at = LATE) => {
      const snapshot = await assembleCatalogSnapshot(
        deps([row(1)], [], pinned(until), at)
      );
      const [product] = snapshot.products.en;
      expect(product.createdAt).toBe('2026-12-01T15:30:00.000Z');
      expect(product).not.toHaveProperty('id');
      return {
        pin: [product.featuredDiscipline, product.featuredUntil],
        hash: catalogSha256(snapshot),
      };
    };
    expect((await read(null)).pin).toEqual(['surf', null]);
    const lastDay = await read('2026-12-30');
    expect(lastDay.pin).toEqual(['surf', '2026-12-30']);
    // Half an hour later that day is over: the snapshot changes by itself, and gets published.
    const nextDay = await read('2026-12-30', new Date('2026-12-31T06:00:00Z'));
    expect(nextDay.pin).toEqual([null, null]);
    expect(nextDay.hash).not.toBe(lastDay.hash);
  });

  it('carries the families with active variants, and the redirects that lead to them (FC 148 T1.2)', async () => {
    const family = (id: number, overrides: Record<string, unknown> = {}) => ({
      id,
      slug: `family-${id}`,
      name_es: `Familia ${id}`,
      name_en: `Family ${id}`,
      description_es: 'Descripción',
      description_en: 'Description',
      featured_discipline: 'equitation',
      featured_until: null,
      ...overrides,
    });
    const variant = (index: number, id: number): ProductRow => ({
      ...row(index),
      family_slug: `family-${id}`,
      family_name_es: `Familia ${id}`,
      family_name_en: `Family ${id}`,
    });
    const given = deps([variant(1, 1), variant(2, 1), variant(3, 2), row(4)]);
    const { query } = given.db;
    const answers: [string, unknown[]][] = [
      [
        'SELECT f.id, f.slug',
        [
          family(1),
          family(2, { featured_until: '2026-12-29' }),
          // No active variant is left of it: it has no page.
          family(3),
        ],
      ],
      [
        'SELECT a.family_id, g.code AS group_code',
        [
          [1, 'color', 'negro', 'Negro', 'Black'],
          [1, 'color', 'azul', 'Azul', 'Blue'],
          [2, 'talla', 'm', 'M', 'M'],
        ].map(([family_id, group_code, code, value_es, value_en]) => ({
          family_id,
          group_code,
          code,
          value_es,
          value_en,
        })),
      ],
      [
        'SELECT a.family_id',
        [
          {
            family_id: 1,
            code: 'color',
            name_es: 'Color',
            name_en: 'Colour',
            is_visual_axis: 1,
          },
          {
            family_id: 2,
            code: 'talla',
            name_es: 'Talla',
            name_en: 'Size',
            is_visual_axis: 0,
          },
        ],
      ],
      [
        'SELECT r.old_slug',
        [
          { from: 'product-1', to: 'family-1' },
          // A loose product lives there now.
          { from: 'product-4', to: 'family-1' },
          { from: 'product-9', to: 'family-3' },
        ],
      ],
      [
        'SELECT slug FROM product_families UNION',
        ['family-1', 'family-2', 'family-3', 'product-4'].map((slug) => ({
          slug,
        })),
      ],
    ];
    given.db.query = async function <Row>(
      this: Db,
      text: string,
      params: readonly unknown[] = []
    ) {
      const found = answers.find(([start]) => text.startsWith(start));
      return found
        ? (found[1] as Row[])
        : query.call<Db, [string, readonly unknown[]], Promise<Row[]>>(
            this,
            text,
            params
          );
    };
    const { families, redirects } = await assembleCatalogSnapshot(given);
    expect(families?.['es-MX']).toEqual([
      {
        slug: 'family-1',
        name: 'Familia 1',
        description: 'Descripción',
        featuredDiscipline: 'equitation',
        featuredUntil: null,
        axes: [
          {
            groupCode: 'color',
            groupName: 'Color',
            isVisual: true,
            // In the order the store set, which is not the one of the letters.
            values: [
              { valueCode: 'negro', valueName: 'Negro' },
              { valueCode: 'azul', valueName: 'Azul' },
            ],
          },
        ],
        variants: ['product-1', 'product-2'],
      },
      expect.objectContaining({
        slug: 'family-2',
        // Its last day has passed in Mexico City.
        featuredDiscipline: null,
        featuredUntil: null,
        variants: ['product-3'],
      }),
    ]);
    expect(families?.en[0]).toMatchObject({
      name: 'Family 1',
      axes: [
        {
          groupName: 'Colour',
          values: [{ valueName: 'Black' }, { valueName: 'Blue' }],
        },
      ],
    });
    expect(redirects).toEqual([{ from: 'product-1', to: 'family-1' }]);
  });

  it('is an empty catalog when there are no products', async () => {
    await expect(assembleCatalogSnapshot(deps([]))).resolves.toEqual({
      exchangeRate: RATE,
      products: { 'es-MX': [], en: [] },
    });
  });
});

describe('createCatalogSync (FC 107 T0.2: C1 → C2)', () => {
  const NOW = new Date('2026-12-17T21:00:00Z');
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status });

  /** GitHub: the stored snapshot (or none), the blob, the write, the status. */
  function github(stored: string | null, write = 200, status = 201) {
    const calls: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(
        `${method} ${url.replace('https://api.github.com/repos/owner/repo', '')}`
      );
      const accept = (init?.headers as Record<string, string>).Accept;
      if (method === 'GET' && accept === 'application/vnd.github.raw+json') {
        return stored === null
          ? new Response('', { status: 404 })
          : new Response(stored, { status: 200 });
      }
      if (method === 'GET') return json({ sha: 'blob' });
      if (method === 'PUT') return json({}, write);
      return json({}, status);
    });
    return { fetchImpl, calls };
  }

  const sync = (
    fetchImpl: typeof fetch,
    options: {
      ping?: () => Promise<void>;
      rows?: ProductRow[];
      sha?: string;
    } = {}
  ) => {
    const catalog = deps(options.rows ?? [row(1)]);
    return createCatalogSync({
      catalog: {
        ...catalog,
        db: { ...catalog.db, ping: options.ping ?? catalog.db.ping },
      },
      token: async () => 'ghs_token',
      repository: 'owner/repo',
      sha: options.sha ?? SHA,
      version: '0.9.0',
      now: () => NOW,
      fetchImpl,
    });
  };

  it('publishes the snapshot, and only then sets yekora/api-release on the served commit', async () => {
    const { fetchImpl, calls } = github('{}\n');
    await expect(sync(fetchImpl).startup()).resolves.toEqual({
      snapshot: 'SNAPSHOT_PUSHED',
      status: 'STATUS_POST_SUCCESS',
      catalogSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(calls).toEqual([
      'GET /contents/snapshot.json?ref=catalog-data',
      'GET /contents/snapshot.json?ref=catalog-data',
      'PUT /contents/snapshot.json',
      `POST /statuses/${SHA}`,
    ]);
    const status = JSON.parse(String(fetchImpl.mock.calls[3][1]?.body));
    expect(status).toEqual({
      state: 'success',
      context: 'yekora/api-release',
      description: `API 0.9.0 serves ${SHA.slice(0, 12)}`,
    });
    const written = JSON.parse(
      Buffer.from(
        JSON.parse(String(fetchImpl.mock.calls[2][1]?.body)).content,
        'base64'
      ).toString()
    );
    expect(written).toMatchObject({
      schemaVersion: 1,
      publishedAt: NOW.toISOString(),
      sourceCommitSha: SHA,
    });
  });

  it('sets the status without writing when catalog-data already holds this catalog', async () => {
    const catalog = await assembleCatalogSnapshot(deps([row(1)]));
    const stored = JSON.stringify({ catalogSha256: catalogSha256(catalog) });
    const { fetchImpl, calls } = github(stored);
    await expect(sync(fetchImpl).startup()).resolves.toEqual({
      snapshot: 'SNAPSHOT_UNCHANGED',
      status: 'STATUS_POST_SUCCESS',
      catalogSha256: catalogSha256(catalog),
    });
    expect(calls).toHaveLength(2);
  });

  it('never sets the status when the snapshot was not published', async () => {
    const { fetchImpl, calls } = github('{}\n', 422);
    await expect(sync(fetchImpl).startup()).resolves.toMatchObject({
      snapshot: 'SNAPSHOT_PUSH_FAILED',
      status: 'STATUS_PREREQ_NOT_READY',
    });
    expect(calls.some((call) => call.startsWith('POST'))).toBe(false);
  });

  it('asks GitHub nothing when the database does not answer', async () => {
    const { fetchImpl } = github('{}\n');
    await expect(
      sync(fetchImpl, {
        ping: async () => {
          throw new Error('ECONNREFUSED');
        },
      }).startup()
    ).resolves.toEqual({
      snapshot: 'SNAPSHOT_PUSH_FAILED',
      status: 'STATUS_PREREQ_NOT_READY',
      catalogSha256: null,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('is SNAPSHOT_PUSH_FAILED when the catalog cannot be assembled', async () => {
    const { fetchImpl } = github('{}\n');
    const broken = sync(fetchImpl, {
      rows: [{ ...row(1), price_mxn_cents: 0, effective_price_mxn_cents: 0 }],
    });
    await expect(broken.syncSnapshot()).resolves.toMatchObject({
      outcome: 'SNAPSHOT_PUSH_FAILED',
      catalogSha256: null,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('a later run asks GitHub nothing while the catalog stays the same', async () => {
    const { fetchImpl } = github('{}\n');
    const linked = sync(fetchImpl);
    await expect(linked.syncSnapshot()).resolves.toMatchObject({
      outcome: 'SNAPSHOT_PUSHED',
    });
    const asked = fetchImpl.mock.calls.length;
    await expect(linked.syncSnapshot()).resolves.toMatchObject({
      outcome: 'SNAPSHOT_UNCHANGED',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(asked);
  });

  it('takes the moment before it reads the catalog, so a change saved meanwhile stays pending (FC 116 T2.3)', async () => {
    const { fetchImpl } = github('{}\n');
    const catalog = deps([row(1)]);
    const first = new Date('2026-12-20T18:26:44.848Z');
    let clock = first.getTime();
    const linked = createCatalogSync({
      catalog: {
        ...catalog,
        db: {
          ...catalog.db,
          query(text, params) {
            clock += 1000;
            return catalog.db.query(text, params);
          },
        },
      },
      token: async () => 'ghs_token',
      repository: 'owner/repo',
      sha: SHA,
      version: '0.9.0',
      now: () => new Date(clock),
      fetchImpl,
    });
    await expect(linked.syncSnapshot()).resolves.toEqual({
      outcome: 'SNAPSHOT_PUSHED',
      capturedAt: first,
      catalogSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(clock).toBeGreaterThan(first.getTime());
    const put = fetchImpl.mock.calls.find(([, init]) => init?.method === 'PUT');
    const { content } = JSON.parse(String(put?.[1]?.body));
    expect(
      JSON.parse(Buffer.from(content, 'base64').toString()).publishedAt
    ).toBe(first.toISOString());
  });

  it('tries again on the next run after a failure', async () => {
    const { fetchImpl } = github('{}\n', 500);
    const linked = sync(fetchImpl);
    await expect(linked.syncSnapshot()).resolves.toMatchObject({
      outcome: 'SNAPSHOT_PUSH_FAILED',
    });
    await expect(linked.syncSnapshot()).resolves.toMatchObject({
      outcome: 'SNAPSHOT_PUSH_FAILED',
    });
    expect(
      fetchImpl.mock.calls.filter(([, init]) => init?.method === 'PUT')
    ).toHaveLength(2);
  });

  it('uses the real fetch by default and shares its token and repository', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('', { status: 404 }));
    const catalog = deps([row(1)]);
    const token = async () => 'ghs_token';
    const linked = createCatalogSync({
      catalog,
      token,
      repository: 'owner/repo',
      sha: 'dev',
      version: '0.9.0',
      now: () => NOW,
    });
    expect(linked.token).toBe(token);
    expect(linked.repository).toBe('owner/repo');
    await expect(linked.startup()).resolves.toMatchObject({
      snapshot: 'SNAPSHOT_PUSH_FAILED',
      status: 'STATUS_INVALID_SHA',
    });
    spy.mockRestore();
  });
});
