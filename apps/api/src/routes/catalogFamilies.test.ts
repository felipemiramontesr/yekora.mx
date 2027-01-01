/**
 * FC 148 F1 evidence, without a database: families through the real guard, routes and services
 * (catalog:write, Idempotency-Key, payload, audit). They are born whole or not at all; the family
 * decides what its variants share (A3); a variant is unique in it (T1.1) and is retired only with the
 * counts there are now (T1.4); loose products join one without losing anything (D4, D5).
 *
 * The database is a small in-memory model answering each statement by its text. What only a real
 * one proves (locks, constraints, the SQL itself) is in db.integration.test.ts.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_FAMILY_VARIANTS } from '../../../../lib/catalog/familyRules';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { ROUTE_CONTRACTS } from '../contract';
import { tokenHash } from '../services/authCrypto';
import type { Db, Transactional } from '../services/db';

const KEY = Buffer.alloc(32, 7).toString('base64');
const EDITOR = 'f0000000-0000-4000-8000-000000000001';
const SESSION = `__Host-yekora_session=${'e'.repeat(43)}`;
const FAMILIES = '/v1/admin/catalog/families';
const sha = (letter: string) => letter.repeat(64);

/* ---------- the in-memory model ---------- */

const CATEGORIES: Record<string, number> = {
  montana: 1,
  senderismo: 2,
  campismo: 3,
};
const slugOf = (id: number) =>
  Object.keys(CATEGORIES).find((slug) => CATEGORIES[slug] === id) as string;

/** Properties: 1 color and 2 size tell variants apart; 3 describes; 4 needs a document. */
const GROUPS: Record<number, { role: string; doc: number }> = {
  1: { role: 'variant_axis', doc: 0 },
  2: { role: 'variant_axis', doc: 0 },
  3: { role: 'descriptive', doc: 0 },
  4: { role: 'descriptive', doc: 1 },
};
const BLACK = 10;
const RED = 11;
const S26 = 20;
const S27 = 21;
const LEATHER = 30;
const NYLON = 31;
const UIAA = 40;
const VALUES: Record<number, { group: number; name: string }> = {
  [BLACK]: { group: 1, name: 'Negro' },
  [RED]: { group: 1, name: 'Rojo' },
  [S26]: { group: 2, name: '26' },
  [S27]: { group: 2, name: '27' },
  [LEATHER]: { group: 3, name: 'Cuero' },
  [NYLON]: { group: 3, name: 'Nailon' },
  [UIAA]: { group: 4, name: 'UIAA' },
};
/** Type 1 asks for a size. */
const REQUIRED: Record<number, number[]> = { 1: [2], 2: [] };

interface Family {
  id: number;
  slug: string;
  product_type_id: number;
  brand_id: number | null;
  name_es: string;
  name_en: string;
  description_es: string;
  description_en: string;
  allows_return: number;
  is_active: number;
}
interface Product extends Omit<Family, 'product_type_id'> {
  sku: string;
  product_type_id: number | null;
  category_id: number;
  price_mxn_cents: number;
  weight_grams: number;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  barcode: string | null;
  family_id: number | null;
  variant_key: string | null;
}
interface Photo {
  owner: number;
  value: number | null;
  media_sha256: string;
  is_primary: number;
  sort_order: number;
  active: boolean;
}
interface Model {
  families: Family[];
  products: Product[];
  axes: { family_id: number; group_id: number; is_visual_axis: number }[];
  familyCategories: {
    family_id: number;
    category: number;
    is_featured: number;
    featured_until: string | null;
  }[];
  categories: [number, number][];
  links: { product: number; value: number; url: string | null }[];
  familyPhotos: Photo[];
  productPhotos: Photo[];
  redirects: [string, number][];
  /** Units by product: in the web warehouse, held by an order, and travelling. */
  stock: Map<number, { stock: number; reserved_stock: number }>;
  moving: [number, number][];
  /** Values and families' slugs that are not as usual in a test. */
  retiredValues: Set<number>;
  typeActive: boolean;
  keys: Map<unknown, Record<string, unknown>>;
  audit: unknown[][];
}
const empty = (): Model => ({
  families: [],
  products: [],
  axes: [],
  familyCategories: [],
  categories: [],
  links: [],
  familyPhotos: [],
  productPhotos: [],
  redirects: [],
  stock: new Map(),
  moving: [],
  retiredValues: new Set(),
  typeActive: true,
  keys: new Map(),
  audit: [],
});
let model = empty();
/** Runs while a statement of a test is about to be answered, as another request would. */
let meanwhile: ((text: string) => void) | null = null;

const list = (value: unknown) => value as number[];
const activeValue = (id: number) => (model.retiredValues.has(id) ? 0 : 1);
const unitsOf = (id: number) =>
  model.stock.get(id) ?? { stock: 0, reserved_stock: 0 };
const photoOut = (photo: Photo) => ({
  media_sha256: photo.media_sha256,
  thumb_sha256: null,
  zoom_sha256: null,
  width: 300,
  height: 300,
  alt_text_es: null,
  alt_text_en: null,
  sort_order: photo.sort_order,
  is_primary: photo.is_primary,
});
const productOut = (product: Product) => ({
  ...product,
  ...unitsOf(product.id),
  discipline: slugOf(product.category_id),
  shipping_class: 'estandar',
  is_test: 0,
});
const mainOf = (familyId: number) =>
  model.familyCategories.find((one) => one.family_id === familyId)
    ?.category as number;
const familyOut = (family: Family) => ({
  ...family,
  shipping_class: 'estandar',
});

type Handler = (p: readonly unknown[]) => unknown[] | void;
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
    (p) => [model.keys.get(p[0])].filter((row) => row !== undefined),
  ],
  [
    'INSERT INTO idempotency_keys',
    (p) => {
      model.keys.set(p[0], {
        route: p[2],
        request_hash: p[3],
        response_status: p[4],
        response_body: p[6],
        expires_at: p[7],
      });
    },
  ],
  ['INSERT INTO audit_log', (p) => void model.audit.push([...p])],
  ['SELECT id FROM store_locations WHERE is_web', () => [{ id: 4 }]],
  [
    'INSERT INTO location_stock',
    (p) =>
      void model.stock.set(p[1] as number, {
        stock: p[2] as number,
        reserved_stock: 0,
      }),
  ],
  [
    'SELECT id FROM categories',
    (p) => [{ id: CATEGORIES[p[0] as string] }].filter(({ id }) => id),
  ],
  [
    'SELECT id FROM shipping_classes',
    (p) => (p[0] === 'estandar' ? [{ id: 1 }] : []),
  ],

  /* properties, values and types */
  [
    'SELECT id, code, name_es, name_en, is_required',
    ([id]) =>
      [GROUPS[id as number]]
        .filter((group) => group !== undefined)
        .map((group) => ({
          id,
          is_active: 1,
          role: group.role,
          requires_document: group.doc,
        })),
  ],
  [
    'SELECT group_id FROM product_facet_values WHERE id',
    ([ids]) =>
      [ids]
        .flat()
        .filter((id) => VALUES[id as number])
        .map((id) => ({ group_id: VALUES[id as number].group })),
  ],
  [
    'SELECT id, group_id, value_es',
    ([ids]) =>
      list(ids)
        .filter((id) => VALUES[id])
        .map((id) => ({
          id,
          group_id: VALUES[id].group,
          value_es: VALUES[id].name,
          value_en: `${VALUES[id].name} (en)`,
          is_active: activeValue(id),
        })),
  ],
  [
    'SELECT id, group_id, is_active FROM product_facet_values',
    ([id]) => [
      {
        id,
        group_id: VALUES[id as number].group,
        is_active: activeValue(id as number),
      },
    ],
  ],
  [
    'SELECT id FROM product_facet_values WHERE id = ? AND group_id',
    ([id]) => (activeValue(id as number) ? [{ id }] : []),
  ],
  ['SELECT is_active FROM product_types', () => [{ is_active: 1 }]],
  [
    'SELECT id FROM product_types',
    ([id]) => (model.typeActive ? [{ id }] : []),
  ],
  [
    'SELECT group_id FROM product_type_facet_groups',
    ([id]) => REQUIRED[id as number].map((group_id) => ({ group_id })),
  ],
  [
    'SELECT sha256, width FROM media_blobs',
    ([digests]) =>
      (digests as string[])
        .filter((digest) => 'abcd'.includes(digest[0]))
        .map((sha256) => ({ sha256, width: 300 })),
  ],

  /* families */
  [
    'SELECT id FROM product_families WHERE slug IN',
    ([slugs]) =>
      model.families.filter(({ slug }) => (slugs as string[]).includes(slug)),
  ],
  [
    'SELECT id FROM product_families WHERE slug =',
    ([slug]) => model.families.filter((family) => family.slug === slug),
  ],
  [
    'SELECT is_active FROM product_families',
    ([id]) => model.families.filter((family) => family.id === id),
  ],
  [
    'SELECT f.id, f.slug, f.product_type_id',
    (p) =>
      (p.length === 1
        ? model.families.filter((family) => family.id === p[0])
        : model.families
      ).map(familyOut),
  ],
  [
    'SELECT family_id, group_id, is_visual_axis',
    ([ids]) => model.axes.filter((one) => list(ids).includes(one.family_id)),
  ],
  [
    'SELECT fc.family_id, c.slug',
    ([ids]) =>
      model.familyCategories
        .filter((one) => list(ids).includes(one.family_id))
        .map((one) => ({ ...one, slug: slugOf(one.category) })),
  ],
  [
    'SELECT c.id, c.slug FROM product_family_categories',
    ([id]) =>
      model.familyCategories
        .filter((one) => one.family_id === id)
        .map(({ category }) => ({ id: category, slug: slugOf(category) })),
  ],
  [
    'SELECT m.family_id, k.value_id',
    ([ids]) =>
      list(ids).flatMap((family_id) => {
        const first = model.products.find((one) => one.family_id === family_id);
        return model.links
          .filter(
            (link) =>
              link.product === first?.id &&
              GROUPS[VALUES[link.value].group].role === 'descriptive'
          )
          .map((link) => ({
            family_id,
            value_id: link.value,
            evidence_url: link.url,
          }));
      }),
  ],
  [
    'SELECT m.family_id, m.axis_value_id',
    ([ids]) =>
      model.familyPhotos
        .filter((photo) => photo.active && list(ids).includes(photo.owner))
        .map((photo) => ({
          ...photoOut(photo),
          family_id: photo.owner,
          axis_value_id: photo.value,
        })),
  ],
  [
    'SELECT p.family_id, p.id',
    ([ids]) =>
      model.products
        .filter((one) => list(ids).includes(one.family_id as number))
        .map(productOut),
  ],
  [
    'INSERT INTO product_families',
    (p) => {
      model.families.push({
        id: model.families.length + 1,
        slug: p[0] as string,
        product_type_id: p[1] as number,
        brand_id: p[2] as number | null,
        name_es: p[4] as string,
        name_en: p[5] as string,
        description_es: p[6] as string,
        description_en: p[7] as string,
        allows_return: p[8] as number,
        is_active: 1,
      });
    },
  ],
  [
    'INSERT INTO product_family_axes',
    ([rows]) =>
      void model.axes.push(
        ...(rows as number[][]).map(([family_id, group_id, , visual]) => ({
          family_id,
          group_id,
          is_visual_axis: visual,
        }))
      ),
  ],
  [
    'DELETE FROM product_family_categories',
    ([id]) => {
      model.familyCategories = model.familyCategories.filter(
        (one) => one.family_id !== id
      );
    },
  ],
  [
    'INSERT INTO product_family_categories',
    ([rows]) =>
      void model.familyCategories.push(
        ...(rows as [number, number, number, number, string | null][]).map(
          ([family_id, category, , is_featured, featured_until]) => ({
            family_id,
            category,
            is_featured,
            featured_until,
          })
        )
      ),
  ],
  [
    'UPDATE product_families SET',
    (p) => {
      Object.assign(model.families.find((one) => one.id === p[8]) as Family, {
        name_es: p[0],
        name_en: p[1],
        description_es: p[2],
        description_en: p[3],
        brand_id: p[4],
        allows_return: p[6],
        is_active: p[7],
      });
    },
  ],
  [
    'UPDATE product_family_media SET is_active = 0',
    ([owner, value]) => {
      for (const photo of model.familyPhotos)
        if (photo.owner === owner && photo.value === value)
          photo.active = false;
    },
  ],
  [
    'INSERT INTO product_family_media',
    ([rows]) =>
      void model.familyPhotos.push(
        ...(rows as unknown[][]).map((row) => ({
          owner: row[0] as number,
          value: row[1] as number | null,
          media_sha256: row[2] as string,
          sort_order: row[7] as number,
          is_primary: row[8] as number,
          active: true,
        }))
      ),
  ],
  [
    'SELECT old_slug FROM catalog_slug_redirects',
    ([slugs]) =>
      model.redirects.filter(([slug]) => (slugs as string[]).includes(slug)),
  ],
  [
    'INSERT INTO catalog_slug_redirects',
    ([rows]) => void model.redirects.push(...(rows as [string, number][])),
  ],

  /* products */
  [
    'SELECT family_id FROM products',
    ([id]) => model.products.filter((one) => one.id === id),
  ],
  [
    'SELECT id FROM products WHERE slug IN',
    ([slugs]) =>
      model.products.filter(({ slug }) => (slugs as string[]).includes(slug)),
  ],
  [
    'SELECT id, sku FROM products',
    ([family, skus]) =>
      model.products.filter(
        (one) =>
          one.family_id === family && (skus as string[]).includes(one.sku)
      ),
  ],
  [
    'SELECT id, is_active FROM products WHERE family_id',
    ([id]) => model.products.filter((one) => one.family_id === id),
  ],
  [
    'SELECT id, sku, slug, product_type_id',
    ([ids]) =>
      model.products.filter(
        (one) => list(ids).includes(one.id) && one.family_id === null
      ),
  ],
  [
    'SELECT k.product_id, k.value_id',
    ([ids]) =>
      model.links
        .filter((link) => list(ids).includes(link.product))
        .map((link) => ({
          product_id: link.product,
          value_id: link.value,
          evidence_url: link.url,
          group_id: VALUES[link.value].group,
          role: GROUPS[VALUES[link.value].group].role,
        })),
  ],
  [
    'SELECT p.id, p.sku',
    ([id]) => model.products.filter((one) => one.id === id).map(productOut),
  ],
  [
    'SELECT id FROM products WHERE id',
    ([id]) => model.products.filter((one) => one.id === id),
  ],
  [
    'SELECT c.slug, pc.is_featured',
    ([id]) =>
      model.categories
        .filter(([product]) => product === id)
        .map(([, category]) => ({
          slug: slugOf(category),
          is_featured: 0,
          featured_until: null,
        })),
  ],
  [
    'SELECT value_id, evidence_url FROM product_facet_links',
    ([id]) =>
      model.links
        .filter((link) => link.product === id)
        .map((link) => ({ value_id: link.value, evidence_url: link.url })),
  ],
  [
    'SELECT m.media_sha256',
    ([id]) =>
      model.productPhotos.filter((photo) => photo.owner === id).map(photoOut),
  ],
  [
    'SELECT media_sha256 FROM product_media',
    ([ids]) =>
      model.productPhotos.filter((photo) => list(ids).includes(photo.owner)),
  ],
  [
    'INSERT INTO products (sku, slug, category_id, name_es',
    (p) => {
      const family = model.families.find((one) => one.id === p[11]) as Family;
      if (p[10] !== null && model.products.some((one) => one.barcode === p[10]))
        throw Object.assign(
          new Error("Duplicate entry for key 'uq_products_barcode'"),
          { code: 'ER_DUP_ENTRY' }
        );
      model.products.push({
        id: model.products.length + 1,
        sku: p[0] as string,
        slug: p[1] as string,
        category_id: mainOf(family.id),
        brand_id: null,
        name_es: p[2] as string,
        name_en: p[3] as string,
        description_es: '',
        description_en: '',
        price_mxn_cents: p[4] as number,
        weight_grams: p[5] as number,
        length_mm: p[6] as number,
        width_mm: p[7] as number,
        height_mm: p[8] as number,
        allows_return: 1,
        is_active: 1,
        product_type_id: family.product_type_id,
        family_id: family.id,
        variant_key: p[9] as string,
        barcode: p[10] as string | null,
      });
    },
  ],
  [
    'UPDATE products p JOIN product_families f',
    ([ids]) => {
      for (const product of model.products.filter((one) =>
        list(ids).includes(one.id)
      )) {
        const family = model.families.find(
          (one) => one.id === product.family_id
        ) as Family;
        product.category_id = mainOf(family.id);
        product.brand_id = family.brand_id;
        product.description_es = family.description_es;
        product.description_en = family.description_en;
        product.allows_return = family.allows_return;
      }
    },
  ],
  [
    'DELETE FROM product_categories WHERE product_id IN',
    ([ids]) => {
      model.categories = model.categories.filter(
        ([product]) => !list(ids).includes(product)
      );
    },
  ],
  [
    'INSERT INTO product_categories (product_id, category_id, sort_order) SELECT p.id, fc',
    ([ids]) => {
      for (const id of list(ids)) {
        const family = model.products.find((one) => one.id === id)?.family_id;
        model.categories.push(
          ...model.familyCategories
            .filter((one) => one.family_id === family)
            .map((one): [number, number] => [id, one.category])
        );
      }
    },
  ],
  [
    'DELETE k FROM product_facet_links',
    ([ids]) => {
      model.links = model.links.filter(
        (link) =>
          !list(ids).includes(link.product) ||
          GROUPS[VALUES[link.value].group].role !== 'descriptive'
      );
    },
  ],
  [
    'INSERT INTO product_facet_links',
    ([rows]) =>
      void model.links.push(
        ...(rows as [number, number, string | null | undefined][]).map(
          ([product, value, url = null]) => ({ product, value, url })
        )
      ),
  ],
  [
    'UPDATE products SET name_es = ?, name_en = ? WHERE',
    ([name_es, name_en, id]) =>
      void Object.assign(
        model.products.find((one) => one.id === id) as Product,
        { name_es, name_en }
      ),
  ],
  [
    'UPDATE products SET family_id',
    ([family_id, variant_key, name_es, name_en, id]) =>
      void Object.assign(
        model.products.find((one) => one.id === id) as Product,
        { family_id, variant_key, name_es, name_en }
      ),
  ],
  [
    'UPDATE products SET is_active = 0',
    ([ids]) => {
      for (const product of model.products)
        if (list(ids).includes(product.id)) product.is_active = 0;
    },
  ],
  [
    'UPDATE products SET category_id',
    (p) =>
      void Object.assign(
        model.products.find((one) => one.id === p[16]) as Product,
        { price_mxn_cents: p[6], is_active: p[13], barcode: p[15] }
      ),
  ],
  [
    'SELECT stock, reserved_stock FROM location_stock',
    ([ids]) => list(ids).map(unitsOf),
  ],
  [
    'SELECT i.quantity_requested',
    ([ids]) =>
      model.moving
        .filter(([product]) => list(ids).includes(product))
        .map(([, units]) => ({ units })),
  ],
];

const db: Db & Transactional = {
  async query<R>(text: string, params: readonly unknown[] = []) {
    meanwhile?.(text);
    const handler = HANDLERS.find(([start]) => text.startsWith(start));
    return (handler?.[1](params) ?? []) as R[];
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
    now: () => new Date('2026-12-31T18:00:00Z'),
  });
  await app.ready();
}, 30_000);

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  model = empty();
  meanwhile = null;
});

/** What the writes left in `audit_log`; the guard leaves there every request too. */
const writes = () => model.audit.filter((row) => row[2] !== 'catalog');

/* ---------- the requests ---------- */

let counter = 0;
/** Each write from its own address: the limit of requests per address is not what is tested here. */
async function write(method: 'POST' | 'PATCH', url: string, payload: object) {
  counter += 1;
  const res = await app.inject({
    method,
    url,
    remoteAddress: `10.1.${Math.floor(counter / 250)}.${(counter % 250) + 1}`,
    headers: { cookie: SESSION, 'idempotency-key': `family-${counter}` },
    payload,
  });
  return { status: res.statusCode, body: res.json() };
}
const refusal = (status: number, detail: string, facts: object = {}) => ({
  status,
  body: expect.objectContaining({ status, detail, ...facts }),
});

const variant = (suffix: string, color: number, size: number) => ({
  sku: `BOTA-${suffix}`,
  slug: `bota-${suffix.toLowerCase()}`,
  axisValueIds: [size, color],
  priceMxnCents: 100_000,
  weightGrams: 900,
  lengthMm: 300,
  widthMm: 200,
  heightMm: 100,
});
const boot = {
  slug: 'bota',
  productTypeId: 1,
  axes: [{ groupId: 1, isVisual: true }, { groupId: 2 }],
  nameEs: 'Bota',
  nameEn: 'Boot',
  descriptionEs: 'Alta.',
  descriptionEn: 'High.',
  disciplines: ['montana', 'senderismo'],
  featuredDiscipline: 'montana',
  featuredUntil: '2027-06-30',
  shippingClass: 'estandar',
};
const photosOf = (valueId: number | null, ...letters: string[]) => ({
  valueId,
  images: letters.map((letter) => ({ sha256: sha(letter) })),
});
const bootWith = (...variants: object[]) => ({
  ...boot,
  facetValueIds: [LEATHER, UIAA],
  facetEvidences: [{ valueId: UIAA, evidenceUrl: 'https://maker.example/a' }],
  galleries: [photosOf(BLACK, 'a', 'b')],
  variants,
});
const create = (body: object) => write('POST', FAMILIES, body);
/** A family with two black boots, 26 (4 units and a bar code) and 27. */
const standard = () =>
  create(
    bootWith(
      { ...variant('N26', BLACK, S26), stock: 4, barcode: '750148001' },
      variant('N27', BLACK, S27)
    )
  );
const edit = (patch: object, id = 1) =>
  write('PATCH', `${FAMILIES}/${id}`, patch);
const editProduct = (id: number, patch: object) =>
  write('PATCH', `/v1/admin/catalog/products/${id}`, patch);

/** A loose product already in the store, with some values. */
function loose(
  suffix: string,
  values: (number | [number, string])[],
  overrides: Partial<Product> = {}
): number {
  const id = model.products.length + 1;
  model.products.push({
    id,
    sku: `SUELTO-${suffix}`,
    slug: `suelto-${suffix.toLowerCase()}`,
    category_id: 3,
    brand_id: null,
    name_es: `Suelto ${suffix}`,
    name_en: `Loose ${suffix}`,
    description_es: 'Suelto.',
    description_en: 'Loose.',
    price_mxn_cents: 100_000,
    weight_grams: 900,
    length_mm: 300,
    width_mm: 200,
    height_mm: 100,
    allows_return: 1,
    is_active: 1,
    product_type_id: 1,
    barcode: null,
    family_id: null,
    variant_key: null,
    ...overrides,
  });
  model.links.push(
    ...values.map((one) => {
      const [value, url] = Array.isArray(one) ? one : [one, null];
      return { product: id, value, url };
    })
  );
  model.categories.push([id, 3]);
  model.productPhotos.push({
    owner: id,
    value: null,
    media_sha256: sha('c'),
    is_primary: 1,
    sort_order: 0,
    active: true,
  });
  return id;
}

/* ---------- the evidence ---------- */

describe('a family is born with its variants (FC 148 F1)', () => {
  it('creates it whole: names, values, disciplines, redirects, stock and audit (A1, A3, B1)', async () => {
    const { status, body } = await standard();
    expect(status).toBe(201);
    expect(body).toMatchObject({
      id: 1,
      slug: 'bota',
      discipline: 'montana',
      disciplines: ['montana', 'senderismo'],
      featuredDiscipline: 'montana',
      featuredUntil: '2027-06-30',
      allowsReturn: true,
      facetValueIds: [LEATHER, UIAA],
      facetEvidences: [
        { valueId: UIAA, evidenceUrl: 'https://maker.example/a' },
      ],
      galleries: [
        { valueId: BLACK, images: [{ isPrimary: true }, { isPrimary: false }] },
      ],
      variants: [
        {
          nameEs: 'Bota — Negro, 26',
          nameEn: 'Boot — Negro (en), 26 (en)',
          axisValueIds: [BLACK, S26],
          barcode: '750148001',
          stock: 4,
        },
        { sku: 'BOTA-N27', stock: 0, barcode: null },
      ],
    });
    const contract = ROUTE_CONTRACTS.find(
      (route) => route.method === 'POST' && route.path === FAMILIES
    );
    expect(contract?.responses[201].safeParse(body).success).toBe(true);
    expect(model.redirects).toEqual([
      ['bota-n26', 1],
      ['bota-n27', 1],
    ]);
    expect(model.categories).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
      [2, 2],
    ]);
    expect(writes().map((row) => row[2])).toEqual(['product_families']);
  });

  it('has photos of its own when no axis decides them', async () => {
    const { status, body } = await create({
      ...bootWith(variant('N26', BLACK, S26), variant('R26', RED, S26)),
      axes: [{ groupId: 1 }, { groupId: 2 }],
      facetValueIds: [],
      facetEvidences: [],
      // A version equal to the photo itself is no other version.
      galleries: [
        {
          valueId: null,
          images: [
            { sha256: sha('a'), thumbSha256: sha('a'), zoomSha256: sha('a') },
          ],
        },
      ],
      allowsReturn: false,
    });
    expect(status).toBe(201);
    expect(body).toMatchObject({
      allowsReturn: false,
      galleries: [{ valueId: null, images: [{ thumbSha256: null }] }],
    });
    expect(body.facetValueIds).toEqual([]);
  });

  const one = bootWith(variant('N26', BLACK, S26));
  it.each<[string, object, number, string, object?]>([
    [
      'the same combination twice',
      bootWith(variant('N26', BLACK, S26), variant('OTRA', BLACK, S26)),
      422,
      'CAT_FAMILY_MEMBER_REJECTED',
      { sku: 'BOTA-OTRA', reason: 'key' },
    ],
    [
      'a variant without a value of an axis',
      bootWith({ ...variant('N26', BLACK, S26), axisValueIds: [BLACK] }),
      422,
      'CAT_FAMILY_MEMBER_REJECTED',
      { reason: 'axis' },
    ],
    [
      'a variant with two values of an axis and none of the other',
      bootWith(variant('N26', BLACK, RED)),
      422,
      'CAT_FAMILY_MEMBER_REJECTED',
      { reason: 'axis' },
    ],
    [
      'a variant with the address of its family',
      bootWith({ ...variant('N26', BLACK, S26), slug: 'bota' }),
      409,
      'CAT_CONFLICT',
    ],
    [
      'an axis that only describes',
      { ...one, axes: [{ groupId: 1, isVisual: true }, { groupId: 3 }] },
      422,
      'CAT_REFERENCE_INVALID',
    ],
    [
      'an axis that does not exist',
      { ...one, axes: [{ groupId: 1, isVisual: true }, { groupId: 9 }] },
      422,
      'CAT_REFERENCE_INVALID',
    ],
    [
      'an axis among the values that describe it',
      { ...one, facetValueIds: [S27], facetEvidences: [] },
      400,
      'CAT_VALIDATION_ERROR',
    ],
    [
      'a value without its document',
      { ...one, facetEvidences: [] },
      400,
      'CAT_DOCUMENT_EVIDENCE_REQUIRED',
    ],
    [
      'no axis of the size its type requires',
      { ...one, axes: [{ groupId: 1, isVisual: true }] },
      400,
      'CAT_REQUIRED_ATTRIBUTE_MISSING',
    ],
    [
      'an unknown discipline',
      { ...one, disciplines: ['vela'], featuredDiscipline: null },
      422,
      'CAT_REFERENCE_INVALID',
    ],
    [
      'featuring it where it does not belong',
      { ...one, featuredDiscipline: 'campismo' },
      400,
      'CAT_VALIDATION_ERROR',
    ],
    [
      'an unknown shipping class',
      { ...one, shippingClass: 'flete' },
      422,
      'CAT_REFERENCE_INVALID',
    ],
    [
      'photos of a color no variant has',
      { ...one, galleries: [photosOf(BLACK, 'a'), photosOf(RED, 'a')] },
      400,
      'CAT_VALIDATION_ERROR',
    ],
    [
      'a color without photos',
      { ...one, galleries: [] },
      422,
      'CAT_FAMILY_GALLERY_REQUIRED',
    ],
    [
      'a photo never uploaded',
      { ...one, galleries: [photosOf(BLACK, 'f')] },
      422,
      'CAT_REFERENCE_INVALID',
    ],
    [
      'a name too long in Spanish',
      { ...one, nameEs: 'B'.repeat(195) },
      422,
      'CAT_COMPOSITE_NAME_TOO_LONG',
      { sku: 'BOTA-N26', locale: 'es-MX' },
    ],
    [
      'a name too long in English',
      { ...one, nameEn: 'B'.repeat(185) },
      422,
      'CAT_COMPOSITE_NAME_TOO_LONG',
      { locale: 'en' },
    ],
    [
      'two variants axes alike',
      { ...one, axes: [{ groupId: 1 }, { groupId: 1 }] },
      400,
      'CAT_VALIDATION_ERROR',
    ],
  ])(
    'refuses %s and saves nothing',
    async (_case, body, status, code, facts) => {
      expect(await create(body)).toEqual(refusal(status, code, facts));
      expect(model.families).toEqual([]);
      expect(model.products).toEqual([]);
      expect(writes()).toEqual([]);
    }
  );

  it('refuses a type retired meanwhile, and a value retired', async () => {
    model.retiredValues.add(S26);
    expect(await create(one)).toEqual(
      refusal(422, 'CAT_FAMILY_MEMBER_REJECTED', { reason: 'axis' })
    );
    model.retiredValues.clear();
    model.typeActive = false;
    expect(await create(one)).toEqual(
      refusal(422, 'CAT_FAMILY_MEMBER_REJECTED', { reason: 'type' })
    );
  });

  it('shares no address with a family, a product or a redirect, nor a bar code (B4)', async () => {
    await standard();
    const again = bootWith({
      ...variant('OTRA', BLACK, S26),
      barcode: '750148001',
    });
    for (const slug of ['bota', 'bota-n26'])
      expect(await create({ ...again, slug })).toEqual(
        refusal(409, 'CAT_CONFLICT')
      );
    expect(
      await create(bootWith({ ...variant('X', BLACK, S26), slug: 'bota-n27' }))
    ).toEqual(refusal(409, 'CAT_CONFLICT'));
    expect(await create({ ...again, slug: 'bota-baja' })).toEqual(
      refusal(409, 'CAT_BARCODE_CONFLICT')
    );
    // A loose product takes none of those addresses either.
    expect(
      await write('POST', '/v1/admin/catalog/products', {
        sku: 'SUELTO-X',
        slug: 'bota',
        priceMxnCents: 100_000,
        weightGrams: 900,
        lengthMm: 300,
        widthMm: 200,
        heightMm: 100,
        nameEs: 'Suelto',
        nameEn: 'Loose',
        descriptionEs: 'Suelto.',
        descriptionEn: 'Loose.',
        stock: 0,
        discipline: 'montana',
        shippingClass: 'estandar',
        images: [{ sha256: sha('a') }],
      })
    ).toEqual(refusal(409, 'CAT_CONFLICT'));
  });
});

describe('the list of families', () => {
  it('reads a page with words, and one without, and refuses a wrong query', async () => {
    const { body } = await standard();
    const get = async (query: string) => {
      const res = await app.inject({
        url: `${FAMILIES}${query}`,
        headers: { cookie: SESSION },
      });
      return { status: res.statusCode, body: res.json() };
    };
    const shown = await get('?q=bota');
    expect(shown).toMatchObject({ status: 200, body: { items: [body] } });
    const cut = await get('?limit=1');
    expect(cut.body.items).toEqual([body]);
    model.families.push({ ...model.families[0], id: 2, slug: 'bota-2' });
    const first = await get('?limit=1');
    expect(first.body.items).toHaveLength(1);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const next = await get(`?limit=1&cursor=${first.body.nextCursor}`);
    expect(next.status).toBe(200);
    expect(await get('?limit=51')).toMatchObject({ status: 400 });
    model.families = [];
    expect((await get('')).body.items).toEqual([]);
  });
});

describe('a family is edited, retired and brought back (A3, B3, T1.4)', () => {
  it('copies what it decides to every variant, and keeps what the request does not name', async () => {
    await standard();
    const { status, body } = await edit({
      nameEs: 'Bota alta',
      descriptionEs: 'Otra.',
      allowsReturn: false,
      facetValueIds: [NYLON],
      galleries: [photosOf(BLACK, 'd')],
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      nameEs: 'Bota alta',
      nameEn: 'Boot',
      disciplines: ['montana', 'senderismo'],
      featuredDiscipline: 'montana',
      facetValueIds: [NYLON],
      facetEvidences: [],
      galleries: [{ valueId: BLACK, images: [{ sha256: sha('d') }] }],
      variants: [
        { nameEs: 'Bota alta — Negro, 26' },
        { nameEs: 'Bota alta — Negro, 27' },
      ],
    });
    expect(model.products.map((one) => one.allows_return)).toEqual([0, 0]);
    expect(
      model.links.filter((link) => link.value === NYLON).map((l) => l.product)
    ).toEqual([1, 2]);
  });

  it('moves it to other disciplines, and it stops being featured where it no longer belongs', async () => {
    await standard();
    const { body } = await edit({ disciplines: ['campismo'] });
    expect(body).toMatchObject({
      discipline: 'campismo',
      featuredDiscipline: null,
    });
    expect(model.products.map((one) => one.category_id)).toEqual([3, 3]);
  });

  it.each<[string, object, number, string]>([
    ['an axis value', { facetValueIds: [S26] }, 400, 'CAT_VALIDATION_ERROR'],
    [
      'an unknown discipline',
      { disciplines: ['vela'] },
      422,
      'CAT_REFERENCE_INVALID',
    ],
    [
      'a name too long',
      { nameEs: 'B'.repeat(199) },
      422,
      'CAT_COMPOSITE_NAME_TOO_LONG',
    ],
    [
      'photos of a color it has not',
      { galleries: [photosOf(RED, 'a')] },
      400,
      'CAT_VALIDATION_ERROR',
    ],
    ['its slug', { slug: 'otra' }, 400, 'CAT_VALIDATION_ERROR'],
  ])('refuses %s', async (_case, patch, status, code) => {
    await standard();
    expect(await edit(patch)).toEqual(refusal(status, code));
  });

  it('names an unknown family CAT_NOT_FOUND', async () => {
    expect(await edit({ nameEs: 'X' })).toEqual(refusal(404, 'CAT_NOT_FOUND'));
  });

  it('is retired with its variants only once the counts of now are accepted, and comes back alone', async () => {
    await standard();
    model.stock.set(1, { stock: 4, reserved_stock: 1 });
    model.moving = [[2, 3]];
    const counts = { reservedUnits: 1, stockUnits: 4, inTransitUnits: 3 };
    expect(await edit({ isActive: false })).toEqual(
      refusal(409, 'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED', counts)
    );
    expect(
      await edit({
        isActive: false,
        confirmRetire: { ...counts, inTransitUnits: 2 },
      })
    ).toEqual(refusal(409, 'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED', counts));
    const off = await edit({ isActive: false, confirmRetire: counts });
    expect(off.body).toMatchObject({
      isActive: false,
      variants: [{ isActive: false }, { isActive: false }],
    });
    // Nothing is left to ask for: retiring it again changes nothing.
    expect((await edit({ isActive: false })).status).toBe(200);
    const on = await edit({ isActive: true });
    expect(on.body).toMatchObject({
      isActive: true,
      variants: [{ isActive: false }, { isActive: false }],
    });
  });
});

describe('a family takes more variants', () => {
  const add = (body: object, id = 1) =>
    write('POST', `${FAMILIES}/${id}/variants`, body);

  it('adds them with what it decides and the photos of a new color', async () => {
    await standard();
    const red = variant('R26', RED, S26);
    expect(await add({ variants: [red] })).toEqual(
      refusal(422, 'CAT_FAMILY_GALLERY_REQUIRED')
    );
    const { status, body } = await add({
      variants: [red],
      galleries: [photosOf(RED, 'c')],
    });
    expect(status).toBe(201);
    expect(body.variants[2]).toMatchObject({ nameEs: 'Bota — Rojo, 26' });
    expect(model.links.filter((link) => link.product === 3)).toEqual([
      { product: 3, value: LEATHER, url: null },
      { product: 3, value: UIAA, url: 'https://maker.example/a' },
      { product: 3, value: S26, url: null },
      { product: 3, value: RED, url: null },
    ]);
  });

  it('refuses a combination it has, a taken address, too many, and a retired or unknown family', async () => {
    await standard();
    expect(await add({ variants: [variant('X', BLACK, S27)] })).toEqual(
      refusal(422, 'CAT_FAMILY_MEMBER_REJECTED', { reason: 'key' })
    );
    expect(await add({ variants: [variant('N26', RED, S27)] })).toEqual(
      refusal(409, 'CAT_CONFLICT')
    );
    const many = Array.from({ length: MAX_FAMILY_VARIANTS - 1 }, (_, index) =>
      variant(`V${index}`, RED, S27)
    );
    expect(await add({ variants: many })).toEqual(
      refusal(400, 'CAT_VALIDATION_ERROR')
    );
    const red = { variants: [variant('R26', RED, S26)] };
    expect(await add(red, 7)).toEqual(refusal(404, 'CAT_NOT_FOUND'));
    model.families[0].is_active = 0;
    expect(await add(red)).toEqual(refusal(409, 'CAT_FAMILY_INACTIVE'));
  });
});

describe('a variant answers to its family (B2, T1.4, T1.1 A)', () => {
  it('saves its own fields, and the same value of the others', async () => {
    await standard();
    const { status, body } = await editProduct(1, {
      priceMxnCents: 120_000,
      barcode: '750148009',
      nameEs: 'Bota — Negro, 26',
      discipline: 'montana',
      disciplines: ['montana', 'senderismo'],
      isActive: true,
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      priceMxnCents: 120_000,
      barcode: '750148009',
      familyId: 1,
    });
  });

  it.each([
    { nameEs: 'Otro' },
    { discipline: 'senderismo' },
    { discipline: 'montana' },
    { disciplines: ['montana'] },
    { disciplines: ['montana', 'campismo'] },
    { featuredDiscipline: 'montana' },
    { featuredUntil: '2027-01-31' },
    { facetValueIds: [BLACK, S27] },
  ])('leaves %j to the family', async (patch) => {
    await standard();
    expect(await editProduct(1, patch)).toEqual(
      refusal(400, 'CAT_FAMILY_MANAGED_FIELD')
    );
  });

  it('leaves its photos to the family', async () => {
    await standard();
    expect(
      await write('PATCH', '/v1/admin/catalog/products/1/media', {
        images: [{ sha256: sha('a') }],
      })
    ).toEqual(refusal(400, 'CAT_FAMILY_MANAGED_FIELD'));
  });

  it('is retired with the counts of now, and comes back while its family and its values are active', async () => {
    await standard();
    const counts = { reservedUnits: 0, stockUnits: 4, inTransitUnits: 0 };
    expect(await editProduct(1, { isActive: false })).toEqual(
      refusal(409, 'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED', counts)
    );
    expect(
      await editProduct(1, { isActive: false, confirmRetire: counts })
    ).toMatchObject({ body: { isActive: false } });
    model.families[0].is_active = 0;
    expect(await editProduct(1, { isActive: true })).toEqual(
      refusal(409, 'CAT_FAMILY_INACTIVE')
    );
    model.families[0].is_active = 1;
    model.retiredValues.add(S26);
    expect(await editProduct(1, { isActive: true })).toEqual(
      refusal(422, 'CAT_FAMILY_MEMBER_REJECTED')
    );
    model.retiredValues.clear();
    expect(await editProduct(1, { isActive: true })).toMatchObject({
      body: { isActive: true },
    });
  });

  it('changes nothing when it joined a family after the request began', async () => {
    await standard();
    const id = loose('A', [RED, S26]);
    meanwhile = (text) => {
      if (text.startsWith('SELECT p.id, p.sku'))
        model.products[id - 1].family_id = 1;
    };
    expect(await editProduct(id, { priceMxnCents: 1 })).toEqual(
      refusal(409, 'CAT_CONFLICT')
    );
  });

  it('names an unknown product CAT_NOT_FOUND', async () => {
    expect(await editProduct(99, { priceMxnCents: 1 })).toEqual(
      refusal(404, 'CAT_NOT_FOUND')
    );
  });
});

describe('loose products join a family (D4, D5)', () => {
  const merge = (body: object) => write('POST', `${FAMILIES}/merge`, body);
  const galleries = [photosOf(BLACK, 'c'), photosOf(RED, 'c')];

  it('makes one out of them: they keep SKU, price and stock, and their past is audited', async () => {
    const a = loose('A', [BLACK, S26, LEATHER]);
    const b = loose('B', [RED, S26, LEATHER]);
    model.stock.set(a, { stock: 2, reserved_stock: 0 });
    const body = { family: boot, productIds: [b, a] };
    expect(await merge(body)).toEqual(
      refusal(422, 'CAT_FAMILY_GALLERY_REQUIRED')
    );
    const merged = await merge({ ...body, galleries });
    expect(merged.status).toBe(201);
    expect(merged.body).toMatchObject({
      facetValueIds: [LEATHER],
      variants: [
        { id: a, sku: 'SUELTO-A', nameEs: 'Bota — Negro, 26', stock: 2 },
        { id: b, nameEs: 'Bota — Rojo, 26' },
      ],
    });
    expect(merged.body.redirects).toHaveLength(4);
    expect(merged.body.redirects[0]).toEqual({
      locale: 'es-MX',
      from: '/catalogo/suelto-a/',
      to: '/catalogo/bota/',
    });
    expect(JSON.parse(writes()[0][4] as string)).toMatchObject({
      family: null,
      products: [{ nameEs: 'Suelto B' }, { nameEs: 'Suelto A' }],
    });
    expect(model.redirects).toEqual([
      ['suelto-a', 1],
      ['suelto-b', 1],
    ]);
  });

  it('adds them to one that exists, once someone chose what describes it', async () => {
    await standard();
    const id = loose('C', [RED, S27, NYLON]);
    const body = {
      familyId: 1,
      productIds: [id],
      galleries: [photosOf(RED, 'c')],
    };
    expect(await merge(body)).toEqual(
      refusal(409, 'CAT_FAMILY_DESCRIPTION_DIFFERS')
    );
    const merged = await merge({ ...body, facetValueIds: [NYLON] });
    expect(merged.body).toMatchObject({
      id: 1,
      facetValueIds: [NYLON],
      variants: [{}, {}, { id, nameEs: 'Bota — Rojo, 27' }],
    });
    // A variant joins no other family, and neither does one that does not exist.
    for (const productIds of [[id], [99]])
      expect(await merge({ ...body, productIds })).toEqual(
        refusal(422, 'CAT_REFERENCE_INVALID')
      );
  });

  it('asks which document stays when they differ in it', async () => {
    const a = loose('A', [BLACK, S26, [UIAA, 'https://maker.example/a']]);
    const b = loose('B', [RED, S26, [UIAA, 'https://maker.example/b']]);
    const c = loose('C', [RED, S27, UIAA]);
    const body = { family: boot, productIds: [a, b, c], galleries };
    expect(await merge(body)).toEqual(
      refusal(409, 'CAT_FAMILY_DESCRIPTION_DIFFERS')
    );
    const merged = await merge({
      ...body,
      facetEvidences: [
        { valueId: UIAA, evidenceUrl: 'https://maker.example/b' },
      ],
    });
    expect(merged.body.facetEvidences).toEqual([
      { valueId: UIAA, evidenceUrl: 'https://maker.example/b' },
    ]);
  });

  it('joins none of another type or return, nor without a value of each axis', async () => {
    const typed = loose('T', [BLACK, S26], { product_type_id: 2 });
    const final = loose('F', [BLACK, S26], { allows_return: 0 });
    const bare = loose('B', [BLACK]);
    for (const [id, reason] of [
      [typed, 'type'],
      [final, 'return'],
      [bare, 'axis'],
    ] as const)
      expect(
        await merge({
          family: boot,
          productIds: [id],
          galleries: [galleries[0]],
        })
      ).toEqual(refusal(422, 'CAT_FAMILY_MEMBER_REJECTED', { reason }));
  });

  it('refuses a taken address, an unknown family, and both or none of the two', async () => {
    const a = loose('A', [BLACK, S26]);
    const body = { productIds: [a], galleries: [galleries[0]] };
    expect(
      await merge({ ...body, family: { ...boot, slug: 'suelto-a' } })
    ).toEqual(refusal(409, 'CAT_CONFLICT'));
    expect(await merge({ ...body, familyId: 7 })).toEqual(
      refusal(404, 'CAT_NOT_FOUND')
    );
    for (const host of [{}, { family: boot, familyId: 1 }])
      expect(await merge({ ...body, ...host })).toEqual(
        refusal(400, 'CAT_VALIDATION_ERROR')
      );
  });
});
