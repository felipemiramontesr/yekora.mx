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
  values: z.array(facetValueSchema),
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

const altText = z.string().trim().max(255).nullable().default(null);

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

/** Body of `POST /v1/admin/catalog/products`; SKU and slug are fixed from then on. */
export const productCreate = z.strictObject({
  sku: z
    .string()
    .regex(/^[A-Z0-9][A-Z0-9-]{0,63}$/)
    .max(64),
  slug: productSlug(160),
  ...fields,
  // FC 114: one of the two is needed; a body with neither is refused by T1.1 (N).
  discipline: fields.discipline.optional(),
  disciplines: disciplineList.optional(),
  brandId: fields.brandId.default(null),
  allowsReturn: fields.allowsReturn.default(true),
  facetValueIds: facetIds.default([]),
  images: galleryImages,
});

/** Body of `PATCH /v1/admin/catalog/products/:id`: any field, `isActive`, the facet list. */
export const productPatch = z.strictObject({
  ...Object.fromEntries(
    Object.entries(fields).map(([key, schema]) => [key, schema.optional()])
  ),
  disciplines: disciplineList.optional(),
  isActive: z.boolean().optional(),
  facetValueIds: facetIds.optional(),
}) as z.ZodType<
  Partial<{ [K in keyof typeof fields]: z.infer<(typeof fields)[K]> }> & {
    disciplines?: string[];
    isActive?: boolean;
    facetValueIds?: number[];
  }
>;

/** Body of `PATCH /v1/admin/catalog/products/:id/media`: the gallery, in order, first primary. */
export const galleryPatch = z.strictObject({ images: galleryImages });

/** Paging of the product list: 50 a page by default, 100 at most (the route sets the default). */
export const productListQuery = z.strictObject({
  ...cursorFields(100),
  ...searchFields,
});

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
  brandId: z.number().int().positive().nullable(),
  shippingClass: z.string(),
  weightGrams: z.number().int().positive(),
  lengthMm: z.number().int().positive(),
  widthMm: z.number().int().positive(),
  heightMm: z.number().int().positive(),
  allowsReturn: z.boolean(),
  isActive: z.boolean(),
  isTest: z.boolean(),
  facetValueIds: z.array(z.number().int().positive()),
  gallery: z.array(
    z.object({
      sha256: z.string().regex(SHA256_HEX),
      altEs: z.string().nullable(),
      altEn: z.string().nullable(),
      sortOrder: z.number().int(),
      isPrimary: z.boolean(),
    })
  ),
});

/** One page of the product list, by Spanish name, continued by cursor (FC 084). */
export const adminProductPageSchema = cursorPage(adminProductSchema);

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
