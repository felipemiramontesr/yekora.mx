/**
 * Products of the catalog backoffice (FC 029 F2b2): list, read, create, edit, retire, their
 * facets and their gallery, inside the transaction of the request's Idempotency-Key.
 *
 * - Nothing is deleted: a product is retired with `is_active = 0` and an image leaves a gallery
 *   with `is_active = 0` (T2.3c). The SKU and the slug never change once created: orders and
 *   published URLs name them.
 * - Discipline, shipping class and brand must exist and be active (CAT_REFERENCE_INVALID); the
 *   stock of an existing product is changed only by an inventory movement (FC 084:
 *   INV_DIRECT_STOCK_EDIT_FORBIDDEN), and creating one with units opens its ledger.
 * - A product belongs to 1 to 20 disciplines (FC 114), one of them the main one, which
 *   `products.category_id` names and `product_categories` holds with `sort_order` 0. Reads put the
 *   main one first from that column, so a product whose row is missing (created between migration
 *   036 and FC 114) still shows it, and every write here puts the row back.
 * - A product may be featured on the home page in one of its disciplines, until a day or without
 *   an end (FC 144): `is_featured` and `featured_until` of that row of `product_categories`.
 *   Rewriting the disciplines deletes those rows, so every write settles what is featured after it.
 * - A product's properties are the values of the groups it is linked to; each must belong to an
 *   active group (CAT_REFERENCE_INVALID). There is no level (FC 048): it is not a field, nor a
 *   group of its own.
 * - A product is born with its gallery (FC 049): 1 to 5 photos, already uploaded, in the same
 *   transaction as the product; one that is not in `media_blobs` refuses the whole creation.
 * - Each photo has up to three versions cut from one crop (FC 117 B1): `media_sha256` for the page
 *   (up to 800 px), `thumb_sha256` (300 px) and `zoom_sha256` (up to 2000 px, the viewer). T1.4
 *   requires them of every photo new to a gallery; one saved before them keeps working as it is.
 *
 * Every statement is static SQL with `?` placeholders (A03); lists of ids are walked one
 * statement at a time instead of building an `IN (…)`.
 *
 * @module
 */
import {
  judgeGalleryItemVariants,
  MAX_DISCIPLINES,
  reconcilePrimaryDiscipline,
  validateProductDisciplines,
} from '../../../../lib/catalog/adminTypes';
import { judgePinWrite } from '../../../../lib/catalog/featuredGates';
import type { CatalogRefusal, Change } from './catalogAdmin';
import type { Db, TxQuery } from './db';
import { pageOf } from '../lib/keyset';
import { judgeSearch } from '../lib/likePattern';
import { codesShowing } from '../lib/searchLabels';
import { recordInitialStock } from './inventoryLedger';

/** Why a product write was refused, besides the generic catalog refusals. */
export type ProductRefusal =
  | CatalogRefusal
  | 'CAT_VALIDATION_ERROR'
  | 'CAT_REFERENCE_INVALID'
  | 'CAT_MEDIA_VARIANTS_REQUIRED'
  | 'INV_DIRECT_STOCK_EDIT_FORBIDDEN';

/** One image to place in a gallery: uploaded digests of its versions and its alt texts. */
interface GalleryInput {
  sha256: string;
  thumbSha256: string | null;
  zoomSha256: string | null;
  altEs: string | null;
  altEn: string | null;
}

/** One image of a gallery. */
interface GalleryImage {
  sha256: string;
  thumbSha256: string | null;
  zoomSha256: string | null;
  /** Side of its largest version (FC 117 T2.2: the notice of a small photo reads it). */
  width: number;
  height: number;
  altEs: string | null;
  altEn: string | null;
  sortOrder: number;
  isPrimary: boolean;
}

/** A product as the backoffice shows it. */
interface AdminProduct {
  id: number;
  sku: string;
  slug: string;
  nameEs: string;
  nameEn: string;
  descriptionEs: string;
  descriptionEn: string;
  priceMxnCents: number;
  stock: number;
  reservedStock: number;
  discipline: string;
  /** Every discipline it belongs to, the main one first (FC 114). */
  disciplines: string[];
  /** The one it is featured in by hand on the home page, or null (FC 144). */
  featuredDiscipline: string | null;
  /** Last day it is, in Mexico City (`YYYY-MM-DD`), or null without an end. */
  featuredUntil: string | null;
  brandId: number | null;
  shippingClass: string;
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  allowsReturn: boolean;
  isActive: boolean;
  isTest: boolean;
  /** Values of the product's properties. */
  facetValueIds: number[];
  gallery: GalleryImage[];
}

/** The editable fields of a product, by reference slug or id. */
interface ProductFields {
  nameEs: string;
  nameEn: string;
  descriptionEs: string;
  descriptionEn: string;
  priceMxnCents: number;
  stock: number;
  brandId: number | null;
  shippingClass: string;
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  allowsReturn: boolean;
}

/** The disciplines a write asks for (FC 114): the main one, all of them, both or neither. */
interface AskedDisciplines {
  discipline?: string;
  disciplines?: string[];
}

/**
 * What a write says about featuring the product (FC 144): nothing keeps what it has, null stops
 * featuring it, and a discipline features it there until `featuredUntil`, or without an end.
 */
interface AskedPin {
  featuredDiscipline?: string | null;
  featuredUntil?: string | null;
}

/** The discipline a product is featured in, and its last day. */
interface Pin {
  slug: string;
  until: string | null;
}

/** A discipline linked to a product, with whether it is featured there. */
interface LinkedRow {
  slug: string;
  is_featured: number;
  /** `YYYY-MM-DD`, written by the database: as a DATE the driver would make it an instant. */
  featured_until: string | null;
}

/** What creating a product takes. */
type ProductCreate = ProductFields &
  AskedDisciplines &
  AskedPin & {
    sku: string;
    slug: string;
    facetValueIds: number[];
    images: readonly GalleryInput[];
  };

/** What editing a product may change. */
type ProductPatch = Partial<ProductFields> &
  AskedDisciplines &
  AskedPin & {
    isActive?: boolean;
    facetValueIds?: number[];
  };

interface ProductRow {
  id: number;
  sku: string;
  slug: string;
  name_es: string;
  name_en: string;
  description_es: string;
  description_en: string;
  price_mxn_cents: number;
  stock: number;
  reserved_stock: number;
  discipline: string;
  brand_id: number | null;
  shipping_class: string;
  weight_grams: number;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  allows_return: number;
  is_active: number;
  is_test: number;
}

/** Where a product is featured by hand, whether or not that day has passed; the console shows both. */
function pinOf(
  linked: readonly LinkedRow[]
): Pick<AdminProduct, 'featuredDiscipline' | 'featuredUntil'> {
  const row = linked.find((one) => Number(one.is_featured) === 1);
  return {
    featuredDiscipline: row?.slug ?? null,
    featuredUntil: row?.featured_until ?? null,
  };
}

const productOf = (
  row: ProductRow,
  linked: readonly LinkedRow[],
  facetValueIds: number[],
  gallery: GalleryImage[]
): AdminProduct => ({
  id: Number(row.id),
  sku: row.sku,
  slug: row.slug,
  nameEs: row.name_es,
  nameEn: row.name_en,
  descriptionEs: row.description_es,
  descriptionEn: row.description_en,
  priceMxnCents: Number(row.price_mxn_cents),
  stock: Number(row.stock),
  reservedStock: Number(row.reserved_stock),
  discipline: row.discipline,
  disciplines: [
    row.discipline,
    ...linked.map(({ slug }) => slug).filter((slug) => slug !== row.discipline),
  ],
  ...pinOf(linked),
  brandId: row.brand_id === null ? null : Number(row.brand_id),
  shippingClass: row.shipping_class,
  weightGrams: Number(row.weight_grams),
  lengthMm: Number(row.length_mm),
  widthMm: Number(row.width_mm),
  heightMm: Number(row.height_mm),
  allowsReturn: Number(row.allows_return) === 1,
  isActive: Number(row.is_active) === 1,
  isTest: Number(row.is_test) === 1,
  facetValueIds,
  gallery,
});

/**
 * Reads the search of the products (FC 105 F2): its pattern, the disciplines and the states
 * (active, retired) whose words hold it in the language of the screen, or null without words.
 *
 * @param q - `q` of the query.
 * @param lang - `lang` of the query.
 * @returns The search, or null to list every product.
 */
function productSearchOf(
  q: string | undefined,
  lang: 'es-MX' | 'en' | undefined
) {
  const verdict = judgeSearch(q);
  if (verdict.code !== 'QUERY_FILTERED_KEYSET') return null;
  return {
    pattern: verdict.pattern,
    disciplines: codesShowing(verdict.text, lang, (words) => words.disciplines),
    states: codesShowing(verdict.text, lang, (words) => ({
      '1': words.account.catalog.products.active,
      '0': words.account.catalog.products.retired,
    })),
  };
}

/**
 * One page of products, active or not, by Spanish name and continued by cursor; facets and
 * gallery come with each product. With words, only the products whose SKU, names, slug,
 * discipline or state hold them (FC 105 F2).
 *
 * @param db - Database port.
 * @param paging - The page size and where the previous page ended.
 * @param search - `q` and `lang` of the query.
 * @returns The page and the cursor of the next one.
 */
export async function listAdminProducts(
  db: Db,
  paging: { limit: number; cursor: { k: string; i: number } | null },
  search: { q?: string; lang?: 'es-MX' | 'en' } = {}
) {
  const name = paging.cursor?.k ?? null;
  const id = paging.cursor?.i ?? null;
  const found = productSearchOf(search.q, search.lang);
  const pattern = found?.pattern ?? null;
  const rows = await db.query<ProductRow>(
    String.raw`SELECT p.id, p.sku, p.slug, p.name_es, p.name_en, p.description_es, p.description_en, p.price_mxn_cents, COALESCE(ls.stock, 0) AS stock, COALESCE(ls.reserved_stock, 0) AS reserved_stock, c.slug AS discipline, p.brand_id, s.slug AS shipping_class, p.weight_grams, p.length_mm, p.width_mm, p.height_mm, p.allows_return, p.is_active, p.is_test FROM products p JOIN categories c ON c.id = p.category_id JOIN shipping_classes s ON s.id = p.shipping_class_id LEFT JOIN location_stock ls ON ls.product_id = p.id AND ls.location_id = (SELECT id FROM store_locations WHERE is_web_fulfillment = 1 AND is_active = 1) WHERE (? IS NULL OR p.sku LIKE ? ESCAPE '\\' OR p.name_es LIKE ? ESCAPE '\\' OR p.name_en LIKE ? ESCAPE '\\' OR p.slug LIKE ? ESCAPE '\\' OR c.slug IN (?) OR EXISTS (SELECT 1 FROM product_categories pc JOIN categories c2 ON c2.id = pc.category_id WHERE pc.product_id = p.id AND c2.slug IN (?)) OR CAST(p.is_active AS CHAR) IN (?)) AND (? IS NULL OR p.name_es > ? OR (p.name_es = ? AND p.id > ?)) ORDER BY p.name_es ASC, p.id ASC LIMIT ?`,
    [
      pattern,
      pattern,
      pattern,
      pattern,
      pattern,
      found?.disciplines ?? [''],
      found?.disciplines ?? [''],
      found?.states ?? [''],
      name,
      name,
      name,
      id,
      paging.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, paging.limit, (row) => ({
    k: row.name_es,
    i: Number(row.id),
  }));
  return { items: await fullProducts(db, page), ...rest };
}

/** The product row, with its references by slug. */
async function productRow(
  tx: TxQuery,
  id: number
): Promise<ProductRow | undefined> {
  const [row] = await tx.query<ProductRow>(
    'SELECT p.id, p.sku, p.slug, p.name_es, p.name_en, p.description_es, p.description_en, p.price_mxn_cents, COALESCE(ls.stock, 0) AS stock, COALESCE(ls.reserved_stock, 0) AS reserved_stock, c.slug AS discipline, p.brand_id, s.slug AS shipping_class, p.weight_grams, p.length_mm, p.width_mm, p.height_mm, p.allows_return, p.is_active, p.is_test FROM products p JOIN categories c ON c.id = p.category_id JOIN shipping_classes s ON s.id = p.shipping_class_id LEFT JOIN location_stock ls ON ls.product_id = p.id AND ls.location_id = (SELECT id FROM store_locations WHERE is_web_fulfillment = 1 AND is_active = 1) WHERE p.id = ?',
    [id]
  );
  return row;
}

/** Locks the product for the rest of the transaction, then reads it. */
async function lockedProduct(
  tx: TxQuery,
  id: number
): Promise<ProductRow | undefined> {
  const [found] = await tx.query<{ id: number }>(
    'SELECT id FROM products WHERE id = ? FOR UPDATE',
    [id]
  );
  return found ? productRow(tx, id) : undefined;
}

/** A row of `product_media` as the gallery reads it, with its largest version's size. */
interface ImageRow {
  media_sha256: string;
  thumb_sha256: string | null;
  zoom_sha256: string | null;
  width: number;
  height: number;
  alt_text_es: string | null;
  alt_text_en: string | null;
  sort_order: number;
  is_primary: number;
}

const galleryOf = (images: readonly ImageRow[]): GalleryImage[] =>
  images.map((image) => ({
    sha256: image.media_sha256,
    thumbSha256: image.thumb_sha256,
    zoomSha256: image.zoom_sha256,
    width: Number(image.width),
    height: Number(image.height),
    altEs: image.alt_text_es,
    altEn: image.alt_text_en,
    sortOrder: Number(image.sort_order),
    isPrimary: Number(image.is_primary) === 1,
  }));

/** The product with its disciplines, its property values and its active gallery. */
async function fullProduct(
  tx: TxQuery,
  row: ProductRow
): Promise<AdminProduct> {
  const linked = await tx.query<LinkedRow>(
    "SELECT c.slug, pc.is_featured, DATE_FORMAT(pc.featured_until, '%Y-%m-%d') AS featured_until FROM product_categories pc JOIN categories c ON c.id = pc.category_id WHERE pc.product_id = ? ORDER BY pc.sort_order ASC, c.id ASC",
    [row.id]
  );
  const values = await tx.query<{ value_id: number }>(
    'SELECT value_id FROM product_facet_links WHERE product_id = ? ORDER BY value_id ASC',
    [row.id]
  );
  const images = await tx.query<ImageRow>(
    'SELECT m.media_sha256, m.thumb_sha256, m.zoom_sha256, COALESCE(z.width, b.width) AS width, COALESCE(z.height, b.height) AS height, m.alt_text_es, m.alt_text_en, m.sort_order, m.is_primary FROM product_media m JOIN media_blobs b ON b.sha256 = m.media_sha256 LEFT JOIN media_blobs z ON z.sha256 = m.zoom_sha256 WHERE m.product_id = ? AND m.is_active = 1 ORDER BY m.is_primary DESC, m.sort_order ASC, m.id ASC',
    [row.id]
  );
  return productOf(
    row,
    linked,
    values.map((value) => Number(value.value_id)),
    galleryOf(images)
  );
}

/**
 * The products of a page with their disciplines, property values and galleries, three statements
 * for all of them instead of three for each (FC 084 T2.6).
 */
async function fullProducts(
  db: Db,
  rows: readonly ProductRow[]
): Promise<AdminProduct[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [linked, values, images] = await Promise.all([
    db.query<LinkedRow & { product_id: number }>(
      "SELECT pc.product_id, c.slug, pc.is_featured, DATE_FORMAT(pc.featured_until, '%Y-%m-%d') AS featured_until FROM product_categories pc JOIN categories c ON c.id = pc.category_id WHERE pc.product_id IN (?) ORDER BY pc.sort_order ASC, c.id ASC",
      [ids]
    ),
    db.query<{ product_id: number; value_id: number }>(
      'SELECT product_id, value_id FROM product_facet_links WHERE product_id IN (?) ORDER BY value_id ASC',
      [ids]
    ),
    db.query<ImageRow & { product_id: number }>(
      'SELECT m.product_id, m.media_sha256, m.thumb_sha256, m.zoom_sha256, COALESCE(z.width, b.width) AS width, COALESCE(z.height, b.height) AS height, m.alt_text_es, m.alt_text_en, m.sort_order, m.is_primary FROM product_media m JOIN media_blobs b ON b.sha256 = m.media_sha256 LEFT JOIN media_blobs z ON z.sha256 = m.zoom_sha256 WHERE m.product_id IN (?) AND m.is_active = 1 ORDER BY m.is_primary DESC, m.sort_order ASC, m.id ASC',
      [ids]
    ),
  ]);
  return rows.map((row) =>
    productOf(
      row,
      linked.filter((link) => Number(link.product_id) === Number(row.id)),
      values
        .filter((value) => Number(value.product_id) === Number(row.id))
        .map((value) => Number(value.value_id)),
      galleryOf(
        images.filter((image) => Number(image.product_id) === Number(row.id))
      )
    )
  );
}

/**
 * One product, active or not, with its facets and gallery.
 *
 * @param db - Database port.
 * @param id - The product.
 * @returns The product, or null.
 */
export async function readAdminProduct(
  db: Db,
  id: number
): Promise<AdminProduct | null> {
  const row = await productRow(db, id);
  return row ? fullProduct(db, row) : null;
}

/** Ids of the active references a product points to, or null when one is missing or retired. */
async function references(
  tx: TxQuery,
  fields: Pick<ProductFields, 'shippingClass' | 'brandId'>
): Promise<{ shipping: number } | null> {
  const [shipping] = await tx.query<{ id: number }>(
    'SELECT id FROM shipping_classes WHERE slug = ? AND is_active = 1',
    [fields.shippingClass]
  );
  const brandOk =
    fields.brandId === null ||
    (
      await tx.query<{ id: number }>(
        'SELECT id FROM brands WHERE id = ? AND is_active = 1',
        [fields.brandId]
      )
    ).length === 1;
  if (!shipping || !brandOk) return null;
  return { shipping: shipping.id };
}

/** A discipline a write names, as the store has it. */
interface ChosenDiscipline {
  id: number;
  slug: string;
}

/** The active discipline of that slug, if there is one. */
async function activeDiscipline(
  tx: TxQuery,
  slug: string
): Promise<ChosenDiscipline | undefined> {
  const [category] = await tx.query<{ id: number }>(
    'SELECT id FROM categories WHERE slug = ? AND is_active = 1',
    [slug]
  );
  return category && { id: category.id, slug };
}

/**
 * The disciplines a write leaves the product with, the main one first, or the refusal of T1.1
 * (FC 114). A request that names only the main one, as the form did before, means that one
 * alone; a request that names none judges the main one the product has, which must still be
 * active, as it always had to be.
 *
 * @param tx - The transaction of the request.
 * @param asked - What the request says of the disciplines.
 * @param previous - The disciplines the product has, the main one first; none for a new one.
 */
async function chosenDisciplines(
  tx: TxQuery,
  asked: AskedDisciplines,
  previous: readonly string[]
): Promise<
  ChosenDiscipline[] | 'CAT_VALIDATION_ERROR' | 'CAT_REFERENCE_INVALID'
> {
  const main =
    asked.discipline === undefined ? previous.slice(0, 1) : [asked.discipline];
  const chosen = asked.disciplines ?? main;
  const found = await Promise.all(
    chosen.map((slug) => activeDiscipline(tx, slug))
  );
  const active = found.filter((category) => category !== undefined);
  const verdict = validateProductDisciplines(
    chosen.length >= 1 && chosen.length <= MAX_DISCIPLINES,
    new Set(chosen).size === chosen.length,
    asked.discipline === undefined || chosen.includes(asked.discipline),
    active.length === chosen.length
  );
  if (verdict !== 'PRODUCT_DISCIPLINES_ACCEPTED') return verdict;
  const primary =
    asked.discipline ?? reconcilePrimaryDiscipline(chosen, previous);
  const first = active[chosen.indexOf(primary)];
  return [first, ...active.filter((one) => one !== first)];
}

/**
 * Where a write leaves the product featured (FC 144 T1.3), or the refusal. A request that says
 * nothing keeps what the product has while it still belongs to that discipline; without it, the
 * product stops being featured. A day comes only with the discipline it ends.
 *
 * @param tx - The transaction of the request.
 * @param asked - What the request says of it.
 * @param current - Where the product is featured now.
 * @param disciplines - The disciplines the write leaves it with.
 */
async function chosenPin(
  tx: TxQuery,
  { featuredDiscipline: slug, featuredUntil: until = null }: AskedPin,
  current: Pick<AdminProduct, 'featuredDiscipline' | 'featuredUntil'>,
  disciplines: readonly string[]
): Promise<Pin | null | 'CAT_VALIDATION_ERROR'> {
  const named = typeof slug === 'string';
  const places = disciplines.filter((one) => one === slug).length;
  const verdict = judgePinWrite(
    places <= 1,
    !named ||
      (places === 1 && (await activeDiscipline(tx, slug)) !== undefined),
    until === null || named
  );
  if (verdict === 'PIN_WRITE_REJECTED') return 'CAT_VALIDATION_ERROR';
  if (named) return { slug, until };
  const kept = current.featuredDiscipline;
  return slug === undefined && kept !== null && disciplines.includes(kept)
    ? { slug: kept, until: current.featuredUntil }
    : null;
}

/** The product is featured exactly there, or nowhere (FC 144 T2.3); its disciplines are in place. */
async function featureProduct(
  tx: TxQuery,
  productId: number,
  pin: Pin | null
): Promise<void> {
  // The old one leaves first: the unique key admits one per product at every moment.
  await tx.query(
    'UPDATE product_categories SET is_featured = 0, featured_until = NULL WHERE product_id = ? AND is_featured = 1',
    [productId]
  );
  if (pin === null) return;
  await tx.query(
    'UPDATE product_categories pc JOIN categories c ON c.id = pc.category_id SET pc.is_featured = 1, pc.featured_until = ? WHERE pc.product_id = ? AND c.slug = ?',
    [pin.until, productId, pin.slug]
  );
}

/** The product's disciplines are exactly these, the main one first (FC 114 T2.1). */
async function relinkDisciplines(
  tx: TxQuery,
  productId: number,
  chosen: readonly ChosenDiscipline[]
): Promise<void> {
  await tx.query('DELETE FROM product_categories WHERE product_id = ?', [
    productId,
  ]);
  // One connection runs these in order; Promise.all only stops waiting between them.
  await Promise.all(
    chosen.map(({ id }, index) =>
      tx.query(
        'INSERT INTO product_categories (product_id, category_id, sort_order) VALUES (?, ?, ?)',
        [productId, id, index]
      )
    )
  );
}

/**
 * Puts back the row of the main discipline when it is missing, and touches no other (FC 114
 * Amendment 1): a product created or moved between migration 036 and FC 114 has none.
 */
async function repairMainDiscipline(
  tx: TxQuery,
  productId: number
): Promise<void> {
  await tx.query(
    'INSERT IGNORE INTO product_categories (product_id, category_id, sort_order) SELECT id, category_id, 0 FROM products WHERE id = ?',
    [productId]
  );
}

/** The property values asked for, once each; every one must belong to an active group. */
async function checkedFacets(
  tx: TxQuery,
  ids: readonly number[]
): Promise<number[] | 'CAT_REFERENCE_INVALID'> {
  const unique = [...new Set(ids)];
  const found = await Promise.all(
    unique.map(async (id) => {
      const [value] = await tx.query<{ is_active: number }>(
        'SELECT g.is_active FROM product_facet_values v JOIN product_facet_groups g ON g.id = v.group_id WHERE v.id = ?',
        [id]
      );
      return value;
    })
  );
  if (found.some((value) => !value || Number(value.is_active) !== 1))
    return 'CAT_REFERENCE_INVALID';
  return unique;
}

/** The product's property values are exactly `ids`. */
async function relinkFacets(
  tx: TxQuery,
  productId: number,
  ids: readonly number[]
): Promise<void> {
  await tx.query('DELETE FROM product_facet_links WHERE product_id = ?', [
    productId,
  ]);
  // One connection runs these in order; Promise.all only stops waiting between them.
  await Promise.all(
    ids.map((id) =>
      tx.query(
        'INSERT INTO product_facet_links (product_id, value_id) VALUES (?, ?)',
        [productId, id]
      )
    )
  );
}

/**
 * Creates a product (active) with its property values and its gallery of 1 to 5 photos, the
 * first one primary, all or nothing.
 *
 * @param tx - The transaction of the request.
 * @param input - Every field, the SKU, the slug, the property values and the photos.
 * @param userId - Who creates it, for the opening movement of its stock (FC 084 T2.1), which
 *   goes to the web warehouse (FC 127 P3).
 * @returns The new product, or the refusal.
 * @throws The driver's ER_DUP_ENTRY when the SKU or the slug is taken.
 */
export async function createProduct(
  tx: TxQuery,
  input: ProductCreate,
  userId: string
): Promise<Change<AdminProduct> | ProductRefusal> {
  const facets = await checkedFacets(tx, input.facetValueIds);
  if (facets === 'CAT_REFERENCE_INVALID') return facets;
  const disciplines = await chosenDisciplines(tx, input, []);
  if (typeof disciplines === 'string') return disciplines;
  const pin = await chosenPin(
    tx,
    input,
    { featuredDiscipline: null, featuredUntil: null },
    disciplines.map(({ slug }) => slug)
  );
  if (typeof pin === 'string') return pin;
  const refs = await references(tx, input);
  if (refs === null) return 'CAT_REFERENCE_INVALID';
  const photos = await checkedGallery(tx, null, input.images);
  if (photos !== null) return photos;
  await tx.query(
    'INSERT INTO products (sku, slug, category_id, brand_id, name_es, name_en, description_es, description_en, price_mxn_cents, weight_grams, length_mm, width_mm, height_mm, shipping_class_id, allows_return) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      input.sku,
      input.slug,
      disciplines[0].id,
      input.brandId,
      input.nameEs,
      input.nameEn,
      input.descriptionEs,
      input.descriptionEn,
      input.priceMxnCents,
      input.weightGrams,
      input.lengthMm,
      input.widthMm,
      input.heightMm,
      refs.shipping,
      input.allowsReturn ? 1 : 0,
    ]
  );
  const [{ id }] = await tx.query<{ id: number }>(
    'SELECT id FROM products WHERE sku = ?',
    [input.sku]
  );
  await recordInitialStock(tx, id, input.stock, userId);
  await relinkDisciplines(tx, id, disciplines);
  await featureProduct(tx, id, pin);
  await relinkFacets(tx, id, facets);
  await Promise.all(
    input.images.map((image, index) => placeImage(tx, id, image, index))
  );
  const row = (await productRow(tx, id)) as ProductRow;
  return { before: null, after: await fullProduct(tx, row) };
}

/**
 * Edits or retires a product; the SKU and the slug stay. A list of property values, or of
 * disciplines (FC 114), replaces the product's own. Its `updated_at` moves even when only what
 * lives in other tables changed, such as where it is featured (FC 144).
 *
 * @param tx - The transaction of the request.
 * @param id - The product.
 * @param patch - The fields to change.
 * @returns The change, or the refusal.
 */
export async function updateProduct(
  tx: TxQuery,
  id: number,
  patch: ProductPatch
): Promise<Change<AdminProduct> | ProductRefusal> {
  const row = await lockedProduct(tx, id);
  if (!row) return 'CAT_NOT_FOUND';
  const before = await fullProduct(tx, row);
  const facets = await checkedFacets(tx, patch.facetValueIds ?? []);
  if (facets === 'CAT_REFERENCE_INVALID') return facets;
  const {
    facetValueIds,
    isActive,
    discipline,
    disciplines,
    featuredDiscipline,
    featuredUntil,
    ...fields
  } = patch;
  const next = {
    ...before,
    ...fields,
    isActive: isActive ?? before.isActive,
  };
  // FC 084 T2.1: the stock of an existing product moves only through the inventory ledger.
  if (next.stock !== before.stock) return 'INV_DIRECT_STOCK_EDIT_FORBIDDEN';
  const asked = { discipline, disciplines };
  const chosen = await chosenDisciplines(tx, asked, before.disciplines);
  if (typeof chosen === 'string') return chosen;
  const relinked = discipline !== undefined || disciplines !== undefined;
  const pin = await chosenPin(
    tx,
    { featuredDiscipline, featuredUntil },
    before,
    relinked ? chosen.map(({ slug }) => slug) : before.disciplines
  );
  if (typeof pin === 'string') return pin;
  const refs = await references(tx, next);
  if (refs === null) return 'CAT_REFERENCE_INVALID';
  await tx.query(
    'UPDATE products SET category_id = ?, brand_id = ?, name_es = ?, name_en = ?, description_es = ?, description_en = ?, price_mxn_cents = ?, weight_grams = ?, length_mm = ?, width_mm = ?, height_mm = ?, shipping_class_id = ?, allows_return = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    [
      chosen[0].id,
      next.brandId,
      next.nameEs,
      next.nameEn,
      next.descriptionEs,
      next.descriptionEn,
      next.priceMxnCents,
      next.weightGrams,
      next.lengthMm,
      next.widthMm,
      next.heightMm,
      refs.shipping,
      next.allowsReturn ? 1 : 0,
      next.isActive ? 1 : 0,
      id,
    ]
  );
  if (relinked) await relinkDisciplines(tx, id, chosen);
  else await repairMainDiscipline(tx, id);
  await featureProduct(tx, id, pin);
  if (facetValueIds !== undefined) await relinkFacets(tx, id, facets);
  const after = await fullProduct(tx, (await productRow(tx, id)) as ProductRow);
  return { before, after };
}

/** The digests a gallery names: each photo and its versions. */
const digestsOf = (images: readonly GalleryInput[]): string[] => [
  ...new Set(
    images.flatMap((image) =>
      [image.sha256, image.thumbSha256, image.zoomSha256].filter(
        (digest): digest is string => digest !== null
      )
    )
  ),
];

/**
 * FC 117 T1.4 over a gallery about to be saved: every digest uploaded, every photo new to it with
 * its versions, every version within its bounds. A photo the product already shows without
 * versions (saved before FC 117) is not new, and passes as it is when reordered.
 *
 * @returns Null when every photo passes, else the refusal of the first that does not.
 */
async function checkedGallery(
  tx: TxQuery,
  productId: number | null,
  images: readonly GalleryInput[]
): Promise<ProductRefusal | null> {
  // Never empty: `galleryImages` takes 1 to MAX_GALLERY_PHOTOS photos, so `IN (?)` always has one.
  const blobs = await tx.query<{ sha256: string; width: number }>(
    'SELECT sha256, width FROM media_blobs WHERE sha256 IN (?)',
    [digestsOf(images)]
  );
  const shown =
    productId === null
      ? []
      : await tx.query<{ media_sha256: string }>(
          'SELECT media_sha256 FROM product_media WHERE product_id = ? AND is_active = 1 AND thumb_sha256 IS NULL AND zoom_sha256 IS NULL',
          [productId]
        );
  const sides = new Map(blobs.map((blob) => [blob.sha256, Number(blob.width)]));
  const before = new Set(shown.map((row) => row.media_sha256));
  const sideOf = (digest: string | null) =>
    digest === null ? null : (sides.get(digest) ?? Number.NaN);
  const refusal = images
    .map((image) =>
      judgeGalleryItemVariants({
        stored: digestsOf([image]).every((digest) => sides.has(digest)),
        isNew: !before.has(image.sha256),
        mainSide: sides.get(image.sha256) ?? Number.NaN,
        thumbSide: sideOf(image.thumbSha256),
        zoomSide: sideOf(image.zoomSha256),
      })
    )
    .find((verdict) => verdict !== 'GALLERY_VARIANTS_ACCEPTED');
  return refusal ?? null;
}

/**
 * Puts one image at its place in a product's gallery: its retired row comes back when the
 * product had it before, else a new row (rows are never deleted, T2.3c).
 */
async function placeImage(
  tx: TxQuery,
  productId: number,
  image: GalleryInput,
  index: number
): Promise<void> {
  // A version equal to the photo itself is no other version.
  const versionOf = (digest: string | null) =>
    digest === image.sha256 ? null : digest;
  const values = [
    versionOf(image.thumbSha256),
    versionOf(image.zoomSha256),
    image.altEs,
    image.altEn,
    index,
    index === 0 ? 1 : 0,
  ];
  const [existing] = await tx.query<{ id: number }>(
    'SELECT id FROM product_media WHERE product_id = ? AND media_sha256 = ? ORDER BY id ASC LIMIT 1',
    [productId, image.sha256]
  );
  if (existing) {
    await tx.query(
      'UPDATE product_media SET thumb_sha256 = ?, zoom_sha256 = ?, alt_text_es = ?, alt_text_en = ?, sort_order = ?, is_primary = ?, is_active = 1 WHERE id = ?',
      [...values, existing.id]
    );
  } else {
    await tx.query(
      'INSERT INTO product_media (thumb_sha256, zoom_sha256, alt_text_es, alt_text_en, sort_order, is_primary, product_id, media_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [...values, productId, image.sha256]
    );
  }
}

/**
 * Replaces a product's gallery, in order; the first image is the primary one. An image that
 * leaves is retired (`is_active = 0`), never deleted, and comes back with its row if re-added.
 *
 * @param tx - The transaction of the request.
 * @param id - The product.
 * @param images - The digests (already uploaded) and their alt texts, in order.
 * @returns The change of the product (its gallery), or the refusal.
 */
export async function replaceGallery(
  tx: TxQuery,
  id: number,
  images: readonly GalleryInput[]
): Promise<Change<AdminProduct> | ProductRefusal> {
  const row = await lockedProduct(tx, id);
  if (!row) return 'CAT_NOT_FOUND';
  const photos = await checkedGallery(tx, id, images);
  if (photos !== null) return photos;
  const before = await fullProduct(tx, row);
  await tx.query(
    'UPDATE product_media SET is_active = 0, is_primary = 0 WHERE product_id = ?',
    [id]
  );
  await Promise.all(
    images.map((image, index) => placeImage(tx, id, image, index))
  );
  await repairMainDiscipline(tx, id);
  return { before, after: await fullProduct(tx, row) };
}
