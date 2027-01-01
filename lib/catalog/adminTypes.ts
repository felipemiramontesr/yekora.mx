/**
 * The catalog backoffice contract (FC 029 F2 and F3): what `/v1/admin/catalog/*` accepts and
 * answers, shared by the API (which parses requests with these schemas and documents them in
 * apps/api/src/contract.ts) and the console of `/cuenta/catalogo` (which checks every answer
 * against them). One definition, so the two can never drift.
 *
 * @module
 */
import { z } from 'zod';
import { cursorFields, cursorPage, searchFields } from '../account/cursorPage';
import { MAX_FAMILY_VARIANTS } from './familyRules';
import { FACET_ROLES } from './productTypeRules';

/** A SHA-256 digest as `media_blobs` stores it: 64 lowercase hex characters. */
export const SHA256_HEX = /^[0-9a-f]{64}$/;

/** The image types the store accepts (CHECK `ck_media_blobs_mime` of migration 006). */
export const SAFE_IMAGE_TYPES = [
  'image/webp',
  'image/jpeg',
  'image/png',
] as const;

/** One of {@link SAFE_IMAGE_TYPES}. */
export type SafeImageType = (typeof SAFE_IMAGE_TYPES)[number];

/* ---------- images ---------- */

/** Smallest side of any version of a photo (FC 117 T1.1 D, T1.2 M). */
export const MEDIA_MIN_SIDE = 300;

/** Side of the thumbnail of cards, `thumbs.json` and the strip of the gallery (FC 117 B1). */
export const MEDIA_THUMB_SIDE = 300;

/** Largest side of the photo of the product page (FC 117 B1, T1.4 V). */
export const MEDIA_DISPLAY_SIDE = 800;

/** Side under which a photo is called small, though accepted (FC 117 T2.2). */
export const MEDIA_RECOMMENDED_SIDE = 1200;

/** Largest side of any version: the one of the viewer (FC 117 T1.1 D, T1.2 N). */
export const MEDIA_MAX_SIDE = 2000;

/** Largest upload: 2 MB (CHECK `ck_media_blobs_size`). */
export const MAX_MEDIA_BYTES = 2_097_152;

/** Answer of an accepted upload: the digest the image is served under and what was probed. */
export const mediaUploadedSchema = z.object({
  code: z.literal('MEDIA_ACCEPTED'),
  created: z.boolean(),
  sha256: z.string().regex(SHA256_HEX),
  mimeType: z.enum(SAFE_IMAGE_TYPES),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sizeBytes: z.number().int().positive(),
});

/* ---------- brands and facets ---------- */

const brandSlug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(100);
const code = z
  .string()
  .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/)
  .max(50);
const label = (max: number) => z.string().trim().min(1).max(max);
const website = z
  .url({ protocol: /^https$/ })
  .max(255)
  .nullable();
const order = z.number().int().min(-1000).max(1000);

/* ---------- request schemas (also the contract's) ---------- */

/** Body of `POST /v1/admin/catalog/brands`. */
export const brandCreate = z.strictObject({
  slug: brandSlug,
  name: label(150),
  website: website.default(null),
});

/** Body of `PATCH /v1/admin/catalog/brands/:id`: the slug is fixed once published. */
export const brandPatch = z.strictObject({
  name: label(150).optional(),
  website: website.optional(),
  isActive: z.boolean().optional(),
});

const groupFields = {
  nameEs: label(100),
  nameEn: label(100),
  isRequired: z.boolean(),
  isOrdered: z.boolean(),
  isFilterable: z.boolean(),
  showOnLanding: z.boolean(),
  sortOrder: order,
  /** An axis the variants of a product differ by, or something it describes (FC 147). */
  role: z.enum(FACET_ROLES),
  /** Its values need a supporting document to be shown (FC 147). */
  requiresDocument: z.boolean(),
};

/** Body of `POST /v1/admin/catalog/facet-groups`. */
export const facetGroupCreate = z.strictObject({
  code,
  nameEs: groupFields.nameEs,
  nameEn: groupFields.nameEn,
  isRequired: groupFields.isRequired.default(false),
  isOrdered: groupFields.isOrdered.default(false),
  isFilterable: groupFields.isFilterable.default(true),
  showOnLanding: groupFields.showOnLanding.default(false),
  sortOrder: groupFields.sortOrder.default(0),
  role: groupFields.role.default('descriptive'),
  requiresDocument: groupFields.requiresDocument.default(false),
});

/** Body of `PATCH /v1/admin/catalog/facet-groups/:id`: the code is fixed. */
export const facetGroupPatch = z.strictObject({
  nameEs: groupFields.nameEs.optional(),
  nameEn: groupFields.nameEn.optional(),
  isRequired: groupFields.isRequired.optional(),
  isOrdered: groupFields.isOrdered.optional(),
  isFilterable: groupFields.isFilterable.optional(),
  showOnLanding: groupFields.showOnLanding.optional(),
  isActive: z.boolean().optional(),
  sortOrder: groupFields.sortOrder.optional(),
  role: groupFields.role.optional(),
  requiresDocument: groupFields.requiresDocument.optional(),
});

/** Body of `POST /v1/admin/catalog/facet-groups/:id/values`. */
export const facetValueCreate = z.strictObject({
  code,
  valueEs: label(100),
  valueEn: label(100),
  sortOrder: order.default(0),
});

/** Body of `PATCH /v1/admin/catalog/facet-values/:id`: the code is fixed. */
export const facetValuePatch = z.strictObject({
  valueEs: label(100).optional(),
  valueEn: label(100).optional(),
  sortOrder: order.optional(),
  /** Retires the value, or brings it back; a value is never erased (FC 147). */
  isActive: z.boolean().optional(),
});

/** The properties a type asks for, none twice, each one required or not (FC 147 T1.1). */
const typeGroups = z
  .array(
    z.strictObject({
      groupId: z.number().int().positive(),
      isRequired: z.boolean().default(false),
      sortOrder: order.default(0),
    })
  )
  .max(50)
  .refine(
    (groups) =>
      new Set(groups.map((one) => one.groupId)).size === groups.length,
    'A property appears twice'
  );

/** Body of `POST /v1/admin/catalog/product-types` (FC 147). */
export const productTypeCreate = z.strictObject({
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(60),
  nameEs: label(100),
  nameEn: label(100),
  sortOrder: order.default(0),
  facetGroups: typeGroups.default([]),
});

/** Body of `PATCH /v1/admin/catalog/product-types/:id`: the slug is fixed; the list replaces. */
export const productTypePatch = z.strictObject({
  nameEs: label(100).optional(),
  nameEn: label(100).optional(),
  sortOrder: order.optional(),
  isActive: z.boolean().optional(),
  facetGroups: typeGroups.optional(),
});

/* ---------- answer schemas (the contract's) ---------- */

/** A brand as the backoffice answers it. */
export const brandSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string(),
  name: z.string(),
  website: z.string().nullable(),
  isActive: z.boolean(),
});

/** A facet value as the backoffice answers it. */
export const facetValueSchema = z.object({
  id: z.number().int().positive(),
  code: z.string(),
  valueEs: z.string(),
  valueEn: z.string(),
  sortOrder: z.number().int(),
  /** False once retired (FC 147); an API from before sends none, and every value is active. */
  isActive: z.boolean().optional(),
});

/** A facet group with its values. */
export const facetGroupSchema = z.object({
  id: z.number().int().positive(),
  code: z.string(),
  nameEs: z.string(),
  nameEn: z.string(),
  isRequired: z.boolean(),
  isOrdered: z.boolean(),
  isFilterable: z.boolean(),
  showOnLanding: z.boolean(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  /** What it is and whether it needs a document (FC 147); an API from before sends neither. */
  role: z.enum(FACET_ROLES).optional(),
  requiresDocument: z.boolean().optional(),
  /**
   * Products with an active value of it and no document (FC 147 P6): how many would stop showing
   * it if it needed one. Only the list tells it.
   */
  undocumentedProductCount: z.number().int().nonnegative().optional(),
  values: z.array(facetValueSchema),
});

/** A product type with the properties it asks for, in order (FC 147). */
export const productTypeSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string(),
  nameEs: z.string(),
  nameEn: z.string(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  facetGroups: z.array(
    z.object({
      groupId: z.number().int().positive(),
      isRequired: z.boolean(),
      sortOrder: z.number().int(),
    })
  ),
});

/* ---------- products ---------- */

const productSlug = (max: number) =>
  z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(max);
const text = (max: number) => z.string().trim().min(1).max(max);
const positive = z.number().int().positive().max(100_000_000);
const quantity = z.number().int().min(0).max(1_000_000);
const facetIds = z.array(z.number().int().positive()).max(50);

/**
 * The supporting document of some values (FC 147), none twice: an https address, or null to take it
 * away. A value left out keeps the one it has, so an old tab never erases a document.
 */
const facetEvidences = z
  .array(
    z.strictObject({
      valueId: z.number().int().positive(),
      evidenceUrl: z
        .url({ protocol: /^https$/ })
        .startsWith('https://')
        .max(500)
        .nullable(),
    })
  )
  .max(50)
  .refine(
    (rows) => new Set(rows.map((row) => row.valueId)).size === rows.length,
    'A value appears twice'
  );

/** The type of a product, or none (FC 147). */
const productTypeId = z.number().int().positive().nullable();

/** The bar code of a product, or none (FC 148): no two products share one. */
const barcode = z
  .string()
  .regex(/^[A-Za-z0-9._-]{4,64}$/)
  .nullable();

const units = z.number().int().nonnegative();

/**
 * What whoever retires a variant, or a whole family, was shown and accepted (FC 148 T1.4): the units
 * orders hold, those in every store and those travelling. Any other count by then refuses it.
 */
const confirmRetire = z.strictObject({
  reservedUnits: units,
  stockUnits: units,
  inTransitUnits: units,
});

/** Most disciplines a product belongs to (FC 114 T1.1 N). */
export const MAX_DISCIPLINES = 20;

/** Verdict on the disciplines of a product, one per effect of T1.1. */
type ProductDisciplinesVerdict =
  | 'PRODUCT_DISCIPLINES_ACCEPTED'
  | 'CAT_REFERENCE_INVALID'
  | 'CAT_VALIDATION_ERROR';

/**
 * T1.1 of FC 114 · ProductDisciplinesValidGate(N, U, P, A), mirrored by the Lean proof of the FC:
 * the list is accepted only when the four hold. A malformed list is a validation error; a well
 * formed one that names a discipline the store does not have is a reference error.
 *
 * @param inRange - N: it has from 1 to 20 disciplines.
 * @param unique - U: none is repeated.
 * @param primaryConsistent - P: the main discipline, when named, is one of them.
 * @param allActive - A: every one exists and is active.
 * @returns The effect of the row.
 */
export function validateProductDisciplines(
  inRange: boolean,
  unique: boolean,
  primaryConsistent: boolean,
  allActive: boolean
): ProductDisciplinesVerdict {
  if (!inRange || !unique || !primaryConsistent) return 'CAT_VALIDATION_ERROR';
  return allActive ? 'PRODUCT_DISCIPLINES_ACCEPTED' : 'CAT_REFERENCE_INVALID';
}

/**
 * The main discipline of a product when nobody names it (FC 114 T0.1), the same in the API and in
 * the form: the one it had while it is still chosen, else the first of its previous ones that is,
 * else the first of the list. The order of a list that still holds the main one never moves it.
 *
 * @param chosen - The disciplines chosen, at least one.
 * @param previous - The ones it had, the main one first; empty for a new product.
 */
export function reconcilePrimaryDiscipline(
  chosen: readonly string[],
  previous: readonly string[]
): string {
  return previous.find((slug) => chosen.includes(slug)) ?? chosen[0];
}

const disciplineSlug = productSlug(40);
/** Every discipline of a product (FC 114); which one is the main is told by `discipline`. */
const disciplineList = z.array(disciplineSlug).min(1).max(MAX_DISCIPLINES);

/** The editable fields of a product, all required on create. */
const fields = {
  nameEs: text(200),
  nameEn: text(200),
  descriptionEs: z.string().max(10_000),
  descriptionEn: z.string().max(10_000),
  priceMxnCents: positive,
  stock: quantity,
  discipline: disciplineSlug,
  brandId: z.number().int().positive().nullable(),
  shippingClass: productSlug(40),
  weightGrams: positive,
  lengthMm: positive,
  widthMm: positive,
  heightMm: positive,
  /** Whether the product may be returned (FC 073, K-80); a sold line keeps the value it sold with. */
  allowsReturn: z.boolean(),
};

/**
 * Where the home page features a product by hand (FC 144): one discipline or none, and its last day
 * in Mexico City. Absent, a product keeps what it has; which discipline is judged by the API.
 */
const featured = {
  featuredDiscipline: disciplineSlug.nullable().optional(),
  featuredUntil: z.iso.date().nullable().optional(),
};

const altText = z.string().trim().max(255).nullable().default(null);

/** The digest of another version of a photo, or null when it has none (FC 117 B1). */
const versionDigest = z.string().regex(SHA256_HEX).nullable().default(null);

/** Most photos a product's gallery holds (FC 049). */
export const MAX_GALLERY_PHOTOS = 5;

/**
 * A product's gallery, in order, the first one primary: from 1 to {@link MAX_GALLERY_PHOTOS}
 * photos, none twice (FC 049 T0.1). The same rule gates the creation and the replacement.
 */
const galleryImages = z
  .array(
    z.strictObject({
      sha256: z.string().regex(SHA256_HEX),
      /** The 300 px thumbnail (FC 117); null for a photo saved before it, or as small. */
      thumbSha256: versionDigest,
      /** The version of the viewer, up to 2000 px; null when the crop gave no more than `sha256`. */
      zoomSha256: versionDigest,
      altEs: altText,
      altEn: altText,
    })
  )
  .min(1)
  .max(MAX_GALLERY_PHOTOS)
  .refine(
    (images) =>
      new Set(images.map((image) => image.sha256)).size === images.length,
    'An image appears twice'
  );

const sku = z
  .string()
  .regex(/^[A-Z0-9][A-Z0-9-]{0,63}$/)
  .max(64);
// FC 128: `/v1/catalog/live` is a route of its own, so no product may be called that.
const pageSlug = productSlug(160).refine((slug) => slug !== 'live');

/** Body of `POST /v1/admin/catalog/products`; SKU and slug are fixed from then on. */
export const productCreate = z.strictObject({
  sku,
  slug: pageSlug,
  ...fields,
  // FC 114: one of the two is needed; a body with neither is refused by T1.1 (N).
  discipline: fields.discipline.optional(),
  disciplines: disciplineList.optional(),
  ...featured,
  brandId: fields.brandId.default(null),
  allowsReturn: fields.allowsReturn.default(true),
  productTypeId: productTypeId.default(null),
  facetValueIds: facetIds.default([]),
  facetEvidences: facetEvidences.default([]),
  barcode: barcode.default(null),
  images: galleryImages,
});

/** Body of `PATCH /v1/admin/catalog/products/:id`: any field, `isActive`, the facet list. */
export const productPatch = z.strictObject({
  ...Object.fromEntries(
    Object.entries(fields).map(([key, schema]) => [key, schema.optional()])
  ),
  disciplines: disciplineList.optional(),
  ...featured,
  isActive: z.boolean().optional(),
  productTypeId: productTypeId.optional(),
  facetValueIds: facetIds.optional(),
  facetEvidences: facetEvidences.optional(),
  barcode: barcode.optional(),
  confirmRetire: confirmRetire.optional(),
}) as z.ZodType<
  Partial<{ [K in keyof typeof fields]: z.infer<(typeof fields)[K]> }> & {
    disciplines?: string[];
    featuredDiscipline?: string | null;
    featuredUntil?: string | null;
    isActive?: boolean;
    productTypeId?: number | null;
    facetValueIds?: number[];
    facetEvidences?: { valueId: number; evidenceUrl: string | null }[];
    barcode?: string | null;
    confirmRetire?: z.infer<typeof confirmRetire>;
  }
>;

/** Body of `PATCH /v1/admin/catalog/products/:id/media`: the gallery, in order, first primary. */
export const galleryPatch = z.strictObject({ images: galleryImages });

/** Paging of the product list: 50 a page by default, 100 at most (the route sets the default). */
export const productListQuery = z.strictObject({
  ...cursorFields(100),
  ...searchFields,
  /** `true` leaves out the variants of a family, which the list of families already shows (FC 148). */
  loose: z.enum(['true', 'false']).optional(),
});

/** The gallery of a product, or of one color of a family, as the backoffice answers it. */
const galleryAnswer = z.array(
  z.object({
    sha256: z.string().regex(SHA256_HEX),
    /** FC 117: the other versions; an API from before them sends neither. */
    thumbSha256: z.string().regex(SHA256_HEX).nullable().optional(),
    zoomSha256: z.string().regex(SHA256_HEX).nullable().optional(),
    /** The largest version's side, for the notice of a small photo (FC 117 T2.2). */
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    altEs: z.string().nullable(),
    altEn: z.string().nullable(),
    sortOrder: z.number().int(),
    isPrimary: z.boolean(),
  })
);

/** A product as the backoffice answers it. */
export const adminProductSchema = z.object({
  id: z.number().int().positive(),
  sku: z.string(),
  slug: z.string(),
  nameEs: z.string(),
  nameEn: z.string(),
  descriptionEs: z.string(),
  descriptionEn: z.string(),
  priceMxnCents: z.number().int().positive(),
  stock: z.number().int().nonnegative(),
  reservedStock: z.number().int().nonnegative(),
  /** The main one, the one its address and its breadcrumbs name. */
  discipline: z.string(),
  /** Every one, the main first (FC 114); an API from before them sends none. */
  disciplines: z.array(z.string()).optional(),
  /** Where it is featured by hand and until which day (FC 144); an API from before sends neither. */
  featuredDiscipline: z.string().nullable().optional(),
  featuredUntil: z.string().nullable().optional(),
  brandId: z.number().int().positive().nullable(),
  shippingClass: z.string(),
  weightGrams: z.number().int().positive(),
  lengthMm: z.number().int().positive(),
  widthMm: z.number().int().positive(),
  heightMm: z.number().int().positive(),
  allowsReturn: z.boolean(),
  isActive: z.boolean(),
  isTest: z.boolean(),
  /** Its type, and the documents of its values (FC 147); an API from before sends neither. */
  productTypeId: z.number().int().positive().nullable().optional(),
  facetEvidences: z
    .array(
      z.object({
        valueId: z.number().int().positive(),
        evidenceUrl: z.string(),
      })
    )
    .optional(),
  facetValueIds: z.array(z.number().int().positive()),
  gallery: galleryAnswer,
  /** Its bar code and its family (FC 148); an API from before sends neither. */
  barcode: z.string().nullable().optional(),
  familyId: z.number().int().positive().nullable().optional(),
});

/** What T1.4 reads of one photo of a gallery being saved, its versions measured in `media_blobs`. */
interface GalleryItemFacts {
  /** E: every digest it names is a stored blob. */
  stored: boolean;
  /**
   * Whether it is new to the gallery: not active in it before, or active with versions (so none
   * may be taken away). A photo from before FC 117, active and sent again without versions, is not.
   */
  isNew: boolean;
  /** Side of the photo of the page (`sha256`). */
  mainSide: number;
  /** Side of the thumbnail, or null without one. */
  thumbSide: number | null;
  /** Side of the version of the viewer, or null without one. */
  zoomSide: number | null;
}

/** Outcome of T1.4, in the order of its table. */
type GalleryVariantsVerdict =
  | 'GALLERY_VARIANTS_ACCEPTED'
  | 'CAT_REFERENCE_INVALID'
  | 'CAT_MEDIA_VARIANTS_REQUIRED'
  | 'CAT_VALIDATION_ERROR';

/**
 * FC 117 T1.4 · GalleryVariantsGate(E, V, O): GalleryVariantsAccepted ⟺ E ∧ V ∧ O, read in that
 * order. E, every digest is stored (`CAT_REFERENCE_INVALID`); V, a new photo is at most
 * {@link MEDIA_DISPLAY_SIDE} and has its thumbnail when larger than {@link MEDIA_THUMB_SIDE}
 * (`CAT_MEDIA_VARIANTS_REQUIRED`), so the store never serves a large file where a small one is
 * shown; O, a thumbnail is at most {@link MEDIA_THUMB_SIDE} and no larger than the photo, and the
 * version of the viewer is no smaller than the photo and at most {@link MEDIA_MAX_SIDE}
 * (`CAT_VALIDATION_ERROR`).
 *
 * @param facts - E, and what V and O read.
 * @returns The verdict of the photo.
 */
export function judgeGalleryItemVariants(
  facts: GalleryItemFacts
): GalleryVariantsVerdict {
  const { stored, isNew, mainSide, thumbSide, zoomSide } = facts;
  if (!stored) return 'CAT_REFERENCE_INVALID';
  const withVersions =
    mainSide <= MEDIA_DISPLAY_SIDE &&
    (mainSide <= MEDIA_THUMB_SIDE || thumbSide !== null);
  if (isNew && !withVersions) return 'CAT_MEDIA_VARIANTS_REQUIRED';
  const thumbFits =
    thumbSide === null ||
    (thumbSide <= MEDIA_THUMB_SIDE && thumbSide <= mainSide);
  const zoomFits =
    zoomSide === null || (zoomSide >= mainSide && zoomSide <= MEDIA_MAX_SIDE);
  return thumbFits && zoomFits
    ? 'GALLERY_VARIANTS_ACCEPTED'
    : 'CAT_VALIDATION_ERROR';
}

/** One page of the product list, by Spanish name, continued by cursor (FC 084). */
export const adminProductPageSchema = cursorPage(adminProductSchema);

/* ---------- families (FC 148) ---------- */

/** Most properties the variants of a family differ by. */
const MAX_FAMILY_AXES = 2;

/** No two of a list give the same answer. */
const unique =
  <T>(keyOf: (one: T) => unknown) =>
  (list: readonly T[]) =>
    new Set(list.map(keyOf)).size === list.length;

/** What the variants of a family differ by, in order; one of them at most decides the photos. */
const familyAxes = z
  .array(
    z.strictObject({
      groupId: z.number().int().positive(),
      isVisual: z.boolean().default(false),
    })
  )
  .min(1)
  .max(MAX_FAMILY_AXES)
  .refine(
    unique((axis: { groupId: number }) => axis.groupId),
    'An axis appears twice'
  )
  .refine(
    (axes) => axes.filter((axis) => axis.isVisual).length <= 1,
    'Only one axis decides the photos'
  );

/** Photos of a family: 1 to 5 of each value of its visual axis, or of the whole family (null). */
const familyGalleries = z
  .array(
    z.strictObject({
      valueId: z.number().int().positive().nullable(),
      images: galleryImages,
    })
  )
  .max(MAX_FAMILY_VARIANTS)
  .refine(
    unique((one: { valueId: number | null }) => one.valueId),
    'A value has two galleries'
  );

/** A variant about to be born: what is its own, and its value of each axis. */
const familyVariants = z
  .array(
    z.strictObject({
      sku,
      slug: pageSlug,
      axisValueIds: z
        .array(z.number().int().positive())
        .min(1)
        .max(MAX_FAMILY_AXES),
      priceMxnCents: fields.priceMxnCents,
      weightGrams: fields.weightGrams,
      lengthMm: fields.lengthMm,
      widthMm: fields.widthMm,
      heightMm: fields.heightMm,
      barcode: barcode.default(null),
      stock: quantity.default(0),
    })
  )
  .min(1)
  .max(MAX_FAMILY_VARIANTS);

/** What a family decides for all its variants, in a family that is born. */
const familyShared = {
  slug: pageSlug,
  productTypeId: z.number().int().positive(),
  axes: familyAxes,
  nameEs: fields.nameEs,
  nameEn: fields.nameEn,
  descriptionEs: fields.descriptionEs,
  descriptionEn: fields.descriptionEn,
  discipline: fields.discipline.optional(),
  disciplines: disciplineList.optional(),
  ...featured,
  brandId: fields.brandId.default(null),
  shippingClass: fields.shippingClass,
  allowsReturn: fields.allowsReturn.default(true),
};

/** Body of `POST /v1/admin/catalog/families`: slug, type and axes are fixed from then on. */
export const familyCreate = z.strictObject({
  ...familyShared,
  facetValueIds: facetIds.default([]),
  facetEvidences: facetEvidences.default([]),
  galleries: familyGalleries,
  variants: familyVariants,
});

/** Body of `PATCH /v1/admin/catalog/families/:id`; a gallery replaces the one of its value. */
export const familyPatch = z.strictObject({
  nameEs: fields.nameEs.optional(),
  nameEn: fields.nameEn.optional(),
  descriptionEs: fields.descriptionEs.optional(),
  descriptionEn: fields.descriptionEn.optional(),
  discipline: fields.discipline.optional(),
  disciplines: disciplineList.optional(),
  ...featured,
  brandId: fields.brandId.optional(),
  shippingClass: fields.shippingClass.optional(),
  allowsReturn: fields.allowsReturn.optional(),
  facetValueIds: facetIds.optional(),
  facetEvidences: facetEvidences.optional(),
  galleries: familyGalleries.optional(),
  isActive: z.boolean().optional(),
  confirmRetire: confirmRetire.optional(),
});

/** Body of `POST /v1/admin/catalog/families/:id/variants`. */
export const familyVariantsCreate = z.strictObject({
  variants: familyVariants,
  galleries: familyGalleries.default([]),
});

/**
 * Body of `POST /v1/admin/catalog/families/merge`: loose products join an existing family or a new
 * one. The values are asked for when the products do not describe themselves alike.
 */
export const familyMerge = z
  .strictObject({
    familyId: z.number().int().positive().optional(),
    family: z.strictObject(familyShared).optional(),
    productIds: z
      .array(z.number().int().positive())
      .min(1)
      .max(MAX_FAMILY_VARIANTS)
      .refine(
        unique((id: number) => id),
        'A product appears twice'
      ),
    facetValueIds: facetIds.optional(),
    facetEvidences: facetEvidences.optional(),
    galleries: familyGalleries.default([]),
  })
  .refine(
    (body) => (body.familyId === undefined) !== (body.family === undefined),
    'Either a family or a new one'
  );

/** Paging of the families: 20 a page by default, 50 at most (the route sets the default). */
export const familyListQuery = z.strictObject({
  ...cursorFields(50),
  ...searchFields,
});

/** A family as the backoffice answers it, with its variants. */
export const adminFamilySchema = z.object({
  id: z.number().int().positive(),
  slug: z.string(),
  productTypeId: z.number().int().positive(),
  axes: z.array(
    z.object({ groupId: z.number().int().positive(), isVisual: z.boolean() })
  ),
  nameEs: z.string(),
  nameEn: z.string(),
  descriptionEs: z.string(),
  descriptionEn: z.string(),
  discipline: z.string(),
  disciplines: z.array(z.string()),
  featuredDiscipline: z.string().nullable(),
  featuredUntil: z.string().nullable(),
  brandId: z.number().int().positive().nullable(),
  shippingClass: z.string(),
  allowsReturn: z.boolean(),
  isActive: z.boolean(),
  facetValueIds: z.array(z.number().int().positive()),
  facetEvidences: z.array(
    z.object({
      valueId: z.number().int().positive(),
      evidenceUrl: z.string(),
    })
  ),
  galleries: z.array(
    z.object({
      valueId: z.number().int().positive().nullable(),
      images: galleryAnswer,
    })
  ),
  variants: z.array(
    z.object({
      id: z.number().int().positive(),
      sku: z.string(),
      slug: z.string(),
      nameEs: z.string(),
      nameEn: z.string(),
      /** Its value of each axis, in the order of the axes. */
      axisValueIds: z.array(z.number().int().positive()),
      priceMxnCents: z.number().int().positive(),
      weightGrams: z.number().int().positive(),
      lengthMm: z.number().int().positive(),
      widthMm: z.number().int().positive(),
      heightMm: z.number().int().positive(),
      barcode: z.string().nullable(),
      /** Units of the web warehouse, and how many of them an order holds. */
      stock: units,
      reservedStock: units,
      isActive: z.boolean(),
    })
  ),
});

/** A family after a merge, with the redirects the next publication writes, in both languages. */
export const mergedFamilySchema = adminFamilySchema.extend({
  redirects: z.array(
    z.object({
      locale: z.enum(['es-MX', 'en']),
      from: z.string(),
      to: z.string(),
    })
  ),
});

/** One page of the families, by Spanish name, continued by cursor. */
export const adminFamilyPageSchema = cursorPage(adminFamilySchema);

/* ---------- publishing ---------- */

/** Answer of an accepted publication: what GitHub was asked to run, and when. */
export const publishRequestedSchema = z.object({
  code: z.literal('CAT_PUBLISH_REQUESTED'),
  workflow: z.literal('deploy.yml'),
  ref: z.literal('main'),
  requestedAt: z.iso.datetime(),
});

/**
 * Answer of `GET /v1/admin/catalog/publish/status` (FC 116 T2.2): the real state of the
 * publication, worked out by the server and the same for everyone.
 */
export const publishStatusSchema = z.object({
  /**
   * `clean`, the store shows everything; `pending`, saved changes wait; `publishing`, a run is
   * under way or GitHub may still retry it; `failed`, it ended without publishing; `unavailable`,
   * GitHub could not be asked.
   */
  state: z.enum(['clean', 'pending', 'publishing', 'failed', 'unavailable']),
  /** Changes not published yet; while publishing, only those the publication does not carry. */
  pendingCount: z.number().int().min(0),
  oldestPendingAt: z.iso.datetime().nullable(),
  /** The oldest unpublished change was saved a day ago or more. */
  staleReminder: z.boolean(),
  lastPublishedAt: z.iso.datetime().nullable(),
  activeStartedAt: z.iso.datetime().nullable(),
  lastFailureAt: z.iso.datetime().nullable(),
  failureReason: z
    .enum([
      'PUBLISH_FAILURE_FINAL_SCOPE',
      'PUBLISH_FAILURE_RETRIES_EXHAUSTED',
      'PUBLISH_FAILURE_NON_NETWORK',
      'PUBLISH_FAILURE_RETRY_DECLINED',
      'github_unreachable',
    ])
    .nullable(),
  /** The store is online, but the check of speed and SEO after it failed. */
  postPublishWarning: z.boolean(),
});

/** The state of the publication, as the API answers it. */
export type PublishStatus = z.infer<typeof publishStatusSchema>;
