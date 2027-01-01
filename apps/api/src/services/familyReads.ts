/**
 * Product families as the backoffice reads them (FC 148): each one with its axes, its disciplines,
 * its photos, what its variants share and the variants themselves. Reads only; the writes are in
 * catalogFamilies.ts.
 *
 * What a family describes itself with is kept in its variants (D4), all alike: it is read from the
 * first of them, and a family always has one.
 *
 * @module
 */
import {
  type AxisPair,
  isFamilySlugRedirectValid,
  variantPairsOf,
} from '../../../../lib/catalog/familyRules';
import {
  type GalleryImage,
  galleryOf,
  type ImageRow,
  type LinkedRow,
  pinOf,
} from './catalogProducts';
import type { Db, TxQuery } from './db';
import { pageOf } from '../lib/keyset';
import { judgeSearch } from '../lib/likePattern';

/** A property the variants of a family differ by. */
export interface FamilyAxis {
  groupId: number;
  /** Its values decide the photos. */
  isVisual: boolean;
}

/** A variant of a family, as the backoffice shows it. */
interface FamilyVariant {
  id: number;
  sku: string;
  slug: string;
  nameEs: string;
  nameEn: string;
  /** Its value of each axis, in the order of the axes. */
  axisValueIds: number[];
  priceMxnCents: number;
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  barcode: string | null;
  stock: number;
  reservedStock: number;
  isActive: boolean;
}

/** A family as the backoffice shows it. */
export interface AdminFamily {
  id: number;
  slug: string;
  productTypeId: number;
  axes: FamilyAxis[];
  nameEs: string;
  nameEn: string;
  descriptionEs: string;
  descriptionEn: string;
  /** The main one. */
  discipline: string;
  /** Every one, the main first. */
  disciplines: string[];
  featuredDiscipline: string | null;
  featuredUntil: string | null;
  brandId: number | null;
  shippingClass: string;
  allowsReturn: boolean;
  isActive: boolean;
  facetValueIds: number[];
  facetEvidences: { valueId: number; evidenceUrl: string }[];
  /** The photos of each value of the visual axis, or of the whole family (null). */
  galleries: { valueId: number | null; images: GalleryImage[] }[];
  variants: FamilyVariant[];
}

interface FamilyRow {
  id: number;
  slug: string;
  product_type_id: number;
  name_es: string;
  name_en: string;
  description_es: string;
  description_en: string;
  brand_id: number | null;
  shipping_class: string;
  allows_return: number;
  is_active: number;
}

interface VariantRow {
  family_id: number;
  id: number;
  sku: string;
  slug: string;
  name_es: string;
  name_en: string;
  variant_key: string;
  price_mxn_cents: number;
  weight_grams: number;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  barcode: string | null;
  stock: number;
  reserved_stock: number;
  is_active: number;
}

/** A row that belongs to a family. */
type OfFamily<T> = T & { family_id: number };

/** Everything a family has in other tables. */
interface FamilyParts {
  axes: OfFamily<{ group_id: number; is_visual_axis: number }>[];
  linked: OfFamily<LinkedRow>[];
  values: OfFamily<{ value_id: number; evidence_url: string | null }>[];
  photos: OfFamily<ImageRow & { axis_value_id: number | null }>[];
  variants: VariantRow[];
}

/** The value of each axis, in the order of the axes. */
const inAxisOrder = (
  axes: readonly FamilyAxis[],
  pairs: readonly AxisPair[]
): number[] =>
  axes.flatMap(({ groupId }) =>
    pairs.filter((pair) => pair.groupId === groupId).map((pair) => pair.valueId)
  );

const variantOf = (
  row: VariantRow,
  axes: readonly FamilyAxis[]
): FamilyVariant => ({
  id: Number(row.id),
  sku: row.sku,
  slug: row.slug,
  nameEs: row.name_es,
  nameEn: row.name_en,
  axisValueIds: inAxisOrder(axes, variantPairsOf(row.variant_key)),
  priceMxnCents: Number(row.price_mxn_cents),
  weightGrams: Number(row.weight_grams),
  lengthMm: Number(row.length_mm),
  widthMm: Number(row.width_mm),
  heightMm: Number(row.height_mm),
  barcode: row.barcode,
  stock: Number(row.stock),
  reservedStock: Number(row.reserved_stock),
  isActive: Number(row.is_active) === 1,
});

/** A family out of its row and the rows of the page in the other tables. */
function familyOf(row: FamilyRow, parts: FamilyParts): AdminFamily {
  const own = <T extends { family_id: number }>(rows: readonly T[]) =>
    rows.filter((one) => Number(one.family_id) === Number(row.id));
  const axes = own(parts.axes).map((axis) => ({
    groupId: Number(axis.group_id),
    isVisual: Number(axis.is_visual_axis) === 1,
  }));
  const linked = own(parts.linked);
  const values = own(parts.values);
  const photos = own(parts.photos);
  const disciplines = linked.map(({ slug }) => slug);
  return {
    id: Number(row.id),
    slug: row.slug,
    productTypeId: Number(row.product_type_id),
    axes,
    nameEs: row.name_es,
    nameEn: row.name_en,
    descriptionEs: row.description_es,
    descriptionEn: row.description_en,
    discipline: disciplines[0],
    disciplines,
    ...pinOf(linked),
    brandId: row.brand_id,
    shippingClass: row.shipping_class,
    allowsReturn: Number(row.allows_return) === 1,
    isActive: Number(row.is_active) === 1,
    facetValueIds: values.map((value) => Number(value.value_id)),
    facetEvidences: values.flatMap((value) =>
      value.evidence_url === null
        ? []
        : [{ valueId: Number(value.value_id), evidenceUrl: value.evidence_url }]
    ),
    galleries: [...new Set(photos.map((photo) => photo.axis_value_id))].map(
      (valueId) => ({
        valueId,
        images: galleryOf(
          photos.filter((photo) => photo.axis_value_id === valueId)
        ),
      })
    ),
    variants: own(parts.variants).map((variant) => variantOf(variant, axes)),
  };
}

/** Some families with everything they have, five statements for all of them. */
async function fullFamilies(
  db: TxQuery,
  rows: readonly FamilyRow[]
): Promise<AdminFamily[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [axes, linked, values, photos, variants] = await Promise.all([
    db.query<FamilyParts['axes'][number]>(
      'SELECT family_id, group_id, is_visual_axis FROM product_family_axes WHERE family_id IN (?) ORDER BY sort_order ASC, group_id ASC',
      [ids]
    ),
    db.query<FamilyParts['linked'][number]>(
      "SELECT fc.family_id, c.slug, fc.is_featured, DATE_FORMAT(fc.featured_until, '%Y-%m-%d') AS featured_until FROM product_family_categories fc JOIN categories c ON c.id = fc.category_id WHERE fc.family_id IN (?) ORDER BY fc.sort_order ASC, c.id ASC",
      [ids]
    ),
    db.query<FamilyParts['values'][number]>(
      "SELECT m.family_id, k.value_id, k.evidence_url FROM (SELECT family_id, MIN(id) AS id FROM products WHERE family_id IN (?) GROUP BY family_id) m JOIN product_facet_links k ON k.product_id = m.id JOIN product_facet_values v ON v.id = k.value_id JOIN product_facet_groups g ON g.id = v.group_id WHERE g.role = 'descriptive' ORDER BY k.value_id ASC",
      [ids]
    ),
    db.query<FamilyParts['photos'][number]>(
      'SELECT m.family_id, m.axis_value_id, m.media_sha256, m.thumb_sha256, m.zoom_sha256, COALESCE(z.width, b.width) AS width, COALESCE(z.height, b.height) AS height, m.alt_text_es, m.alt_text_en, m.sort_order, m.is_primary FROM product_family_media m JOIN media_blobs b ON b.sha256 = m.media_sha256 LEFT JOIN media_blobs z ON z.sha256 = m.zoom_sha256 WHERE m.family_id IN (?) AND m.is_active = 1 ORDER BY m.axis_value_id ASC, m.sort_order ASC, m.id ASC',
      [ids]
    ),
    db.query<VariantRow>(
      'SELECT p.family_id, p.id, p.sku, p.slug, p.name_es, p.name_en, p.variant_key, p.price_mxn_cents, p.weight_grams, p.length_mm, p.width_mm, p.height_mm, p.barcode, COALESCE(ls.stock, 0) AS stock, COALESCE(ls.reserved_stock, 0) AS reserved_stock, p.is_active FROM products p LEFT JOIN location_stock ls ON ls.product_id = p.id AND ls.location_id = (SELECT id FROM store_locations WHERE is_web_fulfillment = 1 AND is_active = 1) WHERE p.family_id IN (?) ORDER BY p.id ASC',
      [ids]
    ),
  ]);
  const parts = { axes, linked, values, photos, variants };
  return rows.map((row) => familyOf(row, parts));
}

/**
 * One family that exists, active or not.
 *
 * @param tx - The transaction of the request.
 * @param id - The family.
 * @returns The family with its variants.
 */
export async function readFamily(
  tx: TxQuery,
  id: number
): Promise<AdminFamily> {
  const rows = await tx.query<FamilyRow>(
    'SELECT f.id, f.slug, f.product_type_id, f.name_es, f.name_en, f.description_es, f.description_en, f.brand_id, s.slug AS shipping_class, f.allows_return, f.is_active FROM product_families f JOIN shipping_classes s ON s.id = f.shipping_class_id WHERE f.id = ?',
    [id]
  );
  const [family] = await fullFamilies(tx, rows);
  return family;
}

/**
 * One page of families, active or not, by Spanish name and continued by cursor. With words, only
 * those whose name or slug holds them, or the SKU or bar code of one of their variants.
 *
 * @param db - Database port.
 * @param paging - The page size and where the previous page ended.
 * @param q - The words.
 * @returns The page and the cursor of the next one.
 */
export async function listAdminFamilies(
  db: Db,
  paging: { limit: number; cursor: { k: string; i: number } | null },
  q?: string
) {
  const name = paging.cursor?.k ?? null;
  const id = paging.cursor?.i ?? null;
  const search = judgeSearch(q);
  const pattern =
    search.code === 'QUERY_FILTERED_KEYSET' ? search.pattern : null;
  const rows = await db.query<FamilyRow>(
    String.raw`SELECT f.id, f.slug, f.product_type_id, f.name_es, f.name_en, f.description_es, f.description_en, f.brand_id, s.slug AS shipping_class, f.allows_return, f.is_active FROM product_families f JOIN shipping_classes s ON s.id = f.shipping_class_id WHERE (? IS NULL OR f.name_es LIKE ? ESCAPE '\\' OR f.name_en LIKE ? ESCAPE '\\' OR f.slug LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM products p WHERE p.family_id = f.id AND (p.sku LIKE ? ESCAPE '\\' OR p.barcode LIKE ? ESCAPE '\\'))) AND (? IS NULL OR f.name_es > ? OR (f.name_es = ? AND f.id > ?)) ORDER BY f.name_es ASC, f.id ASC LIMIT ?`,
    [
      pattern,
      pattern,
      pattern,
      pattern,
      pattern,
      pattern,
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
  return { items: await fullFamilies(db, page), ...rest };
}

/** Longest address of a product or of a family. */
const MAX_SLUG = 160;

/** The address of a SKU that leads to the one of its family. */
interface FamilyRedirect {
  from: string;
  to: string;
}

/**
 * The redirects that hold T1.2 out of every SKU of an active family.
 *
 * @param rows - Each SKU's address and its family's.
 * @param taken - Every address where a family or an active loose product lives.
 * @returns The ones to write, in the same order.
 */
export function validFamilyRedirects(
  rows: readonly FamilyRedirect[],
  taken: ReadonlySet<string>
): FamilyRedirect[] {
  const sources = new Set(rows.map(({ from }) => from));
  const targets = new Set(rows.map(({ to }) => to));
  return rows.filter(({ from, to }) =>
    isFamilySlugRedirectValid(
      /^[a-z0-9-]+$/.test(from) && from.length <= MAX_SLUG && from !== 'live',
      from !== to,
      !taken.has(from),
      !sources.has(to) && !targets.has(from)
    )
  );
}
