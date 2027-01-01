/**
 * Joining loose products into a family, new or not (FC 148). They keep their SKU, price, stock and
 * history; the family decides the rest from then on. Nothing is deleted.
 *
 * @module
 */
import { productPath } from '../../../../lib/routes';
import type { Change } from './catalogAdmin';
import {
  nextSelection,
  type ProductRefusal,
  readAdminProduct,
  type Selection,
  selectionRefusal,
  unversionedPhotos,
} from './catalogProducts';
import type { TxQuery } from './db';
import { type AdminFamily, readFamily } from './familyReads';
import {
  type AskedValues,
  type Candidate,
  type FamilyBirth,
  type FamilyGallery,
  type Joined,
  type Refused,
  type Settled,
  type VariantIdentity,
  axisIdsOf,
  copyFamily,
  copyValues,
  familyGalleryRefusal,
  galleriesAfter,
  identities,
  insertFamily,
  isRefused,
  joinedTo,
  judgeBirth,
  lockFamilyGroups,
  openFamily,
  placeGalleries,
  redirectVariants,
  selectionOf,
} from './familyParts';

type FamilyMerge = AskedValues & {
  familyId?: number;
  family?: FamilyBirth;
  productIds: number[];
  galleries: FamilyGallery[];
};

/** A family after a merge, with the redirects the next publication writes. */
type MergedFamily = AdminFamily & {
  redirects: { locale: 'es-MX' | 'en'; from: string; to: string }[];
};

/** A loose product about to join a family. */
interface LooseProduct {
  id: number;
  slug: string;
  candidate: Omit<Candidate, 'valueIds'>;
  /** Its values of properties that describe it, with their documents. */
  described: Selection;
  /** Every other value it has, with its property. */
  axes: { groupId: number; valueId: number }[];
}

/**
 * Locks some loose products by id and reads what decides whether they may be variants.
 *
 * @returns The products, or null when one does not exist or already has a family.
 */
async function lockLoose(
  tx: TxQuery,
  ids: readonly number[]
): Promise<LooseProduct[] | null> {
  const rows = await tx.query<{
    id: number;
    sku: string;
    slug: string;
    product_type_id: number | null;
    allows_return: number;
  }>(
    'SELECT id, sku, slug, product_type_id, allows_return FROM products WHERE id IN (?) AND family_id IS NULL ORDER BY id ASC FOR UPDATE',
    [ids]
  );
  if (rows.length !== ids.length) return null;
  const links = await tx.query<{
    product_id: number;
    value_id: number;
    evidence_url: string | null;
    group_id: number;
    role: string;
  }>(
    'SELECT k.product_id, k.value_id, k.evidence_url, v.group_id, g.role FROM product_facet_links k JOIN product_facet_values v ON v.id = k.value_id JOIN product_facet_groups g ON g.id = v.group_id WHERE k.product_id IN (?) ORDER BY k.value_id ASC',
    [ids]
  );
  return rows.map((row) => {
    const own = links.filter((link) => link.product_id === row.id);
    const described = own.filter((link) => link.role === 'descriptive');
    return {
      id: Number(row.id),
      slug: row.slug,
      candidate: {
        sku: row.sku,
        productTypeId: row.product_type_id,
        allowsReturn: Number(row.allows_return) === 1,
      },
      described: {
        typeId: row.product_type_id,
        valueIds: described.map((link) => link.value_id),
        documents: new Map(
          described.flatMap((link) =>
            link.evidence_url === null
              ? []
              : [[link.value_id, link.evidence_url] as const]
          )
        ),
      },
      axes: own
        .filter((link) => link.role !== 'descriptive')
        .map((link) => ({ groupId: link.group_id, valueId: link.value_id })),
    };
  });
}

/**
 * What a family will describe itself with once some products join it (D4): what they all have
 * alike, or what the request chose. A document they disagree on has to be chosen too.
 *
 * @param typeId - The type of the family.
 * @param sides - What each product, and the family if it exists, has now.
 * @param asked - What the request chose.
 * @returns What they had and what they will have, or that it must be chosen.
 */
function chosenDescription(
  typeId: number,
  sides: readonly Selection[],
  asked: AskedValues
):
  | { before: Selection; next: Selection; leftover: boolean }
  | 'CAT_FAMILY_DESCRIPTION_DIFFERS' {
  const [first] = sides;
  const alike = sides.every(
    ({ valueIds }) =>
      valueIds.length === first.valueIds.length &&
      valueIds.every((id) => first.valueIds.includes(id))
  );
  if (!alike && asked.facetValueIds === undefined)
    return 'CAT_FAMILY_DESCRIPTION_DIFFERS';
  const had = [...new Set(sides.flatMap(({ valueIds }) => valueIds))];
  /** The documents of a value, one per side that has it; undefined where it has none. */
  const documentsOf = (id: number) =>
    new Set(
      sides
        .filter(({ valueIds }) => valueIds.includes(id))
        .map(({ documents }) => documents.get(id))
    );
  const before: Selection = {
    typeId,
    valueIds: had,
    documents: new Map(
      had.flatMap((id) =>
        [...documentsOf(id)].flatMap((url) =>
          url === undefined ? [] : [[id, url] as const]
        )
      )
    ),
  };
  const { next, leftover } = nextSelection(before, {
    facetValueIds: asked.facetValueIds ?? first.valueIds,
    facetEvidences: asked.facetEvidences,
  });
  const mentioned = new Set(asked.facetEvidences?.map((one) => one.valueId));
  const disputed = next.valueIds.some(
    (id) => documentsOf(id).size > 1 && !mentioned.has(id)
  );
  return disputed
    ? 'CAT_FAMILY_DESCRIPTION_DIFFERS'
    : { before, next, leftover };
}

/** The family that products join: one that exists, or the one the request describes. */
type Host = { existing: AdminFamily } | { birth: FamilyBirth };

/** Judges the host of a merge up to its references, with every property involved locked. */
async function judgeHost(
  tx: TxQuery,
  host: Host,
  shared: { before: Selection; next: Selection; leftover: boolean },
  valueIds: readonly number[]
): Promise<Settled | null | ProductRefusal> {
  if ('birth' in host) return judgeBirth(tx, host.birth, shared, valueIds);
  const { existing } = host;
  await lockFamilyGroups(tx, existing.productTypeId, existing.axes, [
    ...shared.next.valueIds,
    ...valueIds,
  ]);
  return selectionRefusal(
    tx,
    shared.before,
    shared.next,
    shared.leftover,
    axisIdsOf(existing.axes)
  );
}

/** Makes some loose products variants of a family: its key, its name and its redirect. */
async function joinProducts(
  tx: TxQuery,
  familyId: number,
  loose: readonly LooseProduct[],
  found: readonly VariantIdentity[]
): Promise<void> {
  // One connection runs these in order; Promise.all only stops waiting between them.
  await Promise.all(
    loose.map(({ id }, index) =>
      tx.query(
        'UPDATE products SET family_id = ?, variant_key = ?, name_es = ?, name_en = ? WHERE id = ?',
        [
          familyId,
          found[index].key,
          found[index].nameEs,
          found[index].nameEn,
          id,
        ]
      )
    )
  );
  await redirectVariants(
    tx,
    familyId,
    loose.map(({ slug }) => slug)
  );
}

/** The redirects of some products to their family, as the next publication writes them (D5). */
const redirectsOf = (
  loose: readonly LooseProduct[],
  family: AdminFamily
): MergedFamily['redirects'] =>
  loose.flatMap(({ slug }) =>
    (['es-MX', 'en'] as const).map((locale) => ({
      locale,
      from: productPath(slug, locale),
      to: productPath(family.slug, locale),
    }))
  );

/**
 * Joins loose products into a family, new or not, all or nothing. They keep their SKU, price, stock
 * and history; the family decides the rest from then on. What they were is kept in `audit_log`.
 *
 * @param tx - The transaction of the request.
 * @param input - The family, the products, the values chosen when they differ, and the photos.
 * @returns The family with its redirects, or why nothing was saved.
 */
export async function mergeProducts(
  tx: TxQuery,
  input: FamilyMerge
): Promise<Change<MergedFamily | AdminFamily> | Refused> {
  const { family, familyId, productIds, galleries } = input;
  const existing =
    familyId === undefined
      ? null
      : await openFamily(tx, familyId, productIds.length);
  if (isRefused(existing)) return existing;
  const loose = await lockLoose(tx, productIds);
  if (loose === null) return 'CAT_REFERENCE_INVALID';
  // The contract takes one of the two and never both.
  const host: Host =
    existing === null ? { birth: family as FamilyBirth } : { existing };
  const joined: Joined =
    'existing' in host
      ? joinedTo(host.existing)
      : {
          family: host.birth,
          productTypeId: host.birth.productTypeId,
          axes: host.birth.axes,
          keys: [],
        };
  const shared = chosenDescription(
    joined.productTypeId,
    [
      ...(existing === null ? [] : [selectionOf(existing)]),
      ...loose.map(({ described }) => described),
    ],
    input
  );
  if (isRefused(shared)) return shared;
  const axisIds = axisIdsOf(joined.axes);
  const candidates = loose.map((one) => ({
    ...one.candidate,
    valueIds: one.axes
      .filter(({ groupId }) => axisIds.has(groupId))
      .map(({ valueId }) => valueId),
  }));
  const settled = await judgeHost(
    tx,
    host,
    shared,
    candidates.flatMap(({ valueIds }) => valueIds)
  );
  if (isRefused(settled)) return settled;
  const found = await identities(tx, joined, candidates);
  if (isRefused(found)) return found;
  const photos = await familyGalleryRefusal(
    tx,
    galleriesAfter(
      { axes: [...joined.axes], variants: existing?.variants ?? [] },
      found
    ),
    existing?.galleries.map(({ valueId }) => valueId) ?? [],
    galleries,
    await unversionedPhotos(tx, productIds)
  );
  if (photos !== null) return photos;
  const past = await Promise.all(
    productIds.map((id) => readAdminProduct(tx, id))
  );
  const id =
    existing?.id ??
    (await insertFamily(tx, family as FamilyBirth, settled as Settled));
  await joinProducts(tx, id, loose, found);
  await copyFamily(tx, productIds);
  await copyValues(
    tx,
    [...(existing?.variants ?? []).map((one) => one.id), ...productIds],
    shared.next
  );
  await placeGalleries(tx, id, galleries);
  const after = await readFamily(tx, id);
  return {
    before: existing,
    after: { ...after, redirects: redirectsOf(loose, after) },
    past: { family: existing, products: past },
  };
}
