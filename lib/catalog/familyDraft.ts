/**
 * The draft of a family while it is captured (FC 148 F3), with no screen of its own: the grid its
 * sizes and colors make, the SKU, the address and the figures each row starts with, what is still
 * missing, and, when loose products are joined, what they differ by, the photos proposed for each
 * color and the addresses that will lead to the family.
 *
 * A row keeps only what was typed in it. Everything else is worked out from the common figures, so
 * changing the common price changes every row nobody touched.
 *
 * @module
 */
import type { Locale } from '@/app/i18n';
import type {
  AdminFamily,
  AdminProduct,
  FacetGroup,
} from '@/lib/api/catalogAdminClient';
import { productPath } from '@/lib/routes';
import { canonicalVariantKeyByIds, MAX_FAMILY_VARIANTS } from './familyRules';

/** Longest SKU and longest address the API takes. */
const MAX_SKU = 64;
const MAX_SLUG = 160;

/** One value of a property. */
type FacetValue = FacetGroup['values'][number];

/** A property the variants differ by, with the values chosen for them. */
export interface DraftAxis {
  group: FacetGroup;
  values: readonly FacetValue[];
}

/** One combination of sizes and colors. */
export interface Combination {
  /** Its key inside the family, as the API writes it. */
  key: string;
  /** Its value of each axis, in the order of the axes. */
  values: readonly FacetValue[];
}

/** The figures of a row as its boxes hold them: text, until they are sent. */
export interface RowFigures {
  price: string;
  weightGrams: string;
  lengthMm: string;
  widthMm: string;
  heightMm: string;
}

/** A row of the grid as its boxes hold it. */
export interface RowFields extends RowFigures {
  sku: string;
  slug: string;
  stock: string;
  barcode: string;
}

/** A row of the grid: its combination and its fields. */
export interface DraftRow extends Combination {
  fields: RowFields;
}

/** A value nobody has retired; an API from before FC 147 tells none, and all are active. */
export const isActiveValue = (value: FacetValue) => value.isActive !== false;

/**
 * Every combination of the values chosen, the first axis varying slowest.
 *
 * @param axes - The properties with at least one value chosen, in order.
 * @returns The combinations; none without axes.
 */
export function combinationsOf(axes: readonly DraftAxis[]): Combination[] {
  if (axes.length === 0) return [];
  const lists = axes.reduce<FacetValue[][]>(
    (found, { values }) =>
      found.flatMap((list) => values.map((value) => [...list, value])),
    [[]]
  );
  return lists.map((values) => ({
    key: canonicalVariantKeyByIds(
      values.map(({ id }, index) => ({
        groupId: axes[index].group.id,
        valueId: id,
      }))
    ),
    values,
  }));
}

/** The end of a SKU or of an address: the codes of its values. */
const endingOf = (values: readonly FacetValue[]) =>
  values.map(({ code }) => code.replaceAll('_', '-')).join('-');

/** A start and an ending in no more than `max` characters: the start gives way, never the ending. */
function joined(start: string, ending: string, max: number): string {
  if (start === '') return ending;
  return `${start.slice(0, max - ending.length - 1)}-${ending}`;
}

/**
 * The rows of the grid: what was typed in each one over what the common figures suggest.
 *
 * @param combinations - From {@link combinationsOf}.
 * @param base - The start of every SKU and of every address.
 * @param figures - The price, the weight and the size every row starts with.
 * @param typed - What was typed in each row, by its key.
 * @returns One row per combination, in the same order.
 */
export function rowsOf(
  combinations: readonly Combination[],
  base: { sku: string; slug: string },
  figures: RowFigures,
  typed: Readonly<Record<string, Partial<RowFields>>>
): DraftRow[] {
  return combinations.map((one) => {
    const ending = endingOf(one.values);
    return {
      ...one,
      fields: {
        sku: joined(base.sku, ending.toUpperCase(), MAX_SKU),
        slug: joined(base.slug, ending, MAX_SLUG),
        stock: '0',
        barcode: '',
        ...figures,
        ...typed[one.key],
      },
    };
  });
}

/** Cents of a price typed in pesos. */
const centsOf = (pesos: string) => Math.round(Number(pesos) * 100);

/**
 * The figures of a variant as the API takes them.
 *
 * @param figures - The boxes of its row.
 * @returns The price in cents, the weight in grams and the size in millimetres.
 */
export const figuresOf = (figures: RowFigures) => ({
  priceMxnCents: centsOf(figures.price),
  weightGrams: Number(figures.weightGrams),
  lengthMm: Number(figures.lengthMm),
  widthMm: Number(figures.widthMm),
  heightMm: Number(figures.heightMm),
});

/**
 * The rows as the API takes them.
 *
 * @param rows - From {@link rowsOf}.
 * @returns The variants of the request.
 */
export const variantsOf = (rows: readonly DraftRow[]) =>
  rows.map(({ values, fields }) => ({
    sku: fields.sku.trim(),
    slug: fields.slug.trim(),
    axisValueIds: values.map(({ id }) => id),
    ...figuresOf(fields),
    barcode: fields.barcode.trim() || null,
    stock: Number(fields.stock),
  }));

/** What stops a grid from being sent, in the order it is told. */
type GridProblem = 'empty' | 'tooMany' | 'repeated';

/**
 * Why the rows cannot be sent, besides what each box refuses by itself.
 *
 * @param rows - The rows that stay.
 * @param held - How many variants the family already has.
 * @returns The first problem, or null.
 */
export function gridProblem(
  rows: readonly DraftRow[],
  held = 0
): GridProblem | null {
  if (rows.length === 0) return 'empty';
  if (rows.length + held > MAX_FAMILY_VARIANTS) return 'tooMany';
  const repeats = (field: 'sku' | 'slug' | 'barcode') => {
    const texts = rows
      .map(({ fields }) => fields[field].trim())
      .filter((text) => text !== '');
    return new Set(texts).size < texts.length;
  };
  return repeats('sku') || repeats('slug') || repeats('barcode')
    ? 'repeated'
    : null;
}

/** What each box of text takes, as the API does. */
const FORMATS = {
  sku: /^[A-Z0-9][A-Z0-9-]{0,63}$/,
  slug: /^(?=.{1,160}$)[a-z0-9]+(?:-[a-z0-9]+)*$/,
  barcode: /^(?:[A-Za-z0-9._-]{4,64})?$/,
  stock: /^\d{1,7}$/,
} as const;

/** The boxes with a figure that has to be more than zero. */
const FIGURES = [
  'price',
  'weightGrams',
  'lengthMm',
  'widthMm',
  'heightMm',
] as const;

/**
 * Whether a row holds something the API would refuse. Its details may be folded away, where the
 * browser cannot point at them, so the form tells it by name. A figure left empty everywhere is
 * asked for by its common box, not here.
 *
 * @param fields - The boxes of the row.
 * @param figures - The common figures, or those the variant has saved.
 * @returns Whether something has to be corrected.
 */
export function isRowInvalid(fields: RowFields, figures: RowFigures): boolean {
  const wrongText = (['sku', 'slug', 'barcode', 'stock'] as const).some(
    (name) => !FORMATS[name].test(fields[name].trim())
  );
  const wrongFigure = FIGURES.some((name) =>
    fields[name] === ''
      ? figures[name] !== ''
      : (Number(fields[name]) || 0) <= 0
  );
  return wrongText || wrongFigure;
}

/** A variant a family already has. */
type FamilyVariant = AdminFamily['variants'][number];

/**
 * What the boxes of a saved variant start with.
 *
 * @param variant - The variant.
 * @returns Its fields as text.
 */
export const fieldsOfVariant = (variant: FamilyVariant): RowFields => ({
  sku: variant.sku,
  slug: variant.slug,
  stock: String(variant.stock),
  barcode: variant.barcode ?? '',
  price: String(variant.priceMxnCents / 100),
  weightGrams: String(variant.weightGrams),
  lengthMm: String(variant.lengthMm),
  widthMm: String(variant.widthMm),
  heightMm: String(variant.heightMm),
});

/**
 * The start the SKUs of a family share, up to a whole word, to suggest those of new variants.
 *
 * @param skus - The SKUs it has, one at least.
 * @returns The start, without the hyphen it ends in; empty when they share none.
 */
export function skuStartOf(skus: readonly string[]): string {
  const words = skus.map((sku) => sku.split('-').slice(0, -1));
  const [first] = words;
  const differs = first.findIndex((word, index) =>
    words.some((other) => other[index] !== word)
  );
  return first.slice(0, differs === -1 ? undefined : differs).join('-');
}

/* ---------- joining loose products ---------- */

/** The active value a product has of a property, when it has one and no more. */
function valueIn(
  product: AdminProduct,
  group: FacetGroup
): FacetValue | undefined {
  const held = group.values.filter(({ id }) =>
    product.facetValueIds.includes(id)
  );
  return held.length === 1 && isActiveValue(held[0]) ? held[0] : undefined;
}

/**
 * The properties some loose products may differ by: the variant axes of which every one of them has
 * one active value.
 *
 * @param products - The products to join.
 * @param groups - Every property.
 * @returns Those properties with the values the products have, in the order of each list.
 */
export function axesOfProducts(
  products: readonly AdminProduct[],
  groups: readonly FacetGroup[]
): DraftAxis[] {
  return groups
    .filter((group) => group.role === 'variant_axis' && group.isActive)
    .flatMap((group) => {
      const found = products.map((product) => valueIn(product, group));
      if (found.includes(undefined)) return [];
      return [
        {
          group,
          values: group.values.filter((value) => found.includes(value)),
        },
      ];
    });
}

/**
 * Whether two of the products would be the same variant: the same value of every axis.
 *
 * @param products - The products to join.
 * @param axes - The properties chosen.
 * @returns Whether any combination is repeated.
 */
export function sameCombination(
  products: readonly AdminProduct[],
  axes: readonly DraftAxis[]
): boolean {
  const keys = products.map((product) =>
    axes
      .map(({ values }) =>
        values.findIndex(({ id }) => product.facetValueIds.includes(id))
      )
      .join('|')
  );
  return new Set(keys).size < keys.length;
}

/** What a product, or a family, describes itself with. */
interface Described {
  facetValueIds: readonly number[];
  facetEvidences?: readonly { valueId: number; evidenceUrl: string }[];
}

/**
 * Whether some products do not describe themselves alike (D4), so whoever joins them has to choose
 * what stays: another material, or another document of the same certificate.
 *
 * @param sides - The products, and the family they join if it exists.
 * @param groups - Every property, to leave the axes out.
 * @returns Whether something differs.
 */
export function describedApart(
  sides: readonly Described[],
  groups: readonly FacetGroup[]
): boolean {
  const axes = new Set(
    groups
      .filter((group) => group.role === 'variant_axis')
      .flatMap((group) => group.values.map(({ id }) => id))
  );
  const told = sides.map(({ facetValueIds, facetEvidences = [] }) =>
    facetValueIds
      .filter((id) => !axes.has(id))
      .toSorted((a, b) => a - b)
      .map(
        (id) =>
          `${id} ${facetEvidences.find((one) => one.valueId === id)?.evidenceUrl ?? ''}`
      )
      .join('|')
  );
  return new Set(told).size > 1;
}

/** A photo of a gallery, as the forms hold it. */
interface DraftPhoto {
  sha256: string;
  thumbSha256: string | null;
  zoomSha256: string | null;
  width?: number;
  altEs: string;
  altEn: string;
}

/**
 * A gallery of the API as the forms hold it.
 *
 * @param gallery - The photos of a product, or of a color of a family.
 * @returns The same photos, in order, with no text where there was none.
 */
export const photosOf = (gallery: AdminProduct['gallery']): DraftPhoto[] =>
  gallery.map((image) => ({
    sha256: image.sha256,
    thumbSha256: image.thumbSha256 ?? null,
    zoomSha256: image.zoomSha256 ?? null,
    width: image.width,
    altEs: image.altEs ?? '',
    altEn: image.altEn ?? '',
  }));

/** The value whose photos are kept apart, or the whole family. */
export type GalleryKey = number | 'base';

/**
 * Whose photos a family needs: each value of the axis that decides them, or the family itself.
 *
 * @param visual - The axis that decides the photos, or null.
 * @returns The values, or `base`.
 */
export const galleryKeysOf = (visual: DraftAxis | null): GalleryKey[] =>
  visual === null ? ['base'] : visual.values.map(({ id }) => id);

/**
 * The photos proposed for a family out of those its products have (D5): of each color, those of the
 * first product of it; without an axis that decides them, those of the first product.
 *
 * @param products - The products to join, in order.
 * @param keys - From {@link galleryKeysOf}.
 * @returns The photos of each one.
 */
export function proposedGalleries(
  products: readonly AdminProduct[],
  keys: readonly GalleryKey[]
): Partial<Record<GalleryKey, DraftPhoto[]>> {
  return Object.fromEntries(
    keys.map((key) => {
      const first = products.find(
        (product) => key === 'base' || product.facetValueIds.includes(key)
      );
      return [key, photosOf(first?.gallery ?? [])];
    })
  );
}

/**
 * The addresses that will lead to the family once the store is updated (C4).
 *
 * @param products - The products to join.
 * @param familySlug - The address of the family.
 * @param locale - Language of the page.
 * @returns Each address of today, and the one of the family.
 */
export const redirectsOf = (
  products: readonly AdminProduct[],
  familySlug: string,
  locale: Locale
) =>
  products.map(({ slug }) => ({
    from: productPath(slug, locale),
    to: productPath(familySlug, locale),
  }));
