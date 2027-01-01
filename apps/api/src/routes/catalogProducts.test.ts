/**
 * FC 029 F2b2 and FC 049 evidence: products of the backoffice. Creating, editing, retiring and
 * arranging a gallery run through the mutation pipeline (catalog:write, Idempotency-Key, payload,
 * audit); a product is born with 1 to 5 photos or not at all (FC 049 T1.1, T1.2, T2.1, T2.2);
 * a product has no level (FC 048) and its property values are exactly the list given (T2.6);
 * nothing is deleted (T2.3c); the stock never drops below the reserved units; every reference
 * must exist and be active; a product belongs to 1 to 20 disciplines, one of them the main one
 * (FC 114 T1.1, T2.1).
 *
 * The database is a small in-memory model answering each statement by its text, so the real
 * guard, routes and services run unchanged.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { ROUTE_CONTRACTS } from '../contract';
import { tokenHash } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';

const KEY = Buffer.alloc(32, 7).toString('base64');
const EDITOR = 'f0000000-0000-4000-8000-000000000001';
const SESSION = `__Host-yekora_session=${'e'.repeat(43)}`;
const sha = (letter: string) => letter.repeat(64);

/* ---------- the in-memory model ---------- */

const CATEGORIES: Record<string, number> = {
  montana: 1,
  escalada: 2,
  campismo: 3,
  retirada: 9,
};
const SHIPPING: Record<string, number> = { estandar: 1 };
const BRANDS: Record<number, number> = { 5: 1, 6: 0 };
/** Properties (FC 147): 1 material, 2 a retired one, 3 a size (an axis), 4 a certificate. */
const GROUPS: Record<number, { active: number; role: string; doc: number }> = {
  1: { active: 1, role: 'descriptive', doc: 0 },
  2: { active: 0, role: 'descriptive', doc: 0 },
  3: { active: 1, role: 'variant_axis', doc: 0 },
  4: { active: 1, role: 'descriptive', doc: 1 },
};
/** Property values: id → its property and whether it is active. */
const VALUES: Record<number, { group: number; active: number }> = {
  20: { group: 1, active: 1 },
  22: { group: 1, active: 1 },
  21: { group: 2, active: 1 },
  30: { group: 3, active: 1 },
  31: { group: 3, active: 1 },
  32: { group: 3, active: 0 },
  40: { group: 4, active: 1 },
};
/** Types (FC 147): 1 asks for a size, 2 is retired and asks for it too. */
const TYPES: Record<number, { active: number; required: number[] }> = {
  1: { active: 1, required: [3, 2] },
  2: { active: 0, required: [3] },
};
const slugOf = (table: Record<string, number>, id: unknown) =>
  Object.keys(table).find((key) => table[key] === id);

interface Row {
  id: number;
  sku: string;
  slug: string;
  category_id: number;
  brand_id: number | null;
  shipping_class_id: number;
  fields: unknown[];
  stock: number;
  reserved_stock: number;
  allows_return: number;
  is_active: number;
  product_type_id: number | null;
  barcode: string | null;
  family_id: number | null;
  variant_key: string | null;
}

const model = {
  products: [] as Row[],
  movements: [] as unknown[][],
  /** product_facet_links: product, value and document. */
  links: [] as [number, number, string | null][],
  /** product_categories: product, discipline and sort_order. */
  categories: [] as [number, number, number][],
  /** Where each product is featured by hand (FC 144): product → discipline and last day. */
  pins: new Map<unknown, { category: unknown; until: unknown }>(),
  media: [] as {
    id: number;
    product_id: number;
    media_sha256: string;
    thumb_sha256: string | null;
    zoom_sha256: string | null;
    alt_text_es: string | null;
    alt_text_en: string | null;
    sort_order: number;
    is_primary: number;
    is_active: number;
  }[],
  /** media_blobs: digest → side of the square (FC 117). */
  blobs: new Map<string, number>(),
  keys: new Map<string, Record<string, unknown>>(),
  audit: [] as unknown[][],
};

const rowOut = (row: Row) => {
  const [nameEs, nameEn, descEs, descEn, price, weight, length, width, height] =
    row.fields;
  return {
    id: row.id,
    sku: row.sku,
    slug: row.slug,
    name_es: nameEs,
    name_en: nameEn,
    description_es: descEs,
    description_en: descEn,
    price_mxn_cents: price,
    stock: row.stock,
    reserved_stock: row.reserved_stock,
    discipline: slugOf(CATEGORIES, row.category_id),
    brand_id: row.brand_id,
    shipping_class: slugOf(SHIPPING, row.shipping_class_id),
    weight_grams: weight,
    length_mm: length,
    width_mm: width,
    height_mm: height,
    allows_return: row.allows_return,
    is_active: row.is_active,
    is_test: 0,
    product_type_id: row.product_type_id,
    barcode: row.barcode,
    family_id: row.family_id,
    variant_key: row.variant_key,
  };
};

/** The disciplines linked to some products, in their order. */
const linkedTo = (ids: readonly unknown[]) =>
  model.categories
    .filter(([pid]) => ids.includes(pid))
    .sort((a, b) => a[2] - b[2] || a[1] - b[1])
    .map(([pid, cid]) => {
      const pin = model.pins.get(pid);
      const featured = pin?.category === cid;
      return {
        product_id: pid,
        slug: slugOf(CATEGORIES, cid),
        is_featured: featured ? 1 : 0,
        featured_until: featured ? pin?.until : null,
      };
    });

/** The active gallery rows of some products as the service reads them, with the side of each. */
const galleryOf = (picked: (m: (typeof model.media)[number]) => boolean) =>
  model.media
    .filter((m) => picked(m) && m.is_active === 1)
    .sort((a, b) => b.is_primary - a.is_primary || a.sort_order - b.sort_order)
    .map((m) => {
      const side = model.blobs.get(m.zoom_sha256 ?? m.media_sha256) ?? 0;
      return { ...m, width: side, height: side };
    });

type Handler = (p: readonly unknown[]) => unknown[];
/** The web warehouse, which receives the units a product is born with (FC 127 P3). */
const WEB = 4;

const HANDLERS: [string, Handler][] = [
  [
    'SELECT s.id, s.user_id',
    (p) =>
      p[0] === tokenHash('e'.repeat(43))
        ? [
            {
              id: p[0],
              user_id: EDITOR,
              email: 'x@example.test',
              full_name: 'X',
            },
          ]
        : [],
  ],
  [
    'SELECT ur.role_id',
    () => [{ role_id: 'staff_catalog', permission_id: 'catalog:write' }],
  ],
  ['SELECT is_totp_enabled', () => [{ is_totp_enabled: 1 }]],
  [
    'SELECT route, request_hash',
    (p) => {
      const row = model.keys.get(p[0] as string);
      return row ? [row] : [];
    },
  ],
  [
    'INSERT INTO idempotency_keys',
    (p) => {
      model.keys.set(p[0] as string, {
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
    'INSERT INTO audit_log',
    (p) => {
      model.audit.push([...p]);
      return [];
    },
  ],
  [
    'INSERT INTO inventory_movements',
    (p) => {
      model.movements.push([...p]);
      return [];
    },
  ],
  [
    'SELECT COUNT(*) AS total FROM products',
    () => [{ total: model.products.length }],
  ],
  [
    'SELECT id FROM categories',
    (p) => {
      const id = CATEGORIES[p[0] as string];
      return id && id !== 9 ? [{ id }] : [];
    },
  ],
  [
    'SELECT id FROM shipping_classes',
    (p) => (SHIPPING[p[0] as string] ? [{ id: 1 }] : []),
  ],
  [
    'SELECT id FROM brands',
    (p) => (BRANDS[p[0] as number] === 1 ? [{ id: p[0] }] : []),
  ],
  [
    'SELECT group_id FROM product_facet_values WHERE id',
    (p) => {
      const value = VALUES[p[0] as number];
      return value ? [{ group_id: value.group }] : [];
    },
  ],
  [
    'SELECT id, group_id, is_active FROM product_facet_values WHERE id',
    (p) => {
      const value = VALUES[p[0] as number];
      return value
        ? [{ id: p[0], group_id: value.group, is_active: value.active }]
        : [];
    },
  ],
  [
    'SELECT id, code, name_es, name_en, is_required',
    (p) => {
      lockedGroups.push(p[0] as number);
      const group = GROUPS[p[0] as number];
      return [
        {
          id: p[0],
          is_active: group.active,
          role: group.role,
          requires_document: group.doc,
        },
      ];
    },
  ],
  [
    'SELECT is_active FROM product_types',
    (p) => {
      const type = TYPES[p[0] as number];
      return type ? [{ is_active: type.active }] : [];
    },
  ],
  [
    'SELECT group_id FROM product_type_facet_groups',
    (p) => TYPES[p[0] as number].required.map((group_id) => ({ group_id })),
  ],
  [
    'INSERT INTO products',
    (p) => {
      if (model.products.some((row) => row.sku === p[0]))
        throw Object.assign(new Error('Duplicate entry'), {
          code: 'ER_DUP_ENTRY',
        });
      model.products.push({
        id: model.products.length + 1,
        sku: p[0] as string,
        slug: p[1] as string,
        category_id: p[2] as number,
        brand_id: p[3] as number | null,
        fields: [p[4], p[5], p[6], p[7], p[8], p[9], p[10], p[11], p[12]],
        stock: 0,
        reserved_stock: 0,
        shipping_class_id: p[13] as number,
        allows_return: p[14] as number,
        product_type_id: p[15] as number | null,
        barcode: p[16] as string | null,
        family_id: null,
        variant_key: null,
        is_active: 1,
      });
      return [];
    },
  ],
  ['SELECT id FROM store_locations WHERE is_web', () => [{ id: WEB }]],
  [
    'INSERT INTO location_stock',
    ([location, id, stock]) => {
      const row = model.products.find((one) => one.id === id);
      if (row && location === WEB) row.stock = stock as number;
      return [];
    },
  ],
  [
    'SELECT id FROM products WHERE sku',
    (p) =>
      model.products.filter((r) => r.sku === p[0]).map((r) => ({ id: r.id })),
  ],
  [
    'SELECT id FROM products WHERE id',
    (p) =>
      model.products.filter((r) => r.id === p[0]).map((r) => ({ id: r.id })),
  ],
  [
    'SELECT p.id, p.sku',
    (p) => {
      if (p.length === 1)
        return model.products.filter((r) => r.id === p[0]).map(rowOut);
      // A page of the list: its last parameters are the cursor (a name, twice more, an id) and the
      // LIMIT. Every product here has the same name, so the id decides.
      lastPage = p;
      const [name, , , id, limit] = p.slice(-5) as [
        string | null,
        unknown,
        unknown,
        number,
        number,
      ];
      return model.products
        .filter((r) => name === null || r.id > id)
        .slice(0, limit)
        .map(rowOut);
    },
  ],
  [
    'UPDATE products SET',
    (p) => {
      const row = model.products.find((r) => r.id === p[16]) as Row;
      Object.assign(row, {
        category_id: p[0],
        brand_id: p[1],
        fields: [p[2], p[3], p[4], p[5], p[6], p[7], p[8], p[9], p[10]],
        shipping_class_id: p[11],
        allows_return: p[12],
        is_active: p[13],
        product_type_id: p[14],
        barcode: p[15],
      });
      return [];
    },
  ],
  [
    'DELETE FROM product_facet_links WHERE product_id = ?',
    (p) => {
      model.links = model.links.filter(([pid]) => pid !== p[0]);
      return [];
    },
  ],
  [
    'INSERT INTO product_facet_links (product_id, value_id, evidence_url) VALUES',
    (p) => {
      model.links.push(p as [number, number, string | null]);
      return [];
    },
  ],
  ['SELECT c.slug, pc.is_featured', (p) => linkedTo(p)],
  [
    'SELECT pc.product_id, c.slug, pc.is_featured',
    (p) => linkedTo(p[0] as number[]),
  ],
  [
    'UPDATE product_categories SET is_featured = 0',
    (p) => {
      model.pins.delete(p[0]);
      return [];
    },
  ],
  [
    'UPDATE product_categories pc JOIN categories c',
    ([until, id, slug]) => {
      const category = CATEGORIES[slug as string];
      if (model.categories.some(([pid, cid]) => pid === id && cid === category))
        model.pins.set(id, { category, until });
      return [];
    },
  ],
  [
    'DELETE FROM product_categories WHERE product_id = ?',
    (p) => {
      model.categories = model.categories.filter(([pid]) => pid !== p[0]);
      model.pins.delete(p[0]);
      return [];
    },
  ],
  [
    'INSERT INTO product_categories',
    (p) => {
      model.categories.push(p as [number, number, number]);
      return [];
    },
  ],
  [
    'INSERT IGNORE INTO product_categories',
    (p) => {
      const row = model.products.find((r) => r.id === p[0]) as Row;
      if (
        !model.categories.some(
          ([pid, cid]) => pid === row.id && cid === row.category_id
        )
      )
        model.categories.push([row.id, row.category_id, 0]);
      return [];
    },
  ],
  [
    'SELECT value_id, evidence_url FROM product_facet_links',
    (p) =>
      model.links
        .filter(([pid]) => pid === p[0])
        .map(([, vid, url]) => ({ value_id: vid, evidence_url: url })),
  ],
  ['SELECT m.media_sha256', (p) => galleryOf((m) => m.product_id === p[0])],
  [
    // The facets and the gallery of a whole page, in one statement each (FC 084 T2.6).
    'SELECT product_id, value_id, evidence_url FROM product_facet_links',
    (p) =>
      model.links
        .filter(([pid]) => (p[0] as number[]).includes(pid))
        .map(([pid, vid, url]) => ({
          product_id: pid,
          value_id: vid,
          evidence_url: url,
        })),
  ],
  [
    'SELECT m.product_id',
    (p) => galleryOf((m) => (p[0] as number[]).includes(m.product_id)),
  ],
  [
    'SELECT sha256, width FROM media_blobs',
    (p) =>
      (p[0] as string[])
        .filter((digest) => model.blobs.has(digest))
        .map((digest) => ({ sha256: digest, width: model.blobs.get(digest) })),
  ],
  [
    // The photos a product shows without versions, saved before FC 117.
    'SELECT media_sha256 FROM product_media',
    (p) =>
      model.media.filter(
        (m) =>
          (p[0] as number[]).includes(m.product_id) &&
          m.is_active === 1 &&
          m.thumb_sha256 === null &&
          m.zoom_sha256 === null
      ),
  ],
  [
    'UPDATE product_media SET is_active = 0',
    (p) => {
      for (const m of model.media)
        if (m.product_id === p[0])
          Object.assign(m, { is_active: 0, is_primary: 0 });
      return [];
    },
  ],
  [
    'SELECT id FROM product_media',
    (p) =>
      model.media
        .filter((m) => m.product_id === p[0] && m.media_sha256 === p[1])
        .map((m) => ({ id: m.id })),
  ],
  [
    'UPDATE product_media SET thumb_sha256',
    (p) => {
      const m = model.media.find((row) => row.id === p[6]);
      Object.assign(m ?? {}, {
        thumb_sha256: p[0],
        zoom_sha256: p[1],
        alt_text_es: p[2],
        alt_text_en: p[3],
        sort_order: p[4],
        is_primary: p[5],
        is_active: 1,
      });
      return [];
    },
  ],
  [
    'INSERT INTO product_media',
    (p) => {
      model.media.push({
        id: model.media.length + 1,
        thumb_sha256: p[0] as string | null,
        zoom_sha256: p[1] as string | null,
        alt_text_es: p[2] as string | null,
        alt_text_en: p[3] as string | null,
        sort_order: p[4] as number,
        is_primary: p[5] as number,
        product_id: p[6] as number,
        media_sha256: p[7] as string,
        is_active: 1,
      });
      return [];
    },
  ],
];

/** The statements the fake database ran, in order. */
const statements: string[] = [];
/** The properties the fake database locked, in order (FC 147 P2). */
const lockedGroups: number[] = [];
/** The parameters of the last page of the list the fake database read. */
let lastPage: readonly unknown[] = [];

const db: Db & Transactional = {
  async query<R>(text: string, params: readonly unknown[] = []) {
    statements.push(text);
    const handler = HANDLERS.find(([start]) => text.startsWith(start));
    return (handler ? handler[1](params) : []) as R[];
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
      AUTH_SECRET: KEY,
      TOTP_ENCRYPTION_KEY: KEY,
    }),
    db,
    rate: async () => null,
    logger: false,
    now: () => new Date('2026-11-07T18:00:00Z'),
  });
  await app.ready();
}, 30_000);

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  model.products.length = 0;
  model.movements.length = 0;
  model.links = [];
  lockedGroups.length = 0;
  model.categories = [];
  model.pins.clear();
  model.media.length = 0;
  model.blobs = new Map([
    [sha('a'), 300],
    [sha('b'), 300],
    [sha('c'), 300],
  ]);
  model.keys.clear();
  model.audit.length = 0;
});

let counter = 0;
/** Each write from its own address: the limit of requests per address is not what is tested here. */
const write = (method: 'POST' | 'PATCH', url: string, payload: unknown) =>
  app.inject({
    method,
    url,
    remoteAddress: `10.0.${Math.floor(counter / 250)}.${(counter % 250) + 1}`,
    headers: { cookie: SESSION, 'idempotency-key': `k-${++counter}` },
    payload: payload as Record<string, unknown>,
  });
const read = (url: string) => app.inject({ url, headers: { cookie: SESSION } });

const pack = {
  sku: 'PACK-30',
  slug: 'mochila-30',
  nameEs: 'Mochila 30 L',
  nameEn: 'Pack 30 L',
  descriptionEs: 'Ligera.',
  descriptionEn: 'Light.',
  priceMxnCents: 185000,
  stock: 4,
  discipline: 'montana',
  shippingClass: 'estandar',
  weightGrams: 900,
  lengthMm: 500,
  widthMm: 300,
  heightMm: 200,
  images: [{ sha256: sha('a'), altEs: 'Frente' }],
};
const create = (overrides: Record<string, unknown> = {}) =>
  write('POST', '/v1/admin/catalog/products', { ...pack, ...overrides });

describe('products of the backoffice (FC 029 F2b2)', () => {
  it('creates a product (201) with its brand and property values, and its audit (T2.6, T2.4)', async () => {
    const res = await create({ brandId: 5, facetValueIds: [20] });
    expect(res.statusCode).toBe(201);
    const created = res.json();
    expect(created).toMatchObject({
      id: 1,
      sku: 'PACK-30',
      brandId: 5,
      isActive: true,
      facetValueIds: [20],
      gallery: [
        {
          sha256: sha('a'),
          altEs: 'Frente',
          altEn: null,
          sortOrder: 0,
          isPrimary: true,
        },
      ],
    });
    // FC 048: a product has no level, nor a «Nivel» value of its own.
    expect(created).not.toHaveProperty('level');
    const route = ROUTE_CONTRACTS.find(
      (r) => r.method === 'POST' && r.path === '/v1/admin/catalog/products'
    );
    expect(route?.responses[201].safeParse(created).success).toBe(true);
    const entry = model.audit.find((row) => row[2] === 'products');
    expect(JSON.parse(entry?.[5] as string)).toMatchObject({
      nameEs: 'Mochila 30 L',
    });
  });

  it('accepts returns by default and keeps a final sale when told so, and edits it (FC 073 T0.1)', async () => {
    const open = await create();
    expect(open.json().allowsReturn).toBe(true);
    const sale = await create({
      sku: 'FINAL-1',
      slug: 'final-1',
      allowsReturn: false,
    });
    expect(sale.statusCode).toBe(201);
    expect(sale.json().allowsReturn).toBe(false);
    const edited = await write(
      'PATCH',
      `/v1/admin/catalog/products/${sale.json().id}`,
      { allowsReturn: true }
    );
    expect(edited.statusCode).toBe(200);
    expect(edited.json().allowsReturn).toBe(true);
    const closed = await write(
      'PATCH',
      `/v1/admin/catalog/products/${sale.json().id}`,
      { allowsReturn: false }
    );
    expect(closed.json().allowsReturn).toBe(false);
  });

  it('is born with its photos in order, the first primary, in one go (T1.1, T2.2)', async () => {
    const res = await create({
      images: [
        { sha256: sha('c') },
        { sha256: sha('a'), altEn: 'Front' },
        { sha256: sha('b') },
      ],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().gallery.map((g: { sha256: string }) => g.sha256)).toEqual(
      [sha('c'), sha('a'), sha('b')]
    );
    expect(res.json().gallery[0].isPrimary).toBe(true);
    expect(model.media.map((m) => m.sort_order)).toEqual([0, 1, 2]);
  });

  it('refuses a photo never uploaded with 422 and creates nothing (T2.1)', async () => {
    const res = await create({
      images: [{ sha256: sha('a') }, { sha256: sha('f') }],
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ detail: 'CAT_REFERENCE_INVALID' });
    expect(model.products).toHaveLength(0);
    expect(model.media).toHaveLength(0);
  });

  it.each([
    ['no images field', undefined],
    ['no photos', []],
    [
      'six photos',
      ['a', 'b', 'c', 'd', 'e', 'f'].map((letter) => ({ sha256: sha(letter) })),
    ],
    ['the same photo twice', [{ sha256: sha('a') }, { sha256: sha('a') }]],
    ['a malformed digest', [{ sha256: 'xyz' }]],
  ])('refuses a product with %s (400, T0.1)', async (_case, images) => {
    const without: Record<string, unknown> = { ...pack };
    delete without.images;
    const res = await write(
      'POST',
      '/v1/admin/catalog/products',
      images === undefined ? without : { ...without, images }
    );
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ detail: 'CAT_VALIDATION_ERROR' });
    expect(model.products).toHaveLength(0);
  });

  it('refuses a level: it is no field of a product any more (400)', async () => {
    const res = await create({ level: 'principiante' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ detail: 'CAT_VALIDATION_ERROR' });
  });

  it.each([
    ['a retired discipline', { discipline: 'retirada' }],
    ['an unknown shipping class', { shippingClass: 'flete' }],
    ['a retired brand', { brandId: 6 }],
    ['a value of a retired group', { facetValueIds: [21] }],
    ['an unknown value', { facetValueIds: [99] }],
  ])('refuses %s with 422 CAT_REFERENCE_INVALID', async (_case, overrides) => {
    const res = await create(overrides);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ detail: 'CAT_REFERENCE_INVALID' });
    expect(model.products).toHaveLength(0);
  });

  it('refuses a taken SKU with 409 CAT_CONFLICT', async () => {
    await create();
    const res = await create({ slug: 'otra' });
    expect(res.json()).toMatchObject({ detail: 'CAT_CONFLICT' });
  });

  it.each([
    ['a lowercase SKU', { sku: 'pack' }],
    ['a zero price', { priceMxnCents: 0 }],
    ['a negative stock', { stock: -1 }],
    ['an unknown field', { color: 'rojo' }],
  ])('refuses %s with 400 CAT_VALIDATION_ERROR', async (_case, overrides) => {
    const res = await create(overrides);
    expect(res.json()).toMatchObject({ detail: 'CAT_VALIDATION_ERROR' });
  });

  it('edits a product, replaces its property values, and retires it with isActive false (T2.3c)', async () => {
    await create({ facetValueIds: [20] });
    const res = await write('PATCH', '/v1/admin/catalog/products/1', {
      priceMxnCents: 199000,
      isActive: false,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      priceMxnCents: 199000,
      isActive: false,
      facetValueIds: [20],
    });
    const replaced = await write('PATCH', '/v1/admin/catalog/products/1', {
      facetValueIds: [22, 22],
    });
    expect(replaced.json()).toMatchObject({
      facetValueIds: [22],
      isActive: false,
    });
    const cleared = await write('PATCH', '/v1/admin/catalog/products/1', {
      facetValueIds: [],
    });
    expect(cleared.json()).toMatchObject({ facetValueIds: [] });
  });

  it('opens the ledger with the units a product is born with, and none without units (FC 084 T2.1)', async () => {
    await create();
    await create({ sku: 'PACK-0', slug: 'mochila-0', stock: 0 });
    expect(model.movements).toEqual([
      [
        WEB,
        1,
        model.products[0].stock,
        model.products[0].stock,
        expect.any(String),
      ],
    ]);
  });

  it('never changes the stock of an existing product, but takes the same figure (409 INV_DIRECT_STOCK_EDIT_FORBIDDEN, FC 084 T2.1)', async () => {
    await create();
    const { stock } = model.products[0];
    const res = await write('PATCH', '/v1/admin/catalog/products/1', {
      stock: stock + 1,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      detail: 'INV_DIRECT_STOCK_EDIT_FORBIDDEN',
    });
    const same = await write('PATCH', '/v1/admin/catalog/products/1', {
      stock,
    });
    expect(same.statusCode).toBe(200);
    expect(model.products[0].stock).toBe(stock);
    expect(model.movements).toHaveLength(1);
  });

  it.each([
    [{ level: 'experto' }, 'CAT_VALIDATION_ERROR'],
    [{ facetValueIds: [99] }, 'CAT_REFERENCE_INVALID'],
    [{ brandId: 6 }, 'CAT_REFERENCE_INVALID'],
  ])('refuses the edit %j with %s', async (patch, code) => {
    await create();
    const res = await write('PATCH', '/v1/admin/catalog/products/1', patch);
    expect(res.json()).toMatchObject({ detail: code });
  });

  it('answers an unknown product 404 on every write and on the detail', async () => {
    for (const url of [
      '/v1/admin/catalog/products/9',
      '/v1/admin/catalog/products/9/media',
    ]) {
      const res = await write(
        'PATCH',
        url,
        url.endsWith('media')
          ? { images: [{ sha256: sha('a') }] }
          : { stock: 1 }
      );
      expect(res.json()).toMatchObject({ detail: 'CAT_NOT_FOUND' });
    }
    const detail = await read('/v1/admin/catalog/products/9');
    expect(detail.statusCode).toBe(404);
    const bad = await read('/v1/admin/catalog/products/nine');
    expect(bad.statusCode).toBe(400);
  });

  it('arranges the gallery in order, first primary; an image that leaves is retired, and comes back', async () => {
    await create();
    const first = await write('PATCH', '/v1/admin/catalog/products/1/media', {
      images: [{ sha256: sha('a'), altEs: 'Frente' }, { sha256: sha('b') }],
    });
    expect(first.json().gallery).toEqual([
      {
        sha256: sha('a'),
        thumbSha256: null,
        zoomSha256: null,
        width: 300,
        height: 300,
        altEs: 'Frente',
        altEn: null,
        sortOrder: 0,
        isPrimary: true,
      },
      {
        sha256: sha('b'),
        thumbSha256: null,
        zoomSha256: null,
        width: 300,
        height: 300,
        altEs: null,
        altEn: null,
        sortOrder: 1,
        isPrimary: false,
      },
    ]);
    await write('PATCH', '/v1/admin/catalog/products/1/media', {
      images: [{ sha256: sha('b') }],
    });
    expect(
      model.media.find((m) => m.media_sha256 === sha('a'))?.is_active
    ).toBe(0);
    const back = await write('PATCH', '/v1/admin/catalog/products/1/media', {
      images: [{ sha256: sha('a') }, { sha256: sha('b') }],
    });
    expect(
      back.json().gallery.map((g: { sha256: string }) => g.sha256)
    ).toEqual([sha('a'), sha('b')]);
    expect(model.media).toHaveLength(2);
  });

  it('refuses an image never uploaded (422) and the same image twice (400)', async () => {
    await create();
    const unknown = await write('PATCH', '/v1/admin/catalog/products/1/media', {
      images: [{ sha256: sha('f') }],
    });
    expect(unknown.json()).toMatchObject({ detail: 'CAT_REFERENCE_INVALID' });
    const twice = await write('PATCH', '/v1/admin/catalog/products/1/media', {
      images: [{ sha256: sha('a') }, { sha256: sha('a') }],
    });
    expect(twice.json()).toMatchObject({ detail: 'CAT_VALIDATION_ERROR' });
  });

  describe('FC 117 T1.4: every new photo comes with its versions', () => {
    const big = sha('1');
    const thumb = sha('2');
    const zoom = sha('3');
    beforeEach(() => {
      model.blobs.set(big, 800);
      model.blobs.set(thumb, 300);
      model.blobs.set(zoom, 2000);
      model.blobs.set(sha('4'), 1200);
    });

    it('keeps the versions of a photo and answers its largest side', async () => {
      await create();
      const res = await write('PATCH', '/v1/admin/catalog/products/1/media', {
        images: [
          { sha256: big, thumbSha256: thumb, zoomSha256: zoom },
          { sha256: sha('b'), thumbSha256: sha('b'), zoomSha256: sha('b') },
        ],
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().gallery).toMatchObject([
        { sha256: big, thumbSha256: thumb, zoomSha256: zoom, width: 2000 },
        // A version equal to the photo itself is no other version.
        { sha256: sha('b'), thumbSha256: null, zoomSha256: null, width: 300 },
      ]);
    });

    it.each([
      [
        'a page photo without its thumbnail',
        { sha256: big },
        422,
        'CAT_MEDIA_VARIANTS_REQUIRED',
      ],
      [
        'a photo larger than the page',
        { sha256: sha('4'), thumbSha256: thumb },
        422,
        'CAT_MEDIA_VARIANTS_REQUIRED',
      ],
      [
        'a thumbnail larger than 300 px',
        { sha256: big, thumbSha256: big },
        400,
        'CAT_VALIDATION_ERROR',
      ],
      [
        'a zoom smaller than the photo',
        { sha256: big, thumbSha256: thumb, zoomSha256: thumb },
        400,
        'CAT_VALIDATION_ERROR',
      ],
      [
        'a version never uploaded',
        { sha256: big, thumbSha256: sha('f') },
        422,
        'CAT_REFERENCE_INVALID',
      ],
    ])('refuses %s (%i %s)', async (_case, image, status, detail) => {
      await create();
      const res = await write('PATCH', '/v1/admin/catalog/products/1/media', {
        images: [image],
      });
      expect(res.statusCode).toBe(status);
      expect(res.json()).toMatchObject({ detail });
    });

    it('refuses a new product whose photo lacks its versions, and creates nothing', async () => {
      const res = await create({ images: [{ sha256: big }] });
      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({
        detail: 'CAT_MEDIA_VARIANTS_REQUIRED',
      });
    });

    it('lets a photo saved before FC 117 stay as it is when the gallery is reordered', async () => {
      await create();
      model.media.push({
        id: 99,
        product_id: 1,
        media_sha256: sha('4'),
        thumb_sha256: null,
        zoom_sha256: null,
        alt_text_es: null,
        alt_text_en: null,
        sort_order: 1,
        is_primary: 0,
        is_active: 1,
      });
      const res = await write('PATCH', '/v1/admin/catalog/products/1/media', {
        images: [{ sha256: sha('4') }, { sha256: sha('a') }],
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().gallery[0]).toMatchObject({
        sha256: sha('4'),
        width: 1200,
      });
    });
  });

  it.each([
    ['none', []],
    [
      'six',
      ['a', 'b', 'c', 'd', 'e', 'f'].map((letter) => ({ sha256: sha(letter) })),
    ],
  ])('refuses a gallery of %s photos (400, T1.2)', async (_case, images) => {
    await create();
    const res = await write('PATCH', '/v1/admin/catalog/products/1/media', {
      images,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ detail: 'CAT_VALIDATION_ERROR' });
    expect(
      model.media.filter((m) => m.is_active === 1).map((m) => m.media_sha256)
    ).toEqual([sha('a')]);
  });

  it('lists every product, active or not, a page at a time by cursor', async () => {
    await create();
    await create({ sku: 'PACK-40', slug: 'mochila-40' });
    await write('PATCH', '/v1/admin/catalog/products/2', { isActive: false });
    const res = await read('/v1/admin/catalog/products?limit=10');
    expect(res.json()).toMatchObject({
      nextCursor: null,
      hasMore: false,
      limit: 10,
    });
    expect(res.json().items).toHaveLength(2);
    expect(
      res.json().items.map((p: { isActive: boolean }) => p.isActive)
    ).toEqual([true, false]);
    const priced = await write('PATCH', '/v1/admin/catalog/products/1', {
      priceMxnCents: 99000,
    });
    expect(priced.json()).toMatchObject({
      priceMxnCents: 99000,
      isActive: true,
    });
    const detail = await read('/v1/admin/catalog/products/1');
    expect(detail.json()).toMatchObject({ sku: 'PACK-30', facetValueIds: [] });
    // The list carries each product's properties and stored gallery too (T2.2).
    const listed = await read('/v1/admin/catalog/products');
    expect(
      listed.json().items.map((p: { gallery: unknown[] }) => p.gallery.length)
    ).toEqual([1, 1]);
  });

  it('lists each product with its property values and its stored gallery (T2.2)', async () => {
    await create({
      facetValueIds: [20, 22],
      images: [{ sha256: sha('b') }, { sha256: sha('c') }],
    });
    // A product older than FC 049 may have no photo: it lists as it is, with no migration.
    model.products.push({ ...model.products[0], id: 2, sku: 'OLD-1' });
    const res = await read('/v1/admin/catalog/products');
    const [first, old] = res.json().items;
    expect(first.facetValueIds).toEqual([20, 22]);
    expect(first.gallery.map((g: { sha256: string }) => g.sha256)).toEqual([
      sha('b'),
      sha('c'),
    ]);
    expect(old).toMatchObject({ sku: 'OLD-1', facetValueIds: [], gallery: [] });
    expect(
      (await read('/v1/admin/catalog/products?limit=500')).statusCode
    ).toBe(400);
  });

  it('walks the list by cursor without a gap or a repeat, and refuses a bad query (FC 084 T1.3, T2.6)', async () => {
    await create();
    await create({ sku: 'PACK-40', slug: 'mochila-40' });
    await create({ sku: 'PACK-50', slug: 'mochila-50' });
    const first = (await read('/v1/admin/catalog/products?limit=2')).json();
    expect(first.items.map((p: { id: number }) => p.id)).toEqual([1, 2]);
    expect(first.hasMore).toBe(true);
    const next = (
      await read(
        `/v1/admin/catalog/products?limit=2&cursor=${first.nextCursor}`
      )
    ).json();
    expect(next).toMatchObject({ nextCursor: null, hasMore: false });
    expect(next.items.map((p: { id: number }) => p.id)).toEqual([3]);
    for (const [query, code] of [
      ['page=1', 'INVALID_QUERY_PARAMS'],
      ['pageSize=10', 'INVALID_QUERY_PARAMS'],
      ['limit=0', 'INVALID_LIMIT'],
      ['cursor=abc', 'INVALID_CURSOR'],
    ]) {
      const res = await read(`/v1/admin/catalog/products?${query}`);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ detail: code });
    }
  });

  it('searches the words the panel shows: «Retirado» asks for the retired state (FC 105 F2 T1.1)', async () => {
    await read('/v1/admin/catalog/products?q=retirado&lang=es-MX');
    expect(lastPage).toContainEqual(['0']);
    expect(lastPage).toContain('%retirado%');
    await read('/v1/admin/catalog/products?q=Active&lang=en');
    expect(lastPage).toContainEqual(['1']);
  });

  it('leaves the variants of a family out when asked for the loose ones (FC 148)', async () => {
    const asked = async (query: string) => {
      const res = await read(`/v1/admin/catalog/products${query}`);
      // Right before the cursor and the LIMIT, the last five.
      return [res.statusCode, lastPage.at(-6)];
    };
    expect(await asked('')).toEqual([200, 0]);
    expect(await asked('?loose=false')).toEqual([200, 0]);
    expect(await asked('?loose=true')).toEqual([200, 1]);
    const wrong = await read('/v1/admin/catalog/products?loose=1');
    expect(wrong.statusCode).toBe(400);
  });

  it('answers an empty list without asking for facets or galleries (FC 084 T2.6)', async () => {
    statements.length = 0;
    const res = await read('/v1/admin/catalog/products');
    expect(res.json()).toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
      limit: 50,
    });
    expect(
      statements.filter(
        (text) =>
          text.includes('product_facet_links') || text.includes('product_media')
      )
    ).toEqual([]);
  });

  it('reads the facets and the galleries of a page in two statements, not two for each product (FC 084 T2.6)', async () => {
    for (const n of [1, 2, 3, 4]) {
      await create({
        sku: `PACK-${n}`,
        slug: `mochila-${n}`,
        facetValueIds: [20],
      });
    }
    statements.length = 0;
    const res = await read('/v1/admin/catalog/products?limit=10');
    expect(res.json().items).toHaveLength(4);
    const ran = (table: string) =>
      statements.filter((text) => text.includes(table)).length;
    expect([
      ran('FROM products p'),
      ran('product_facet_links'),
      ran('product_media'),
      ran('SELECT pc.product_id, c.slug, pc.is_featured'),
    ]).toEqual([1, 1, 1, 1]);
  });

  describe('its type, its values and their documents (FC 147 T1.2)', () => {
    const edit = (patch: Record<string, unknown>) =>
      write('PATCH', '/v1/admin/catalog/products/1', patch);
    const DOC = 'https://maker.example/uiaa.pdf';
    const doc = (evidenceUrl: string | null, valueId = 40) => ({
      facetEvidences: [{ valueId, evidenceUrl }],
    });
    const linkRows = () => model.links.map(([, id, url]) => [id, url]);

    it('creates one of a type with what it requires, and answers its type and documents', async () => {
      const res = await create({
        productTypeId: 1,
        facetValueIds: [40, 30],
        ...doc(DOC),
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ productTypeId: 1, ...doc(DOC) });
      expect(linkRows()).toEqual([
        [40, DOC],
        [30, null],
      ]);
      // P2: each property once, in ascending order of id; the retired one the type names too.
      expect(lockedGroups).toEqual([2, 3, 4]);
    });

    it('has no type nor documents unless told', async () => {
      expect((await create()).json()).toMatchObject({
        productTypeId: null,
        facetEvidences: [],
      });
    });

    it.each([
      ['an unknown type', { productTypeId: 9 }, 422, 'CAT_REFERENCE_INVALID'],
      ['a retired type', { productTypeId: 2 }, 422, 'CAT_REFERENCE_INVALID'],
      [
        'a retired value',
        { facetValueIds: [32] },
        422,
        'CAT_REFERENCE_INVALID',
      ],
      [
        'two sizes',
        { facetValueIds: [30, 31] },
        400,
        'CAT_VARIANT_AXIS_SINGLE_VALUE',
      ],
      [
        'a type without its size',
        { productTypeId: 1 },
        400,
        'CAT_REQUIRED_ATTRIBUTE_MISSING',
      ],
      [
        'a certificate without its document',
        { facetValueIds: [40] },
        400,
        'CAT_DOCUMENT_EVIDENCE_REQUIRED',
      ],
      [
        'the document of a value it does not have',
        doc(DOC),
        400,
        'CAT_DOCUMENT_EVIDENCE_REQUIRED',
      ],
    ])(
      'refuses %s and creates nothing',
      async (_case, patch, status, detail) => {
        const res = await create(patch);
        expect(res.statusCode).toBe(status);
        expect(res.json()).toMatchObject({ detail });
        expect(model.products).toHaveLength(0);
      }
    );

    it.each([
      ['plain http', 'http://maker.example/a.pdf'],
      ['a script', 'javascript:alert(1)'],
      ['more than 500 characters', `https://x.example/${'a'.repeat(500)}`],
    ])('refuses a document that is %s (400)', async (_case, url) => {
      const res = await create({ facetValueIds: [40], ...doc(url) });
      expect(res.json()).toMatchObject({ detail: 'CAT_VALIDATION_ERROR' });
    });

    it('keeps a document nobody mentions, and takes it away only when told (O1)', async () => {
      await create({ facetValueIds: [40], ...doc(DOC) });
      expect((await edit({ facetValueIds: [40, 20] })).json()).toMatchObject(
        doc(DOC)
      );
      expect((await edit(doc(null))).json()).toMatchObject({
        detail: 'CAT_DOCUMENT_EVIDENCE_REQUIRED',
      });
      const other = 'https://maker.example/en.pdf';
      expect((await edit(doc(other))).json()).toMatchObject(doc(other));
      expect((await edit(doc(DOC, 30))).json()).toMatchObject({
        detail: 'CAT_DOCUMENT_EVIDENCE_REQUIRED',
      });
    });

    it('never judges an edit that leaves its type, its values and its documents as they are (O2)', async () => {
      await create({ facetValueIds: [20] });
      // Saved before the rules: two sizes, one of them retired since, and a retired type.
      model.links = [
        [1, 30, null],
        [1, 31, null],
        [1, 32, null],
      ];
      model.products[0].product_type_id = 2;
      lockedGroups.length = 0;
      const res = await edit({
        priceMxnCents: 99000,
        facetValueIds: [32, 31, 30],
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        productTypeId: 2,
        facetValueIds: [30, 31, 32],
      });
      expect(lockedGroups).toEqual([]);
      // Touching the values judges them: the retired value and the retired type may stay.
      expect((await edit({ facetValueIds: [30, 31] })).json()).toMatchObject({
        detail: 'CAT_VARIANT_AXIS_SINGLE_VALUE',
      });
      expect((await edit({ facetValueIds: [30, 32] })).statusCode).toBe(200);
    });

    it('changes the type or takes it away, and a retired value is not what a type requires', async () => {
      await create({ facetValueIds: [30] });
      expect((await edit({ productTypeId: 1 })).json()).toMatchObject({
        productTypeId: 1,
      });
      model.links = [[1, 32, null]];
      expect((await edit({ facetValueIds: [32, 20] })).json()).toMatchObject({
        detail: 'CAT_REQUIRED_ATTRIBUTE_MISSING',
      });
      expect((await edit({ productTypeId: null })).json()).toMatchObject({
        productTypeId: null,
        facetValueIds: [32],
      });
    });
  });

  describe('where it is featured by hand (FC 144)', () => {
    const edit = (patch: Record<string, unknown>) =>
      write('PATCH', '/v1/admin/catalog/products/1', patch);
    const pin = (discipline: string | null, until: string | null = null) => ({
      featuredDiscipline: discipline,
      featuredUntil: until,
    });
    const TWO = { disciplines: ['montana', 'escalada'] };
    const JANUARY = pin('escalada', '2027-01-31');

    it('is featured nowhere unless asked, and where asked when it is created', async () => {
      expect((await create()).json()).toMatchObject(pin(null));
      const res = await create({
        ...TWO,
        ...JANUARY,
        sku: 'PACK-40',
        slug: 'mochila-40',
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject(JANUARY);
      const listed = await read('/v1/admin/catalog/products');
      expect(listed.json().items).toMatchObject([pin(null), JANUARY]);
    });

    it('keeps it with its day when an edit says nothing of it, while the discipline stays', async () => {
      await create({ ...TWO, ...JANUARY });
      expect((await edit({ priceMxnCents: 99000 })).json()).toMatchObject(
        JANUARY
      );
      const moved = await edit({ disciplines: ['escalada', 'campismo'] });
      expect(moved.json()).toMatchObject(JANUARY);
      const left = await edit({ disciplines: ['campismo'] });
      expect(left.json()).toMatchObject(pin(null));
    });

    it('moves it, changes its day and takes it away, alone or with the disciplines', async () => {
      await create({ ...TWO, ...JANUARY });
      expect(
        (await edit({ featuredDiscipline: 'montana' })).json()
      ).toMatchObject(pin('montana'));
      expect((await edit(pin('montana', '2027-02-28'))).json()).toMatchObject(
        pin('montana', '2027-02-28')
      );
      const both = await edit({
        disciplines: ['campismo'],
        ...pin('campismo'),
      });
      expect(both.json()).toMatchObject(pin('campismo'));
      expect((await edit(pin(null))).json()).toMatchObject(pin(null));
      expect(model.pins.size).toBe(0);
    });

    it.each([
      ['a discipline that is not its own', pin('campismo')],
      [
        'one the same edit takes away',
        { disciplines: ['escalada'], ...pin('montana') },
      ],
      ['a retired one', pin('retirada')],
      ['two at once', { featuredDiscipline: ['montana', 'escalada'] }],
      ['a day without a discipline', { featuredUntil: '2027-02-28' }],
      ['a day with none', pin(null, '2027-02-28')],
      ['a day that does not exist', pin('montana', '2027-02-30')],
      ['a day written otherwise', pin('montana', '28/02/2027')],
    ])(
      'refuses %s with 400 and changes nothing (T1.3)',
      async (_case, patch) => {
        await create({ ...TWO, ...JANUARY });
        // A product may keep a discipline retired after it was chosen: featuring it there is refused.
        model.categories.push([1, 9, 2]);
        const res = await edit(patch);
        expect(res.statusCode).toBe(400);
        expect(res.json()).toMatchObject({ detail: 'CAT_VALIDATION_ERROR' });
        expect(model.pins.get(1)).toEqual({
          category: CATEGORIES.escalada,
          until: '2027-01-31',
        });
        const born = await create({
          sku: 'PACK-40',
          slug: 'mochila-40',
          ...pin('campismo'),
        });
        expect(born.statusCode).toBe(400);
        expect(model.products).toHaveLength(1);
      }
    );
  });

  describe('its disciplines (FC 114)', () => {
    const edit = (patch: Record<string, unknown>) =>
      write('PATCH', '/v1/admin/catalog/products/1', patch);
    const SEVERAL = {
      discipline: 'montana',
      disciplines: ['campismo', 'montana', 'escalada'],
    };

    it('creates it in several, the named one first whatever the order of the list (T0.1, T2.1)', async () => {
      const res = await create(SEVERAL);
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        discipline: 'montana',
        disciplines: ['montana', 'campismo', 'escalada'],
      });
      expect(model.products[0].category_id).toBe(1);
      expect(model.categories).toEqual([
        [1, 1, 0],
        [1, 3, 1],
        [1, 2, 2],
      ]);
    });

    it('takes the first of the list when a new product names no main one, and the only one as a list', async () => {
      const list = await create({
        discipline: undefined,
        disciplines: ['escalada', 'montana'],
      });
      expect(list.json()).toMatchObject({
        discipline: 'escalada',
        disciplines: ['escalada', 'montana'],
      });
      const alone = await create({ sku: 'PACK-40', slug: 'mochila-40' });
      expect(alone.json().disciplines).toEqual(['montana']);
    });

    it.each([
      ['none at all', { discipline: undefined }],
      ['an empty list', { disciplines: [] }],
      ['one twice', { disciplines: ['montana', 'montana'] }],
      ['a main one out of the list', { disciplines: ['escalada'] }],
    ])(
      'refuses %s with 400 and creates nothing (T1.1)',
      async (_case, body) => {
        const res = await create(body);
        expect(res.statusCode).toBe(400);
        expect(res.json()).toMatchObject({ detail: 'CAT_VALIDATION_ERROR' });
        expect(model.products).toEqual([]);
        expect(model.categories).toEqual([]);
      }
    );

    it('refuses a retired one among several with 422 (T1.1 A)', async () => {
      const res = await create({ disciplines: ['montana', 'retirada'] });
      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ detail: 'CAT_REFERENCE_INVALID' });
      expect(model.products).toEqual([]);
    });

    it('keeps the main one when an edit reorders the list without naming it (T2.1)', async () => {
      await create(SEVERAL);
      const res = await edit({ disciplines: ['escalada', 'montana'] });
      expect(res.json()).toMatchObject({
        discipline: 'montana',
        disciplines: ['montana', 'escalada'],
      });
      expect(model.products[0].category_id).toBe(1);
    });

    it('passes the main one to the next the product had when it leaves the list (T0.1)', async () => {
      await create(SEVERAL);
      const res = await edit({ disciplines: ['escalada', 'campismo'] });
      expect(res.json()).toMatchObject({
        discipline: 'campismo',
        disciplines: ['campismo', 'escalada'],
      });
      expect(model.products[0].category_id).toBe(3);
    });

    it('moves the main one when the edit names it, and a main one alone is the whole list', async () => {
      await create(SEVERAL);
      const moved = await edit({ ...SEVERAL, discipline: 'escalada' });
      expect(moved.json().disciplines).toEqual([
        'escalada',
        'campismo',
        'montana',
      ]);
      const alone = await edit({ discipline: 'campismo' });
      expect(alone.json().disciplines).toEqual(['campismo']);
    });

    it('refuses an edit whose main one is not in the list, changing nothing (T2.1)', async () => {
      await create(SEVERAL);
      const before = [...model.categories];
      const res = await edit({
        discipline: 'campismo',
        disciplines: ['montana'],
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ detail: 'CAT_VALIDATION_ERROR' });
      expect(model.categories).toEqual(before);
    });

    it('shows the main one of a product without its row, and any save puts the row back (Amendment 1)', async () => {
      await create();
      const others: [number, number, number] = [1, 2, 1];
      model.categories = [others];
      const read1 = await read('/v1/admin/catalog/products/1');
      expect(read1.json().disciplines).toEqual(['montana', 'escalada']);
      const listed = await read('/v1/admin/catalog/products');
      expect(listed.json().items[0].disciplines).toEqual([
        'montana',
        'escalada',
      ]);
      await edit({ priceMxnCents: 99000 });
      expect(model.categories).toEqual([others, [1, 1, 0]]);
      await edit({ priceMxnCents: 98000 });
      expect(model.categories).toHaveLength(2);
      model.categories = [];
      await write('PATCH', '/v1/admin/catalog/products/1/media', {
        images: [{ sha256: sha('b') }],
      });
      expect(model.categories).toEqual([[1, 1, 0]]);
    });

    it('searches the list by any discipline of a product, the main one or not (T2.2)', async () => {
      statements.length = 0;
      await read('/v1/admin/catalog/products?q=escalada&lang=es-MX');
      const listing = statements.find((text) => text.includes('LIMIT ?'));
      expect(listing).toContain(
        'OR EXISTS (SELECT 1 FROM product_categories pc JOIN categories c2'
      );
      expect((listing as string).split('?').length - 1).toBe(lastPage.length);
      expect(
        lastPage.filter(
          (value) => Array.isArray(value) && value.includes('escalada')
        )
      ).toHaveLength(2);
    });
  });
});
