import { describe, expect, it } from 'vitest';
import {
  availabilityOf,
  findProduct,
  findProductDisciplines,
  findProductMedia,
  findProductProperties,
  listLiveCatalog,
  listProducts,
  type LiveRow,
  type ProductRow,
} from './catalog';
import type { Db } from './db';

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
  stock: 3,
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

/** Db port that answers each statement from a queue and records what it received. */
function scriptedDb(...answers: unknown[][]) {
  const calls: { sql: string; params: readonly unknown[] }[] = [];
  const db: Db = {
    async query<Row>(sql: string, params: readonly unknown[] = []) {
      calls.push({ sql, params });
      return (answers.shift() ?? []) as Row[];
    },
    ping: async () => undefined,
    close: async () => undefined,
  };
  return { db, calls };
}

describe('availabilityOf (FC 128 T1.1)', () => {
  it.each([
    [-2, 'none'],
    [0, 'none'],
    [1, 'low'],
    [4, 'low'],
    [5, 'ok'],
    [500, 'ok'],
  ])('with %i units says %s', (units, word) => {
    expect(availabilityOf(units)).toBe(word);
  });
});

describe('listLiveCatalog (FC 128 F0)', () => {
  const asOf = new Date('2026-12-23T18:00:00.000Z');
  const row: LiveRow = {
    slug: 'tienda-expedicion',
    price_mxn_cents: 485000,
    promo_price_mxn_cents: null,
    promo_ends_at: null,
    stock: '3',
    rating_sum: null,
    rating_count: null,
    next_start: null,
    next_end: null,
  };

  it('judges everything against the one instant it is given, in one statement', async () => {
    const { db, calls } = scriptedDb([row]);
    expect(await listLiveCatalog(db, asOf)).toEqual({
      rows: [row],
      complete: true,
      nextPromoBoundary: null,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].params).toEqual([asOf, asOf, asOf, asOf, 2001]);
    expect(calls[0].sql).not.toContain('UTC_TIMESTAMP');
  });

  it('is complete, without a boundary, when there are no products', async () => {
    const { db } = scriptedDb([]);
    expect(await listLiveCatalog(db, asOf)).toEqual({
      rows: [],
      complete: true,
      nextPromoBoundary: null,
    });
  });

  it('gives the nearest start or end of an offer', async () => {
    const soon = new Date('2026-12-23T18:00:05.000Z');
    const later = new Date('2026-12-24T18:00:00.000Z');
    for (const [next_start, next_end] of [
      [soon, later],
      [later, soon],
      [null, soon],
    ]) {
      const { db } = scriptedDb([{ ...row, next_start, next_end }]);
      expect((await listLiveCatalog(db, asOf)).nextPromoBoundary).toEqual(soon);
    }
  });

  it('says it is not complete past 2000 products (T1.5)', async () => {
    const full = scriptedDb(Array.from({ length: 2000 }, () => row));
    expect(await listLiveCatalog(full.db, asOf)).toMatchObject({
      complete: true,
    });
    const over = scriptedDb(Array.from({ length: 2001 }, () => row));
    const cut = await listLiveCatalog(over.db, asOf);
    expect(cut.complete).toBe(false);
    expect(cut.rows).toHaveLength(2000);
  });
});

describe('listProducts', () => {
  it('binds filters, sort, language and paging as parameters, never as SQL text', async () => {
    const { db, calls } = scriptedDb([{ total: '7' }], [tent]);
    const page = await listProducts(db, {
      discipline: 'montana',
      sort: 'price_desc',
      lang: 'en',
      page: 3,
      pageSize: 2,
    });
    expect(page).toEqual({ items: [tent], total: 7 });
    expect(calls[0].params).toEqual(['montana', 'montana', 'montana']);
    expect(calls[1].params).toEqual([
      'montana',
      'montana',
      'montana',
      'price_desc',
      'price_desc',
      'en',
      2,
      4,
    ]);
    // Every placeholder has its parameter: a statement that names a missing one would only fail
    // on a real database.
    for (const { sql, params } of calls) {
      expect(sql.split('?').length - 1).toBe(params.length);
    }
    for (const { sql } of calls) {
      expect(sql).not.toContain('montana');
      expect(sql).toContain('p.is_active = 1 AND c.is_active = 1');
      expect(sql).not.toContain('experience_levels');
      // FC 114 T2.2: the main discipline or any other linked one, as a condition: a product that
      // has several is never counted nor shown twice, and one without its row still shows.
      expect(sql).toContain(
        'OR c.slug = ? OR EXISTS (SELECT 1 FROM product_categories pc'
      );
      expect(sql).not.toContain('DISTINCT');
    }
  });

  it('starts the first page at offset 0', async () => {
    const { db, calls } = scriptedDb([{ total: 0 }], []);
    await expect(
      listProducts(db, {
        discipline: null,
        sort: 'name',
        lang: 'es-MX',
        page: 1,
        pageSize: 24,
      })
    ).resolves.toEqual({ items: [], total: 0 });
    expect(calls[1].params.at(-1)).toBe(0);
  });
});

describe('findProduct', () => {
  it('returns the product in one query, never reading the retired product_images (FC 029 T0.2)', async () => {
    const { db, calls } = scriptedDb([tent]);
    await expect(findProduct(db, 'tienda-expedicion')).resolves.toEqual(tent);
    expect(calls.map((call) => call.params)).toEqual([['tienda-expedicion']]);
    expect(calls[0].sql).not.toContain('product_images');
  });

  it('reads the brand only while it is active, and a product without one has none (FC 047)', async () => {
    const { db, calls } = scriptedDb([
      { ...tent, brand: null, brand_name: null },
    ]);
    await expect(findProduct(db, 'tienda-expedicion')).resolves.toMatchObject({
      brand: null,
      brand_name: null,
    });
    // A LEFT JOIN: a product without a brand, or whose brand is retired, still shows.
    expect(calls[0].sql).toContain(
      'LEFT JOIN brands b ON b.id = p.brand_id AND b.is_active = 1'
    );
    expect(calls[0].sql).toContain('b.slug AS brand, b.name AS brand_name');
  });

  it('returns null for an unknown or inactive product', async () => {
    const { db, calls } = scriptedDb([]);
    await expect(findProduct(db, 'no-existe')).resolves.toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe('findProductDisciplines (FC 114)', () => {
  it('reads the active disciplines of the product in their order, slug bound as a parameter', async () => {
    const row = {
      slug: 'montana',
      name_es: 'Montaña',
      name_en: 'Mountaineering',
    };
    const { db, calls } = scriptedDb([row]);
    await expect(
      findProductDisciplines(db, 'tienda-expedicion')
    ).resolves.toEqual([row]);
    expect(calls[0].params).toEqual(['tienda-expedicion']);
    expect(calls[0].sql).toContain('c.is_active = 1');
    expect(calls[0].sql).toContain('ORDER BY pc.sort_order ASC, c.id ASC');
  });
});

describe('findProductProperties (FC 048 T0.2)', () => {
  it('reads the values of the active groups, in the order the store set, slug bound as a parameter', async () => {
    const row = {
      group_code: 'material',
      group_name_es: 'Material',
      group_name_en: 'Material',
      is_filterable: 1,
      role: 'descriptive',
      is_ordered: 0,
      value_code: 'nylon',
      value_es: 'Nailon',
      value_en: 'Nylon',
    };
    const { db, calls } = scriptedDb([row]);
    await expect(
      findProductProperties(db, 'tienda-expedicion')
    ).resolves.toEqual([row]);
    expect(calls[0].params).toEqual(['tienda-expedicion']);
    expect(calls[0].sql).toContain('g.is_active = 1');
    expect(calls[0].sql).toContain(
      'ORDER BY g.sort_order ASC, g.id ASC, v.sort_order ASC, v.id ASC'
    );
    expect(calls[0].sql).not.toContain('experience_levels');
    // FC 147 T1.4: a retired value and a certificate without its document stay out, and the
    // address of a document is read by no column.
    expect(calls[0].sql).toContain('v.is_active = 1');
    expect(calls[0].sql).toContain(
      '(g.requires_document = 0 OR k.evidence_url IS NOT NULL)'
    );
    expect(calls[0].sql.split(' FROM ')[0]).not.toContain('evidence_url');
  });
});

describe('findProductMedia (FC 029 F1)', () => {
  it('reads the active gallery from product_media, primary first, slug bound as a parameter', async () => {
    const image = {
      sha256: 'c'.repeat(64),
      alt_text_es: 'Frente',
      alt_text_en: 'Front',
    };
    const { db, calls } = scriptedDb([image]);
    await expect(findProductMedia(db, 'tienda-expedicion')).resolves.toEqual([
      image,
    ]);
    expect(calls[0].params).toEqual(['tienda-expedicion', 'tienda-expedicion']);
    expect(calls[0].sql).toContain('FROM product_media m');
    expect(calls[0].sql).toContain('m.is_active = 1');
    expect(calls[0].sql).toContain('ORDER BY is_primary DESC');
    expect(calls[0].sql).not.toContain('product_images');
  });
});
