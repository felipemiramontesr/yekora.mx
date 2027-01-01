/**
 * Catalog queries (FC 008): active products with their discipline, brand, properties and images.
 *
 * Every statement is static SQL with `?` placeholders (T1.1). Optional filters use the
 * `(? IS NULL OR col = ?)` pattern, and sorting uses CASE expressions over a bound sort key, so
 * no SQL text is ever assembled from input. Both languages are selected and the API picks one,
 * instead of interpolating a column name. Retired references (`is_active = 0`, ADR 0007) and
 * inactive products never show.
 *
 * @module
 */
import { LOW_STOCK_BELOW } from '../../../../lib/account/inventoryTypes';
import type { Availability } from '../../../../lib/catalog/liveCatalog';
import type { FacetRole } from '../../../../lib/catalog/productTypeRules';
import type { Db } from './db';

/** Sort keys accepted by the catalog (tied to the API contract, so a closed set). */
export const SORTS = ['name', 'price_asc', 'price_desc'] as const;
/** One of {@link SORTS}. */
type Sort = (typeof SORTS)[number];

/** Filters and paging of a catalog listing. */
interface CatalogQuery {
  /** Category slug, or null for all disciplines. */
  discipline: string | null;
  /** Ordering. */
  sort: Sort;
  /** `en` sorts by English names; anything else by Spanish. */
  lang: 'es-MX' | 'en';
  /** 1-based page. */
  page: number;
  /** Items per page. */
  pageSize: number;
}

/**
 * A product row with both languages and its references. The discipline name comes from its
 * reference table (ADR 0007), so a new discipline shows up on the site without a frontend change.
 */
export interface ProductRow {
  sku: string;
  slug: string;
  name_es: string;
  name_en: string;
  description_es: string;
  description_en: string;
  /** The regular price, VAT included. */
  price_mxn_cents: number;
  /** What the buyer pays now: the offer in force (FC 085), or the regular price. */
  effective_price_mxn_cents: number;
  /** When the offer in force ends, or null without one. */
  promo_ends_at: Date | null;
  stock: number;
  /** 1 when the product may be returned after it is delivered (FC 071), 0 when not. */
  allows_return: number;
  created_at: Date;
  discipline: string;
  discipline_name_es: string;
  discipline_name_en: string;
  /** Slug and name of its brand: null without one, or when the brand is retired (FC 047). */
  brand: string | null;
  brand_name: string | null;
  /** Slug and names of its type: null without one, or when the type is retired (FC 147). */
  product_type: string | null;
  product_type_name_es: string | null;
  product_type_name_en: string | null;
  /** Slug and names of its family (FC 148): null when it is a loose product. */
  family_slug: string | null;
  family_name_es: string | null;
  family_name_en: string | null;
}

/**
 * One page of active products and the total matching the filters.
 *
 * @param db - Database port.
 * @param query - Filters, sort and paging (already validated by the route).
 * @returns The page of products and the total count.
 */
export async function listProducts(
  db: Db,
  query: CatalogQuery
): Promise<{ items: ProductRow[]; total: number }> {
  // FC 114 T2.2: the main discipline or any other linked one. It is a condition on the product,
  // not a join, so a product never counts nor shows twice.
  const filters = [query.discipline, query.discipline, query.discipline];
  const [{ total }] = await db.query<{ total: number }>(
    'SELECT COUNT(*) AS total FROM products p JOIN categories c ON c.id = p.category_id WHERE p.is_active = 1 AND c.is_active = 1 AND (? IS NULL OR c.slug = ? OR EXISTS (SELECT 1 FROM product_categories pc JOIN categories c2 ON c2.id = pc.category_id WHERE pc.product_id = p.id AND c2.is_active = 1 AND c2.slug = ?))',
    filters
  );
  const items = await db.query<ProductRow>(
    "SELECT p.sku, p.slug, p.name_es, p.name_en, p.description_es, p.description_en, p.price_mxn_cents, COALESCE((SELECT MIN(pp.promo_price_mxn_cents) FROM product_promotions pp WHERE pp.product_id = p.id AND pp.is_active = 1 AND pp.starts_at <= UTC_TIMESTAMP() AND pp.ends_at > UTC_TIMESTAMP() AND pp.promo_price_mxn_cents < p.price_mxn_cents), p.price_mxn_cents) AS effective_price_mxn_cents, (SELECT MIN(pp.ends_at) FROM product_promotions pp WHERE pp.product_id = p.id AND pp.is_active = 1 AND pp.starts_at <= UTC_TIMESTAMP() AND pp.ends_at > UTC_TIMESTAMP() AND pp.promo_price_mxn_cents < p.price_mxn_cents) AS promo_ends_at, COALESCE(ls.stock - ls.reserved_stock, 0) AS stock, p.allows_return, p.created_at, c.slug AS discipline, c.name_es AS discipline_name_es, c.name_en AS discipline_name_en, b.slug AS brand, b.name AS brand_name, t.slug AS product_type, t.name_es AS product_type_name_es, t.name_en AS product_type_name_en, f.slug AS family_slug, f.name_es AS family_name_es, f.name_en AS family_name_en FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN brands b ON b.id = p.brand_id AND b.is_active = 1 LEFT JOIN product_types t ON t.id = p.product_type_id AND t.is_active = 1 LEFT JOIN product_families f ON f.id = p.family_id AND f.is_active = 1 LEFT JOIN location_stock ls ON ls.product_id = p.id AND ls.location_id = (SELECT id FROM store_locations WHERE is_web_fulfillment = 1 AND is_active = 1) WHERE p.is_active = 1 AND c.is_active = 1 AND (? IS NULL OR c.slug = ? OR EXISTS (SELECT 1 FROM product_categories pc JOIN categories c2 ON c2.id = pc.category_id WHERE pc.product_id = p.id AND c2.is_active = 1 AND c2.slug = ?)) ORDER BY CASE WHEN ? = 'price_asc' THEN effective_price_mxn_cents END ASC, CASE WHEN ? = 'price_desc' THEN effective_price_mxn_cents END DESC, CASE WHEN ? = 'en' THEN p.name_en ELSE p.name_es END ASC, p.id ASC LIMIT ? OFFSET ?",
    [
      ...filters,
      query.sort,
      query.sort,
      query.lang,
      query.pageSize,
      (query.page - 1) * query.pageSize,
    ]
  );
  return { items, total: Number(total) };
}

/**
 * One image of a product's gallery: the digest it is served under, the digests of its thumbnail
 * and zoom versions (FC 117, null when it has none) and its alt texts.
 */
interface MediaRow {
  sha256: string;
  thumb_sha256: string | null;
  zoom_sha256: string | null;
  alt_text_es: string | null;
  alt_text_en: string | null;
}

/**
 * The active gallery of a product (FC 029 F1): primary image first, then by sort order. That of a
 * variant is its family's (FC 148 A2): the photos of its value of the visual axis, or those of the
 * whole family.
 *
 * Images live in `product_media` and are served by digest from `GET /v1/media/:sha256`; the
 * retired `product_images` (migration 006, T0.2) is never read.
 *
 * @param db - Database port.
 * @param slug - Product slug (already validated by the route).
 * @returns The images, possibly none.
 */
export function findProductMedia(db: Db, slug: string): Promise<MediaRow[]> {
  return db.query<MediaRow>(
    'SELECT m.media_sha256 AS sha256, m.thumb_sha256, m.zoom_sha256, m.alt_text_es, m.alt_text_en, m.is_primary, m.sort_order, m.id FROM product_media m JOIN products p ON p.id = m.product_id WHERE p.slug = ? AND p.family_id IS NULL AND m.is_active = 1 UNION ALL SELECT m.media_sha256, m.thumb_sha256, m.zoom_sha256, m.alt_text_es, m.alt_text_en, m.is_primary, m.sort_order, m.id FROM product_family_media m JOIN products p ON p.family_id = m.family_id WHERE p.slug = ? AND m.is_active = 1 AND (m.axis_value_id IS NULL OR EXISTS (SELECT 1 FROM product_facet_links k WHERE k.product_id = p.id AND k.value_id = m.axis_value_id)) ORDER BY is_primary DESC, sort_order ASC, id ASC',
    [slug, slug]
  );
}

/** One discipline a product belongs to, with both languages. */
export interface DisciplineRow {
  slug: string;
  name_es: string;
  name_en: string;
  /** 1 when the product is featured in this one by hand (FC 144). */
  is_featured: number;
  /** Its last day, `YYYY-MM-DD` in Mexico City, or null without an end. */
  featured_until: string | null;
}

/**
 * The active disciplines linked to a product (FC 114), in their order. The main one is in the
 * product's own row: it may be missing here, so the reader puts it first.
 *
 * @param db - Database port.
 * @param slug - Product slug (already validated by the route).
 * @returns The linked disciplines, possibly none.
 */
export function findProductDisciplines(
  db: Db,
  slug: string
): Promise<DisciplineRow[]> {
  return db.query<DisciplineRow>(
    "SELECT c.slug, c.name_es, c.name_en, pc.is_featured, DATE_FORMAT(pc.featured_until, '%Y-%m-%d') AS featured_until FROM products p JOIN product_categories pc ON pc.product_id = p.id JOIN categories c ON c.id = pc.category_id WHERE p.slug = ? AND c.is_active = 1 ORDER BY pc.sort_order ASC, c.id ASC",
    [slug]
  );
}

/** One property of a product: a value of an active group, with both languages. */
export interface PropertyRow {
  group_code: string;
  group_name_es: string;
  group_name_en: string;
  is_filterable: number;
  /** What the property is, and whether its values have an order of their own (FC 147). */
  role: FacetRole;
  is_ordered: number;
  value_code: string;
  value_es: string;
  value_en: string;
  /** Its place among the axes of the product's family (FC 148), or null when it is none. */
  axis_order: number | null;
}

/**
 * The properties of a product (FC 048 T0.2): the values of its active groups, in the order the
 * store set (group order, then value order).
 *
 * T1.4 of FC 147, in SQL: a retired group or value does not show, nor a value that needs a document
 * and has none. The address of the document never leaves this statement.
 *
 * @param db - Database port.
 * @param slug - Product slug (already validated by the route).
 * @returns The properties, possibly none.
 */
export function findProductProperties(
  db: Db,
  slug: string
): Promise<PropertyRow[]> {
  return db.query<PropertyRow>(
    'SELECT g.code AS group_code, g.name_es AS group_name_es, g.name_en AS group_name_en, g.is_filterable, g.role, g.is_ordered, v.code AS value_code, v.value_es, v.value_en, a.sort_order AS axis_order FROM products p JOIN product_facet_links k ON k.product_id = p.id JOIN product_facet_values v ON v.id = k.value_id JOIN product_facet_groups g ON g.id = v.group_id LEFT JOIN product_family_axes a ON a.family_id = p.family_id AND a.group_id = g.id WHERE p.slug = ? AND g.is_active = 1 AND v.is_active = 1 AND (g.requires_document = 0 OR k.evidence_url IS NOT NULL) ORDER BY g.sort_order ASC, g.id ASC, v.sort_order ASC, v.id ASC',
    [slug]
  );
}

/** An active family, with both languages and where it is featured by hand. */
interface PublicFamilyRow {
  id: number;
  slug: string;
  name_es: string;
  name_en: string;
  description_es: string;
  description_en: string;
  featured_discipline: string | null;
  featured_until: string | null;
}

/** A property the variants of a family differ by, with both languages. */
interface PublicAxisRow {
  family_id: number;
  code: string;
  name_es: string;
  name_en: string;
  is_visual_axis: number;
}

/** A value some active variant of a family has of one of its axes, with both languages. */
interface PublicAxisValueRow {
  family_id: number;
  group_code: string;
  code: string;
  value_es: string;
  value_en: string;
}

/** What the site needs of the families, besides their variants (FC 148). */
export interface PublicFamilies {
  families: PublicFamilyRow[];
  /** The axes of all of them, in order. */
  axes: PublicAxisRow[];
  /** The values of every axis, in the order the store set. */
  values: PublicAxisValueRow[];
  /** The address of each variant and the one of its family. */
  redirects: { from: string; to: string }[];
  /** Every address where a family or an active loose product lives (T1.2 N). */
  taken: string[];
}

/**
 * The active families for the snapshot of the catalog (FC 148). While there is none, a single
 * statement says so.
 *
 * @param db - Database port.
 * @returns The families, their axes with their values and their redirects, or null without any.
 */
export async function listPublicFamilies(
  db: Db
): Promise<PublicFamilies | null> {
  const families = await db.query<PublicFamilyRow>(
    "SELECT f.id, f.slug, f.name_es, f.name_en, f.description_es, f.description_en, c.slug AS featured_discipline, DATE_FORMAT(fc.featured_until, '%Y-%m-%d') AS featured_until FROM product_families f LEFT JOIN product_family_categories fc ON fc.family_id = f.id AND fc.is_featured = 1 LEFT JOIN categories c ON c.id = fc.category_id AND c.is_active = 1 WHERE f.is_active = 1 ORDER BY f.name_es ASC, f.id ASC"
  );
  if (families.length === 0) return null;
  const [axes, values, redirects, taken] = await Promise.all([
    db.query<PublicAxisRow>(
      'SELECT a.family_id, g.code, g.name_es, g.name_en, a.is_visual_axis FROM product_family_axes a JOIN product_facet_groups g ON g.id = a.group_id ORDER BY a.family_id ASC, a.sort_order ASC'
    ),
    db.query<PublicAxisValueRow>(
      'SELECT a.family_id, g.code AS group_code, v.code, v.value_es, v.value_en FROM product_family_axes a JOIN product_facet_groups g ON g.id = a.group_id JOIN product_facet_values v ON v.group_id = a.group_id AND v.is_active = 1 WHERE EXISTS (SELECT 1 FROM products p JOIN product_facet_links k ON k.product_id = p.id WHERE p.family_id = a.family_id AND p.is_active = 1 AND k.value_id = v.id) ORDER BY a.family_id ASC, v.sort_order ASC, v.id ASC'
    ),
    db.query<{ from: string; to: string }>(
      'SELECT r.old_slug AS `from`, f.slug AS `to` FROM catalog_slug_redirects r JOIN product_families f ON f.id = r.target_family_id WHERE f.is_active = 1 ORDER BY r.old_slug ASC'
    ),
    db.query<{ slug: string }>(
      'SELECT slug FROM product_families UNION ALL SELECT slug FROM products WHERE family_id IS NULL AND is_active = 1'
    ),
  ]);
  return {
    families,
    axes,
    values,
    redirects,
    taken: taken.map(({ slug }) => slug),
  };
}

/**
 * One active product by slug; its gallery comes from {@link findProductMedia}.
 *
 * @param db - Database port.
 * @param slug - Product slug (already validated by the route).
 * @returns The product, or null when it does not exist or is inactive.
 */
export async function findProduct(
  db: Db,
  slug: string
): Promise<ProductRow | null> {
  const [product] = await db.query<ProductRow>(
    'SELECT p.sku, p.slug, p.name_es, p.name_en, p.description_es, p.description_en, p.price_mxn_cents, COALESCE((SELECT MIN(pp.promo_price_mxn_cents) FROM product_promotions pp WHERE pp.product_id = p.id AND pp.is_active = 1 AND pp.starts_at <= UTC_TIMESTAMP() AND pp.ends_at > UTC_TIMESTAMP() AND pp.promo_price_mxn_cents < p.price_mxn_cents), p.price_mxn_cents) AS effective_price_mxn_cents, (SELECT MIN(pp.ends_at) FROM product_promotions pp WHERE pp.product_id = p.id AND pp.is_active = 1 AND pp.starts_at <= UTC_TIMESTAMP() AND pp.ends_at > UTC_TIMESTAMP() AND pp.promo_price_mxn_cents < p.price_mxn_cents) AS promo_ends_at, COALESCE(ls.stock - ls.reserved_stock, 0) AS stock, p.allows_return, p.created_at, c.slug AS discipline, c.name_es AS discipline_name_es, c.name_en AS discipline_name_en, b.slug AS brand, b.name AS brand_name, t.slug AS product_type, t.name_es AS product_type_name_es, t.name_en AS product_type_name_en, f.slug AS family_slug, f.name_es AS family_name_es, f.name_en AS family_name_en FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN brands b ON b.id = p.brand_id AND b.is_active = 1 LEFT JOIN product_types t ON t.id = p.product_type_id AND t.is_active = 1 LEFT JOIN product_families f ON f.id = p.family_id AND f.is_active = 1 LEFT JOIN location_stock ls ON ls.product_id = p.id AND ls.location_id = (SELECT id FROM store_locations WHERE is_web_fulfillment = 1 AND is_active = 1) WHERE p.slug = ? AND p.is_active = 1 AND c.is_active = 1',
    [slug]
  );
  return product ?? null;
}

/**
 * The availability of a product in one word (FC 128 T1.1): the units themselves are never public.
 *
 * @param available - The units of the web warehouse that no order holds.
 * @returns `none` without any, `low` below {@link LOW_STOCK_BELOW}, `ok` from there on.
 */
export function availabilityOf(available: number): Availability {
  if (available <= 0) return 'none';
  return available < LOW_STOCK_BELOW ? 'low' : 'ok';
}

/** The most products one live answer carries. */
const LIVE_LIMIT = 2000;

/** One product of the live catalog, as the database gives it. */
export interface LiveRow {
  slug: string;
  /** The regular price, VAT included. */
  price_mxn_cents: number;
  /** The best offer in force that lowers it, and when it ends; null without one. */
  promo_price_mxn_cents: number | null;
  promo_ends_at: Date | null;
  stock: number | string;
  /** Sum and count of the stars of its published reviews; null without any. */
  rating_sum: number | string | null;
  rating_count: number | string | null;
  /** The next start and the next end of any active offer; the same in every row. */
  next_start: Date | null;
  next_end: Date | null;
}

/**
 * Every active product with its offer, its free units in the web warehouse and its published
 * stars, those of its whole family for a variant (FC 148), in one statement (FC 128 F0), so everything
 * it says is of the same instant.
 *
 * Offers in force and the next start or end are judged against `asOf`, never the clock of the
 * database: with two clocks an offer that starts between both would be missed by the price and by
 * the boundary, and the old price would be kept as good.
 *
 * @param db - Database port.
 * @param asOf - The instant the answer describes.
 * @returns The products (2000 at most), whether they are all of them, and the next moment an
 *   offer starts or ends.
 */
export async function listLiveCatalog(
  db: Db,
  asOf: Date
): Promise<{
  rows: LiveRow[];
  complete: boolean;
  nextPromoBoundary: Date | null;
}> {
  const rows = await db.query<LiveRow>(
    "SELECT p.slug, p.price_mxn_cents, o.promo_price_mxn_cents, o.promo_ends_at, COALESCE(ls.stock - ls.reserved_stock, 0) AS stock, COALESCE(fr.rating_sum, r.rating_sum) AS rating_sum, COALESCE(fr.rating_count, r.rating_count) AS rating_count, (SELECT MIN(starts_at) FROM product_promotions WHERE is_active = 1 AND starts_at > ?) AS next_start, (SELECT MIN(ends_at) FROM product_promotions WHERE is_active = 1 AND ends_at > ?) AS next_end FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN product_families f ON f.id = p.family_id AND f.is_active = 1 LEFT JOIN location_stock ls ON ls.product_id = p.id AND ls.location_id = (SELECT id FROM store_locations WHERE is_web_fulfillment = 1 AND is_active = 1) LEFT JOIN (SELECT pp.product_id, MIN(pp.promo_price_mxn_cents) AS promo_price_mxn_cents, MIN(pp.ends_at) AS promo_ends_at FROM product_promotions pp JOIN products q ON q.id = pp.product_id WHERE pp.is_active = 1 AND pp.starts_at <= ? AND pp.ends_at > ? AND pp.promo_price_mxn_cents < q.price_mxn_cents GROUP BY pp.product_id) o ON o.product_id = p.id LEFT JOIN (SELECT product_id, SUM(rating) AS rating_sum, COUNT(*) AS rating_count FROM product_reviews WHERE status = 'PUBLISHED' GROUP BY product_id) r ON r.product_id = p.id LEFT JOIN (SELECT q.family_id, SUM(v.rating) AS rating_sum, COUNT(*) AS rating_count FROM product_reviews v JOIN products q ON q.id = v.product_id WHERE v.status = 'PUBLISHED' AND q.family_id IS NOT NULL GROUP BY q.family_id) fr ON fr.family_id = f.id WHERE p.is_active = 1 AND c.is_active = 1 ORDER BY p.id ASC LIMIT ?",
    // One more than fits tells a catalog cut short from one that ends there.
    [asOf, asOf, asOf, asOf, LIVE_LIMIT + 1]
  );
  const boundaries = [rows[0]?.next_start, rows[0]?.next_end]
    .filter((at) => at !== null && at !== undefined)
    .map((at) => new Date(at).getTime());
  return {
    rows: rows.slice(0, LIVE_LIMIT),
    complete: rows.length <= LIVE_LIMIT,
    nextPromoBoundary:
      boundaries.length === 0 ? null : new Date(Math.min(...boundaries)),
  };
}
