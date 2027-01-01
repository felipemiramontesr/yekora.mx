/**
 * Product families (FC 148): they are born with their variants, edited, given more, and made out of
 * loose products, always whole inside the transaction of the request.
 *
 * - The family decides what its variants share (A3): type, return, disciplines, brand, shipping,
 *   descriptions, descriptive values and the name each one is composed of. Every write copies it to
 *   them in the same transaction, so orders, coupons and the public catalog keep reading products.
 *   «Destacar aquí» stays in the family only. Price, measures, bar code and stock are the variant's.
 * - The slug, the type and the axes never change. No address is shared by a family, a product and a
 *   redirect (B4), and every variant has the redirect that leads to its family (B1).
 * - Nothing is deleted: a variant or a family is retired, by T1.4, and bringing a family back does
 *   not bring back its variants (B3).
 *
 * Locks follow the order of familyMembers.ts: the family, its products by id, and then the
 * properties by id, as the edit of a product does (FC 147 P2).
 *
 * @module
 */
import type { Change } from './catalogAdmin';
import {
  type AskedDisciplines,
  type AskedPin,
  nextSelection,
  NO_SELECTION,
  type Selection,
  selectionRefusal,
} from './catalogProducts';
import type { TxQuery } from './db';
import {
  lockFamily,
  type RetireCounts,
  retireRefusal,
  slugTaken,
} from './familyMembers';
import { type AdminFamily, readFamily } from './familyReads';
import { recordInitialStock } from './inventoryLedger';
import {
  type AskedValues,
  type FamilyBirth,
  type FamilyFields,
  type FamilyGallery,
  type Refused,
  type ValueFacts,
  type VariantIdentity,
  type VariantInput,
  type VariantRefusal,
  axisIdsOf,
  axisValues,
  copyFamily,
  copyValues,
  familyGalleryRefusal,
  galleriesAfter,
  galleriesNeeded,
  identities,
  insertFamily,
  isRefused,
  joinedTo,
  judgeBirth,
  lockFamilyGroups,
  namesOf,
  openFamily,
  placeDisciplines,
  placeGalleries,
  redirectVariants,
  selectionOf,
  settle,
} from './familyParts';

type FamilyCreate = FamilyBirth &
  Required<AskedValues> & {
    galleries: FamilyGallery[];
    variants: VariantInput[];
  };

type FamilyPatch = Partial<FamilyFields> &
  AskedDisciplines &
  AskedPin &
  AskedValues & {
    galleries?: FamilyGallery[];
    isActive?: boolean;
    confirmRetire?: RetireCounts;
  };

/**
 * Writes some new variants whole: the product with what its family decides, its values, its
 * redirect and its opening stock in the web warehouse.
 */
async function insertVariants(
  tx: TxQuery,
  familyId: number,
  variants: readonly VariantInput[],
  found: readonly VariantIdentity[],
  shared: Selection,
  userId: string
): Promise<void> {
  // One connection runs these in order; Promise.all only stops waiting between them.
  await Promise.all(
    variants.map((variant, index) =>
      tx.query(
        'INSERT INTO products (sku, slug, category_id, name_es, name_en, description_es, description_en, price_mxn_cents, weight_grams, length_mm, width_mm, height_mm, shipping_class_id, product_type_id, family_id, variant_key, barcode) SELECT ?, ?, fc.category_id, ?, ?, f.description_es, f.description_en, ?, ?, ?, ?, ?, f.shipping_class_id, f.product_type_id, f.id, ?, ? FROM product_families f JOIN product_family_categories fc ON fc.family_id = f.id AND fc.sort_order = 0 WHERE f.id = ?',
        [
          variant.sku,
          variant.slug,
          found[index].nameEs,
          found[index].nameEn,
          variant.priceMxnCents,
          variant.weightGrams,
          variant.lengthMm,
          variant.widthMm,
          variant.heightMm,
          found[index].key,
          variant.barcode,
          familyId,
        ]
      )
    )
  );
  const rows = await tx.query<{ id: number; sku: string }>(
    'SELECT id, sku FROM products WHERE family_id = ? AND sku IN (?)',
    [familyId, variants.map(({ sku }) => sku)]
  );
  const idOf = new Map(rows.map((row) => [row.sku, Number(row.id)]));
  const born = variants.map((variant) => ({
    id: idOf.get(variant.sku) as number,
    variant,
  }));
  const ids = born.map(({ id }) => id);
  await copyFamily(tx, ids);
  await copyValues(tx, ids, shared);
  await tx.query(
    'INSERT INTO product_facet_links (product_id, value_id) VALUES ?',
    [
      born.flatMap(({ id, variant }) =>
        variant.axisValueIds.map((valueId) => [id, valueId])
      ),
    ]
  );
  await redirectVariants(
    tx,
    familyId,
    variants.map(({ slug }) => slug)
  );
  await Promise.all(
    born.map(({ id, variant }) =>
      recordInitialStock(tx, id, variant.stock, userId)
    )
  );
}

/* ---------- the writes ---------- */

/**
 * Creates a family (active) with its variants, all or nothing (T2.5).
 *
 * @param tx - The transaction of the request.
 * @param input - The family, what its variants share, its photos and its 1 to 100 variants.
 * @param userId - Who creates it, for the opening movements of the stock.
 * @returns The new family, or why nothing was saved.
 * @throws The driver's ER_DUP_ENTRY when a SKU or a bar code is taken.
 */
export async function createFamily(
  tx: TxQuery,
  input: FamilyCreate,
  userId: string
): Promise<Change<AdminFamily> | Refused> {
  const { axes, variants } = input;
  const slugs = variants.map(({ slug }) => slug);
  if (slugs.includes(input.slug) || (await slugTaken(tx, slugs)))
    return 'CAT_CONFLICT';
  const { next, leftover } = nextSelection(NO_SELECTION, {
    ...input,
    productTypeId: input.productTypeId,
  });
  const settled = await judgeBirth(
    tx,
    input,
    { before: NO_SELECTION, next, leftover },
    variants.flatMap(({ axisValueIds }) => axisValueIds)
  );
  if (isRefused(settled)) return settled;
  const found = await identities(
    tx,
    { family: input, productTypeId: input.productTypeId, axes, keys: [] },
    variants.map(({ sku, axisValueIds: valueIds }) => ({
      sku,
      valueIds,
      productTypeId: input.productTypeId,
      allowsReturn: input.allowsReturn,
    }))
  );
  if (isRefused(found)) return found;
  const photos = await familyGalleryRefusal(
    tx,
    galleriesNeeded(
      axes,
      found.map(({ axisValueIds }) => axisValueIds)
    ),
    [],
    input.galleries
  );
  if (photos !== null) return photos;
  const id = await insertFamily(tx, input, settled);
  await insertVariants(tx, id, variants, found, next, userId);
  await placeGalleries(tx, id, input.galleries);
  return { before: null, after: await readFamily(tx, id) };
}

/** The products of a family, locked by id, with whether each one is active. */
async function lockVariants(
  tx: TxQuery,
  familyId: number
): Promise<{ id: number; isActive: boolean }[]> {
  const rows = await tx.query<{ id: number; is_active: number }>(
    'SELECT id, is_active FROM products WHERE family_id = ? ORDER BY id ASC FOR UPDATE',
    [familyId]
  );
  return rows.map((row) => ({
    id: Number(row.id),
    isActive: Number(row.is_active) === 1,
  }));
}

/** Names every variant again after its family and its values of today (D2). */
async function renamed(
  tx: TxQuery,
  family: FamilyFields,
  variants: AdminFamily['variants']
): Promise<{ id: number; nameEs: string; nameEn: string }[] | VariantRefusal> {
  const values = await axisValues(
    tx,
    variants.flatMap(({ axisValueIds }) => axisValueIds)
  );
  const names = variants.map(({ id, sku, axisValueIds }) => {
    const found = namesOf(
      sku,
      family,
      axisValueIds.map((valueId) => values.get(valueId) as ValueFacts)
    );
    return 'refusal' in found ? found : { id, ...found };
  });
  const tooLong = names.find((one) => 'refusal' in one);
  return tooLong ?? names.filter((one) => 'id' in one);
}

/** Writes the plain fields of a family and whether it is active. */
async function writeFamily(
  tx: TxQuery,
  id: number,
  next: FamilyFields & { isActive: boolean },
  shipping: number
): Promise<void> {
  await tx.query(
    'UPDATE product_families SET name_es = ?, name_en = ?, description_es = ?, description_en = ?, brand_id = ?, shipping_class_id = ?, allows_return = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    [
      next.nameEs,
      next.nameEn,
      next.descriptionEs,
      next.descriptionEn,
      next.brandId,
      shipping,
      next.allowsReturn ? 1 : 0,
      next.isActive ? 1 : 0,
      id,
    ]
  );
}

/**
 * Edits, retires or brings back a family, and copies to all its variants what it decides. Retiring
 * it retires its active variants, once the units someone counts on are accepted (T1.4); bringing it
 * back brings back none (B3).
 *
 * @param tx - The transaction of the request.
 * @param id - The family.
 * @param patch - The fields to change; a gallery replaces the one of its value.
 * @returns The change, or why nothing was saved.
 */
export async function updateFamily(
  tx: TxQuery,
  id: number,
  patch: FamilyPatch
): Promise<Change<AdminFamily> | Refused> {
  const wasActive = await lockFamily(tx, id);
  if (wasActive === null) return 'CAT_NOT_FOUND';
  const locked = await lockVariants(tx, id);
  const selling = locked.filter((one) => one.isActive).map((one) => one.id);
  const retires = patch.isActive === false && selling.length > 0;
  const held = retires
    ? await retireRefusal(tx, selling, patch.confirmRetire)
    : null;
  if (held !== null) return held;
  const before = await readFamily(tx, id);
  const shared = selectionOf(before);
  const { galleries = [], ...fields } = patch;
  const {
    next: values,
    changed,
    leftover,
  } = nextSelection(shared, {
    facetValueIds: patch.facetValueIds,
    facetEvidences: patch.facetEvidences,
  });
  const refused =
    changed || leftover
      ? await selectionRefusal(
          tx,
          shared,
          values,
          leftover,
          axisIdsOf(before.axes)
        )
      : null;
  if (refused !== null) return refused;
  const next = { ...before, ...fields };
  const settled = await settle(tx, next, patch, before);
  if (isRefused(settled)) return settled;
  const names = await renamed(tx, next, before.variants);
  if (isRefused(names)) return names;
  const photos = await familyGalleryRefusal(
    tx,
    galleriesNeeded(
      before.axes,
      before.variants.map(({ axisValueIds }) => axisValueIds)
    ),
    before.galleries.map(({ valueId }) => valueId),
    galleries
  );
  if (photos !== null) return photos;
  await writeFamily(tx, id, next, settled.shipping);
  await placeDisciplines(tx, id, settled.disciplines, settled.pin);
  await placeGalleries(tx, id, galleries);
  const ids = locked.map((one) => one.id);
  await copyFamily(tx, ids);
  if (changed) await copyValues(tx, ids, values);
  // One connection runs these in order; Promise.all only stops waiting between them.
  await Promise.all(
    names.map((one) =>
      tx.query('UPDATE products SET name_es = ?, name_en = ? WHERE id = ?', [
        one.nameEs,
        one.nameEn,
        one.id,
      ])
    )
  );
  if (retires) {
    await tx.query('UPDATE products SET is_active = 0 WHERE id IN (?)', [
      selling,
    ]);
  }
  return { before, after: await readFamily(tx, id) };
}

/**
 * Gives a family more variants, all or nothing.
 *
 * @param tx - The transaction of the request.
 * @param id - The family, active.
 * @param input - The new variants, and the photos of the values it had none of.
 * @param userId - Who adds them, for the opening movements of the stock.
 * @returns The change, or why nothing was saved.
 * @throws The driver's ER_DUP_ENTRY when a SKU or a bar code is taken.
 */
export async function addVariants(
  tx: TxQuery,
  id: number,
  input: { variants: VariantInput[]; galleries: FamilyGallery[] },
  userId: string
): Promise<Change<AdminFamily> | Refused> {
  const { variants, galleries } = input;
  const before = await openFamily(tx, id, variants.length);
  if (isRefused(before)) return before;
  const slugs = variants.map(({ slug }) => slug);
  if (await slugTaken(tx, slugs)) return 'CAT_CONFLICT';
  await lockFamilyGroups(
    tx,
    before.productTypeId,
    before.axes,
    variants.flatMap(({ axisValueIds }) => axisValueIds)
  );
  const found = await identities(
    tx,
    joinedTo(before),
    variants.map(({ sku, axisValueIds: valueIds }) => ({
      sku,
      valueIds,
      productTypeId: before.productTypeId,
      allowsReturn: before.allowsReturn,
    }))
  );
  if (isRefused(found)) return found;
  const photos = await familyGalleryRefusal(
    tx,
    galleriesAfter(before, found),
    before.galleries.map(({ valueId }) => valueId),
    galleries
  );
  if (photos !== null) return photos;
  await insertVariants(tx, id, variants, found, selectionOf(before), userId);
  await placeGalleries(tx, id, galleries);
  return { before, after: await readFamily(tx, id) };
}
