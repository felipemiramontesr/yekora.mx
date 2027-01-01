/**
 * The pieces the writes of a product family are made of (FC 148): how its variants are told apart
 * and named, the photos and disciplines it has of its own, and what it gives its variants. Used by
 * catalogFamilies.ts, which creates and edits families, and familyMerge.ts, which makes them out of
 * loose products.
 *
 * @module
 */
import {
  type AxisPair,
  canonicalVariantKeyByIds,
  compositeVariantName,
  isFamilyMemberValid,
  MAX_FAMILY_VARIANTS,
} from '../../../../lib/catalog/familyRules';
import { lockGroups } from './catalogAdmin';
import {
  type AskedDisciplines,
  type AskedPin,
  type ChosenDiscipline,
  chosenDisciplines,
  chosenPin,
  type FacetEvidence,
  type GalleryInput,
  galleryRefusal,
  type Pin,
  type ProductRefusal,
  references,
  type Selection,
  selectionRefusal,
} from './catalogProducts';
import type { TxQuery } from './db';
import { lockFamily, type RetireRefusal, slugTaken } from './familyMembers';
import { type AdminFamily, type FamilyAxis, readFamily } from './familyReads';

/** Why a family was not saved, besides the refusals of a product. */
export type FamilyRefusal =
  'CAT_FAMILY_GALLERY_REQUIRED' | 'CAT_FAMILY_DESCRIPTION_DIFFERS';

/** A variant that cannot be saved, and why. */
export type VariantRefusal =
  | {
      refusal: 'CAT_COMPOSITE_NAME_TOO_LONG';
      sku: string;
      /** The language in which it is too long. */
      locale: 'es-MX' | 'en';
    }
  | {
      refusal: 'CAT_FAMILY_MEMBER_REJECTED';
      sku: string;
      /** What it fails of T1.1. */
      reason: 'type' | 'return' | 'axis' | 'key';
    };

/** Every way a write of a family is refused. */
export type Refused =
  ProductRefusal | FamilyRefusal | VariantRefusal | RetireRefusal;

/** The photos of a value of the visual axis, or of the whole family (null). */
export interface FamilyGallery {
  valueId: number | null;
  images: readonly GalleryInput[];
}

/** What a family decides in plain fields. */
export interface FamilyFields {
  nameEs: string;
  nameEn: string;
  descriptionEs: string;
  descriptionEn: string;
  brandId: number | null;
  shippingClass: string;
  allowsReturn: boolean;
}

/** What a family is born with, besides its variants. */
export type FamilyBirth = FamilyFields &
  AskedDisciplines &
  AskedPin & { slug: string; productTypeId: number; axes: FamilyAxis[] };

/** What a write says of the values every variant shares. */
export interface AskedValues {
  facetValueIds?: number[];
  facetEvidences?: FacetEvidence[];
}

/** A variant about to be born. */
export interface VariantInput {
  sku: string;
  slug: string;
  axisValueIds: readonly number[];
  priceMxnCents: number;
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  barcode: string | null;
  stock: number;
}

/** Whether a step was refused: a code, or a code with what it is about. */
export const isRefused = (result: unknown): result is Refused =>
  typeof result === 'string' ||
  (typeof result === 'object' && result !== null && 'refusal' in result);

/* ---------- the variants and their axes ---------- */

/** A value as its variants are named by it. */
export interface ValueFacts {
  groupId: number;
  valueEs: string;
  valueEn: string;
  isActive: boolean;
}

/** A product about to be a variant, new or not. */
export interface Candidate {
  sku: string;
  /** Its values of the axes; any other makes it no variant. */
  valueIds: readonly number[];
  productTypeId: number | null;
  allowsReturn: boolean;
}

/** What a variant is known by in its family. */
export interface VariantIdentity {
  key: string;
  /** Its value of each axis, in the order of the axes. */
  axisValueIds: number[];
  nameEs: string;
  nameEn: string;
}

/**
 * Locks at once, in ascending order of id (FC 147 P2), every property a write of a family judges:
 * its axes, those of the values it names and those its type requires.
 *
 * @returns The locked ones, by id.
 */
export async function lockFamilyGroups(
  tx: TxQuery,
  typeId: number,
  axes: readonly FamilyAxis[],
  valueIds: readonly number[]
) {
  // `IN (0)` finds nothing: no value has that id.
  const owners = await tx.query<{ group_id: number }>(
    'SELECT group_id FROM product_facet_values WHERE id IN (?)',
    [[0, ...valueIds]]
  );
  const required = await tx.query<{ group_id: number }>(
    'SELECT group_id FROM product_type_facet_groups WHERE product_type_id = ? AND is_required = 1',
    [typeId]
  );
  return lockGroups(tx, [
    ...axes.map(({ groupId }) => groupId),
    ...[...owners, ...required].map((row) => Number(row.group_id)),
  ]);
}

/** The values some variants are told apart by, with a shared lock. */
export async function axisValues(
  tx: TxQuery,
  valueIds: readonly number[]
): Promise<Map<number, ValueFacts>> {
  const rows = await tx.query<{
    id: number;
    group_id: number;
    value_es: string;
    value_en: string;
    is_active: number;
  }>(
    'SELECT id, group_id, value_es, value_en, is_active FROM product_facet_values WHERE id IN (?) LOCK IN SHARE MODE',
    [[0, ...valueIds]]
  );
  return new Map(
    rows.map((row) => [
      Number(row.id),
      {
        groupId: Number(row.group_id),
        valueEs: row.value_es,
        valueEn: row.value_en,
        isActive: Number(row.is_active) === 1,
      },
    ])
  );
}

/** The name of a variant in both languages, or the language in which it is too long (D2). */
export function namesOf(
  sku: string,
  family: Pick<FamilyFields, 'nameEs' | 'nameEn'>,
  values: readonly ValueFacts[]
): { nameEs: string; nameEn: string } | VariantRefusal {
  const tooLong = (locale: 'es-MX' | 'en'): VariantRefusal => ({
    refusal: 'CAT_COMPOSITE_NAME_TOO_LONG',
    sku,
    locale,
  });
  const nameEs = compositeVariantName(
    family.nameEs,
    values.map((value) => value.valueEs)
  );
  if (nameEs === null) return tooLong('es-MX');
  const nameEn = compositeVariantName(
    family.nameEn,
    values.map((value) => value.valueEn)
  );
  return nameEn === null ? tooLong('en') : { nameEs, nameEn };
}

/** The value a candidate has of each axis, or null unless it is exactly one and active (T1.1 A). */
function pairsOf(
  axes: readonly FamilyAxis[],
  values: ReadonlyMap<number, ValueFacts>,
  valueIds: readonly number[]
): AxisPair[] | null {
  const pairs = axes.flatMap(({ groupId }) =>
    valueIds
      .filter((valueId) => {
        const value = values.get(valueId);
        return value?.groupId === groupId && value.isActive;
      })
      .map((valueId) => ({ groupId, valueId }))
  );
  const complete =
    pairs.length === axes.length &&
    valueIds.length === axes.length &&
    axes.every(({ groupId }) => pairs.some((pair) => pair.groupId === groupId));
  return complete ? pairs : null;
}

/** What the candidates join, as T1.1 compares it with each of them. */
export interface Joined {
  family: FamilyFields;
  productTypeId: number;
  axes: readonly FamilyAxis[];
  /** The keys its variants already have. */
  keys: readonly string[];
}

/**
 * T1.1 over every product about to be a variant, and the name each one takes.
 *
 * @returns The key and the names of each, in order, or the first that cannot join.
 */
export async function identities(
  tx: TxQuery,
  joined: Joined,
  candidates: readonly Candidate[]
): Promise<VariantIdentity[] | VariantRefusal> {
  const { family, productTypeId, axes } = joined;
  const types = await tx.query(
    'SELECT id FROM product_types WHERE id = ? AND is_active = 1',
    [productTypeId]
  );
  const values = await axisValues(
    tx,
    candidates.flatMap(({ valueIds }) => valueIds)
  );
  const seen = new Set(joined.keys);
  const found: VariantIdentity[] = [];
  for (const { sku, valueIds, ...one } of candidates) {
    const complete = pairsOf(axes, values, valueIds);
    const pairs = complete ?? [];
    const key = canonicalVariantKeyByIds(pairs);
    const sameType = types.length === 1 && one.productTypeId === productTypeId;
    const sameReturn = one.allowsReturn === family.allowsReturn;
    const uniqueKey = key !== '' && !seen.has(key);
    const active = complete !== null;
    if (!isFamilyMemberValid(sameType, sameReturn, uniqueKey, active)) {
      return {
        refusal: 'CAT_FAMILY_MEMBER_REJECTED',
        sku,
        reason: rejectionOf(sameType, sameReturn, active),
      };
    }
    const names = namesOf(
      sku,
      family,
      pairs.map(({ valueId }) => values.get(valueId) as ValueFacts)
    );
    if ('refusal' in names) return names;
    seen.add(key);
    found.push({
      key,
      axisValueIds: pairs.map(({ valueId }) => valueId),
      ...names,
    });
  }
  return found;
}

/** The first condition of T1.1 a candidate fails; with the other three, it is its key. */
function rejectionOf(
  sameType: boolean,
  sameReturn: boolean,
  oneActiveValue: boolean
): 'type' | 'return' | 'axis' | 'key' {
  if (!sameType) return 'type';
  if (!sameReturn) return 'return';
  return oneActiveValue ? 'key' : 'axis';
}

/* ---------- what a family has of its own ---------- */

/** Whether every axis of a new family is an active property that tells variants apart. */
const axesUsable = (
  axes: readonly FamilyAxis[],
  groups: Awaited<ReturnType<typeof lockGroups>>
) =>
  axes.every(({ groupId }) => {
    const group = groups.get(groupId);
    return group?.isActive === true && group.role === 'variant_axis';
  });

/**
 * The photos a family must have (A2): those of each value its variants have of the visual axis, or,
 * without one, those of the whole family.
 *
 * @param axes - The axes of the family.
 * @param values - The value of each axis of every variant, in the order of the axes.
 * @returns The values, or null alone for the whole family.
 */
export function galleriesNeeded(
  axes: readonly FamilyAxis[],
  values: readonly (readonly number[])[]
): ReadonlySet<number | null> {
  const visual = axes.findIndex((axis) => axis.isVisual);
  return new Set(
    visual === -1 ? [null] : values.map((variant) => variant[visual])
  );
}

/**
 * Whether the photos given, with those it has, are the ones a family needs, each one with its
 * versions (FC 117 T1.4).
 *
 * @param tx - The transaction of the request.
 * @param needed - From {@link galleriesNeeded}.
 * @param had - The values that already have photos.
 * @param given - The galleries of the request.
 * @param unversioned - Photos that may stay without versions, already shown by a product.
 */
export async function familyGalleryRefusal(
  tx: TxQuery,
  needed: ReadonlySet<number | null>,
  had: readonly (number | null)[],
  given: readonly FamilyGallery[],
  unversioned: readonly string[] = []
): Promise<ProductRefusal | FamilyRefusal | null> {
  if (given.some(({ valueId }) => !needed.has(valueId)))
    return 'CAT_VALIDATION_ERROR';
  const covered = new Set([...had, ...given.map(({ valueId }) => valueId)]);
  if ([...needed].some((valueId) => !covered.has(valueId)))
    return 'CAT_FAMILY_GALLERY_REQUIRED';
  return given.length === 0
    ? null
    : galleryRefusal(
        tx,
        unversioned,
        given.flatMap(({ images }) => images)
      );
}

/**
 * Puts the photos of a request in place of those each value had. The old ones are retired, never
 * deleted.
 */
export async function placeGalleries(
  tx: TxQuery,
  familyId: number,
  galleries: readonly FamilyGallery[]
): Promise<void> {
  // One connection runs these in order; Promise.all only stops waiting between them.
  await Promise.all(
    galleries.flatMap(({ valueId, images }) => [
      tx.query(
        'UPDATE product_family_media SET is_active = 0, is_primary = 0 WHERE family_id = ? AND axis_value_id <=> ?',
        [familyId, valueId]
      ),
      tx.query(
        'INSERT INTO product_family_media (family_id, axis_value_id, media_sha256, thumb_sha256, zoom_sha256, alt_text_es, alt_text_en, sort_order, is_primary) VALUES ?',
        [
          images.map((image, index) => [
            familyId,
            valueId,
            image.sha256,
            // A version equal to the photo itself is no other version.
            image.thumbSha256 === image.sha256 ? null : image.thumbSha256,
            image.zoomSha256 === image.sha256 ? null : image.zoomSha256,
            image.altEs,
            image.altEn,
            index,
            index === 0 ? 1 : 0,
          ]),
        ]
      ),
    ])
  );
}

/** The disciplines of the family are exactly these, the main one first, featured in one or none. */
export async function placeDisciplines(
  tx: TxQuery,
  familyId: number,
  chosen: readonly ChosenDiscipline[],
  pin: Pin | null
): Promise<void> {
  await tx.query('DELETE FROM product_family_categories WHERE family_id = ?', [
    familyId,
  ]);
  await tx.query(
    'INSERT INTO product_family_categories (family_id, category_id, sort_order, is_featured, featured_until) VALUES ?',
    [
      chosen.map(({ id, slug }, index) =>
        pin?.slug === slug
          ? [familyId, id, index, 1, pin.until]
          : [familyId, id, index, 0, null]
      ),
    ]
  );
}

/** What a family is written with, once its references are judged. */
export interface Settled {
  disciplines: ChosenDiscipline[];
  pin: Pin | null;
  shipping: number;
}

/**
 * The disciplines, the featured one, the brand and the shipping of a family about to be saved. An
 * edit that names no discipline keeps them as they are, one retired since included.
 *
 * @param before - The family as it is; null for a new one.
 */
export async function settle(
  tx: TxQuery,
  fields: FamilyFields,
  asked: AskedDisciplines & AskedPin,
  before: AdminFamily | null
): Promise<Settled | ProductRefusal> {
  const named =
    asked.discipline !== undefined || asked.disciplines !== undefined;
  const disciplines =
    before === null || named
      ? await chosenDisciplines(tx, asked, before?.disciplines ?? [])
      : await tx.query<ChosenDiscipline>(
          'SELECT c.id, c.slug FROM product_family_categories fc JOIN categories c ON c.id = fc.category_id WHERE fc.family_id = ? ORDER BY fc.sort_order ASC',
          [before.id]
        );
  if (typeof disciplines === 'string') return disciplines;
  const pin = await chosenPin(
    tx,
    asked,
    before ?? { featuredDiscipline: null, featuredUntil: null },
    disciplines.map(({ slug }) => slug)
  );
  if (typeof pin === 'string') return pin;
  const refs = await references(tx, fields);
  return refs === null
    ? 'CAT_REFERENCE_INVALID'
    : { disciplines, pin, shipping: refs.shipping };
}

/**
 * Writes a new family with its axes and its disciplines; the caller judged everything.
 *
 * @returns Its id.
 */
export async function insertFamily(
  tx: TxQuery,
  input: FamilyBirth,
  settled: Settled
): Promise<number> {
  await tx.query(
    'INSERT INTO product_families (slug, product_type_id, brand_id, shipping_class_id, name_es, name_en, description_es, description_en, allows_return) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      input.slug,
      input.productTypeId,
      input.brandId,
      settled.shipping,
      input.nameEs,
      input.nameEn,
      input.descriptionEs,
      input.descriptionEn,
      input.allowsReturn ? 1 : 0,
    ]
  );
  const [{ id }] = await tx.query<{ id: number }>(
    'SELECT id FROM product_families WHERE slug = ?',
    [input.slug]
  );
  await tx.query(
    'INSERT INTO product_family_axes (family_id, group_id, sort_order, is_visual_axis) VALUES ?',
    [
      input.axes.map(({ groupId, isVisual }, index) => [
        id,
        groupId,
        index,
        isVisual ? 1 : 0,
      ]),
    ]
  );
  await placeDisciplines(tx, id, settled.disciplines, settled.pin);
  return id;
}

/* ---------- what a family gives its variants ---------- */

/**
 * Copies to some variants what their family decides (A3): the plain fields and the disciplines.
 * None stays featured on its own.
 */
export async function copyFamily(
  tx: TxQuery,
  productIds: readonly number[]
): Promise<void> {
  await tx.query(
    'UPDATE products p JOIN product_families f ON f.id = p.family_id JOIN product_family_categories fc ON fc.family_id = f.id AND fc.sort_order = 0 SET p.category_id = fc.category_id, p.brand_id = f.brand_id, p.shipping_class_id = f.shipping_class_id, p.description_es = f.description_es, p.description_en = f.description_en, p.allows_return = f.allows_return, p.updated_at = CURRENT_TIMESTAMP WHERE p.id IN (?)',
    [productIds]
  );
  await tx.query('DELETE FROM product_categories WHERE product_id IN (?)', [
    productIds,
  ]);
  await tx.query(
    'INSERT INTO product_categories (product_id, category_id, sort_order) SELECT p.id, fc.category_id, fc.sort_order FROM products p JOIN product_family_categories fc ON fc.family_id = p.family_id WHERE p.id IN (?)',
    [productIds]
  );
}

/** The descriptive values of some variants, with their documents, are exactly these (D4). */
export async function copyValues(
  tx: TxQuery,
  productIds: readonly number[],
  { valueIds, documents }: Selection
): Promise<void> {
  await tx.query(
    "DELETE k FROM product_facet_links k JOIN product_facet_values v ON v.id = k.value_id JOIN product_facet_groups g ON g.id = v.group_id WHERE k.product_id IN (?) AND g.role = 'descriptive'",
    [productIds]
  );
  if (valueIds.length === 0) return;
  await tx.query(
    'INSERT INTO product_facet_links (product_id, value_id, evidence_url) VALUES ?',
    [
      productIds.flatMap((productId) =>
        valueIds.map((id) => [productId, id, documents.get(id) ?? null])
      ),
    ]
  );
}

/** Every variant of a family has the redirect that leads to it (T1.2, B1). */
export async function redirectVariants(
  tx: TxQuery,
  familyId: number,
  slugs: readonly string[]
): Promise<void> {
  await tx.query(
    'INSERT INTO catalog_slug_redirects (old_slug, target_family_id) VALUES ?',
    [slugs.map((slug) => [slug, familyId])]
  );
}

/** What a family describes itself with now. */
export const selectionOf = (
  family: Pick<
    AdminFamily,
    'productTypeId' | 'facetValueIds' | 'facetEvidences'
  >
): Selection => ({
  typeId: family.productTypeId,
  valueIds: family.facetValueIds,
  documents: new Map(
    family.facetEvidences.map((one) => [one.valueId, one.evidenceUrl])
  ),
});

/** The properties of some axes, to look one up. */
export const axisIdsOf = (axes: readonly FamilyAxis[]) =>
  new Set(axes.map(({ groupId }) => groupId));

/**
 * Judges a new family up to its references: its address, its axes and what its variants share.
 *
 * @param tx - The transaction of the request.
 * @param input - The family.
 * @param shared - What its variants share, and what of it they already had.
 * @param valueIds - Every value its variants name.
 */
export async function judgeBirth(
  tx: TxQuery,
  input: FamilyBirth,
  shared: { before: Selection; next: Selection; leftover: boolean },
  valueIds: readonly number[]
): Promise<Settled | ProductRefusal> {
  if (await slugTaken(tx, [input.slug])) return 'CAT_CONFLICT';
  const groups = await lockFamilyGroups(tx, input.productTypeId, input.axes, [
    ...shared.next.valueIds,
    ...valueIds,
  ]);
  if (!axesUsable(input.axes, groups)) return 'CAT_REFERENCE_INVALID';
  const refused = await selectionRefusal(
    tx,
    shared.before,
    shared.next,
    shared.leftover,
    axisIdsOf(input.axes)
  );
  return refused ?? settle(tx, input, input, null);
}

/** What the variants of a family that exists are compared with. */
export const joinedTo = (family: AdminFamily): Joined => ({
  family,
  productTypeId: family.productTypeId,
  axes: family.axes,
  keys: family.variants.map(({ axisValueIds }) =>
    canonicalVariantKeyByIds(
      family.axes.map(({ groupId }, index) => ({
        groupId,
        valueId: axisValueIds[index],
      }))
    )
  ),
});

/** Locks a family that is about to take more variants, with the ones it has. */
export async function openFamily(
  tx: TxQuery,
  id: number,
  more: number
): Promise<AdminFamily | ProductRefusal> {
  const active = await lockFamily(tx, id);
  if (active === null) return 'CAT_NOT_FOUND';
  if (!active) return 'CAT_FAMILY_INACTIVE';
  const family = await readFamily(tx, id);
  return family.variants.length + more > MAX_FAMILY_VARIANTS
    ? 'CAT_VALIDATION_ERROR'
    : family;
}

/** The galleries of the variants a family has and of those that join it. */
export const galleriesAfter = (
  family: Pick<AdminFamily, 'axes' | 'variants'>,
  found: readonly VariantIdentity[]
) =>
  galleriesNeeded(
    family.axes,
    [...family.variants, ...found].map(({ axisValueIds }) => axisValueIds)
  );
