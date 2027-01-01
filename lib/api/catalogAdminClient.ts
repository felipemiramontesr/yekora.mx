/**
 * Catalog console client (FC 029 F3): what `/cuenta/catalogo` asks `/v1/admin/catalog/*`.
 *
 * Every request carries credentials (the session cookie), and every write a fresh
 * `Idempotency-Key`, so a double click or a retried request never applies twice (ADR 0014).
 * Answers are checked against the same schemas the API uses (lib/catalog/adminTypes.ts). Like
 * the other clients it never throws: offline, a timeout, an answer outside the contract or a
 * refusal become a typed reason, the refusal by its machine code (the problem's `detail`).
 *
 * @module
 */
import { z } from 'zod';
import {
  adminFamilyPageSchema,
  adminFamilySchema,
  adminProductPageSchema,
  adminProductSchema,
  type brandCreate,
  type brandPatch,
  brandSchema,
  type facetGroupCreate,
  type facetGroupPatch,
  facetGroupSchema,
  type facetValueCreate,
  type facetValuePatch,
  facetValueSchema,
  type familyCreate,
  type familyMerge,
  type familyPatch,
  type familyVariantsCreate,
  type galleryPatch,
  mediaUploadedSchema,
  mergedFamilySchema,
  type productCreate,
  type productPatch,
  type productTypeCreate,
  type productTypePatch,
  productTypeSchema,
  publishRequestedSchema,
  publishStatusSchema,
  SAFE_IMAGE_TYPES,
} from '@/lib/catalog/adminTypes';
import {
  SUPPLIER_THUMBNAIL_WIDTH,
  supplierPhotosResponseSchema,
} from '@/lib/catalog/supplierMediaTypes';
import { sessionRequest, type TransportFailure } from './http';

export type { PublishStatus } from '@/lib/catalog/adminTypes';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals of the catalog the console explains by name. */
const CODES = [
  'CAT_VALIDATION_ERROR',
  'CAT_CONFLICT',
  'CAT_NOT_FOUND',
  'CAT_FORBIDDEN',
  'CAT_REFERENCE_INVALID',
  'CAT_MEDIA_VARIANTS_REQUIRED',
  'CAT_DOC_GROUP_CANNOT_BE_REQUIRED',
  'CAT_DOC_GROUP_CANNOT_BE_VARIANT',
  'CAT_VARIANT_AXIS_SINGLE_VALUE',
  'CAT_REQUIRED_ATTRIBUTE_MISSING',
  'CAT_DOCUMENT_EVIDENCE_REQUIRED',
  'CAT_FACET_GROUP_MULTI_VALUE',
  'CAT_FAMILY_MANAGED_FIELD',
  'CAT_FAMILY_INACTIVE',
  'CAT_FAMILY_MEMBER_REJECTED',
  'CAT_FAMILY_GALLERY_REQUIRED',
  'CAT_FAMILY_DESCRIPTION_DIFFERS',
  'CAT_COMPOSITE_NAME_TOO_LONG',
  'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED',
  'CAT_FACET_GROUP_IN_FAMILY_AXIS',
  'CAT_FACET_VALUE_IN_FAMILY_AXIS',
  'CAT_BARCODE_CONFLICT',
  'MEDIA_UNSAFE_TYPE',
  'MEDIA_SIZE_EXCEEDED',
  'MEDIA_DIMENSIONS_INVALID',
  'MEDIA_SUPPLIER_URL_INVALID',
  'MEDIA_SUPPLIER_HOST_FORBIDDEN',
  'MEDIA_SUPPLIER_TOO_LARGE',
  'MEDIA_SUPPLIER_FETCH_FAILED',
  'CAT_PUBLISH_UNAVAILABLE',
  'CAT_PUBLISH_FAILED',
  'SESSION_INVALID_OR_EXPIRED',
] as const;

/** Why a request gave no usable answer. */
export type CatalogFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** The units someone counts on, which retiring a variant or a family asks to accept (FC 148 T1.4). */
const retireCountsSchema = z.object({
  reservedUnits: z.number().int().min(0),
  stockUnits: z.number().int().min(0),
  inTransitUnits: z.number().int().min(0),
});

/** What {@link retireCountsSchema} reads. */
export type RetireCounts = z.infer<typeof retireCountsSchema>;

/** The variant a refusal names: why it cannot be one, or the language its name is too long in. */
const refusedVariantSchema = z.object({
  sku: z.string(),
  reason: z.enum(['type', 'return', 'axis', 'key']).optional(),
  locale: z.enum(['es-MX', 'en']).optional(),
});

/** What {@link refusedVariantSchema} reads. */
type RefusedVariant = z.infer<typeof refusedVariantSchema>;

/** Why a write or a read of the catalog was refused, with what the refusal counts or names. */
export interface CatalogRefusal {
  ok: false;
  reason: CatalogFailure;
  /** How many products to correct first, when the refusal says it (FC 147). */
  productCount?: number;
  /** The units to accept before retiring (FC 148 T1.4). */
  counts?: RetireCounts;
  /** The variant that cannot be saved (FC 148). */
  variant?: RefusedVariant;
}

/** An answer of the API, or why there is none. */
type CatalogResult<T> = { ok: true; data: T } | CatalogRefusal;

/** The refusal of an answer, by its machine code or its status. */
function refusal(status: number, body: unknown): CatalogFailure {
  if (status === 429) return 'rate_limited';
  const detail = (body as { detail?: unknown } | undefined)?.detail;
  return CODES.find((code) => code === detail) ?? 'unknown';
}

/** What a refusal may count: one product or more. Anything else is as if it said nothing. */
const countedSchema = z.object({ productCount: z.number().int().min(1) });

/** What a refusal says besides its code; what it does not say whole is left out. */
function factsOf(
  answer: unknown
): Pick<CatalogRefusal, 'productCount' | 'counts' | 'variant'> {
  const counts = retireCountsSchema.safeParse(answer).data;
  const variant = refusedVariantSchema.safeParse(answer).data;
  return {
    ...countedSchema.safeParse(answer).data,
    ...(counts && { counts }),
    ...(variant && { variant }),
  };
}

/** One request with the session cookie; a write carries a new Idempotency-Key. */
async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  method: 'GET' | 'POST' | 'PATCH',
  body: object | undefined,
  fetchImpl: typeof fetch
): Promise<CatalogResult<T>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET') headers['Idempotency-Key'] = crypto.randomUUID();
  if (body) headers['Content-Type'] = 'application/json';
  let facts: ReturnType<typeof factsOf> = {};
  const result = await sessionRequest(
    fetchImpl,
    path,
    { method, headers, body },
    TIMEOUT_MS,
    schema,
    (status, answer) => {
      facts = factsOf(answer);
      return refusal(status, answer);
    }
  );
  return result.ok ? result : { ...result, ...facts };
}

/** A brand as the console shows it. */
export type Brand = z.infer<typeof brandSchema>;

/** A facet group with its values, as the console shows it. */
export type FacetGroup = z.infer<typeof facetGroupSchema>;

/** A product type with the properties it asks for (FC 147). */
export type ProductType = z.infer<typeof productTypeSchema>;

/** A product as the console shows it. */
export type AdminProduct = z.infer<typeof adminProductSchema>;

/** A family of products with its variants, as the console shows it (FC 148). */
export type AdminFamily = z.infer<typeof adminFamilySchema>;

/** One page of the list of families. */
export type FamilyPage = z.infer<typeof adminFamilyPageSchema>;

/** One page of the product list. */
export type ProductPage = z.infer<typeof adminProductPageSchema>;

/**
 * Every brand, active or retired.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The brands, or why there are none.
 */
export function listBrands(fetchImpl: typeof fetch = fetch) {
  return request(
    '/v1/admin/catalog/brands',
    z.array(brandSchema),
    'GET',
    undefined,
    fetchImpl
  );
}

/**
 * Creates a brand.
 *
 * @param input - Slug, name and optional https website.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The new brand, or why it was refused.
 */
export function createBrand(
  input: z.input<typeof brandCreate>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    '/v1/admin/catalog/brands',
    brandSchema,
    'POST',
    input,
    fetchImpl
  );
}

/**
 * Edits, retires (`isActive: false`) or reactivates a brand.
 *
 * @param id - The brand.
 * @param patch - The fields to change.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The brand after the change, or why it was refused.
 */
export function updateBrand(
  id: number,
  patch: z.input<typeof brandPatch>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    `/v1/admin/catalog/brands/${id}`,
    brandSchema,
    'PATCH',
    patch,
    fetchImpl
  );
}

/**
 * Every facet group with its values, active or retired.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The groups, or why there are none.
 */
export function listFacets(fetchImpl: typeof fetch = fetch) {
  return request(
    '/v1/admin/catalog/facets',
    z.array(facetGroupSchema),
    'GET',
    undefined,
    fetchImpl
  );
}

/**
 * Creates a facet group.
 *
 * @param input - Code, names in both languages, flags and order.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The new group, or why it was refused.
 */
export function createFacetGroup(
  input: z.input<typeof facetGroupCreate>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    '/v1/admin/catalog/facet-groups',
    facetGroupSchema,
    'POST',
    input,
    fetchImpl
  );
}

/**
 * Edits, retires (`isActive: false`) or reactivates a facet group.
 *
 * @param id - The group.
 * @param patch - The fields to change.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The group after the change, or why it was refused.
 */
export function updateFacetGroup(
  id: number,
  patch: z.input<typeof facetGroupPatch>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    `/v1/admin/catalog/facet-groups/${id}`,
    facetGroupSchema,
    'PATCH',
    patch,
    fetchImpl
  );
}

/**
 * Adds a value to a facet group.
 *
 * @param groupId - The group.
 * @param input - Code, labels in both languages and order.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The new value, or why it was refused.
 */
export function createFacetValue(
  groupId: number,
  input: z.input<typeof facetValueCreate>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    `/v1/admin/catalog/facet-groups/${groupId}/values`,
    facetValueSchema,
    'POST',
    input,
    fetchImpl
  );
}

/**
 * Relabels, reorders, retires (`isActive: false`) or reactivates a facet value.
 *
 * @param id - The value.
 * @param patch - The fields to change.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The value after the change, or why it was refused.
 */
export function updateFacetValue(
  id: number,
  patch: z.input<typeof facetValuePatch>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    `/v1/admin/catalog/facet-values/${id}`,
    facetValueSchema,
    'PATCH',
    patch,
    fetchImpl
  );
}

/**
 * Every product type, active or retired, with the properties it asks for (FC 147).
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The types, or why there are none.
 */
export function listProductTypes(fetchImpl: typeof fetch = fetch) {
  return request(
    '/v1/admin/catalog/product-types',
    z.array(productTypeSchema),
    'GET',
    undefined,
    fetchImpl
  );
}

/**
 * Creates a product type; its slug is fixed from then on.
 *
 * @param input - Slug, names in both languages, order and the properties it asks for.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The new type, or why it was refused.
 */
export function createProductType(
  input: z.input<typeof productTypeCreate>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    '/v1/admin/catalog/product-types',
    productTypeSchema,
    'POST',
    input,
    fetchImpl
  );
}

/**
 * Edits, retires (`isActive: false`) or reactivates a product type.
 *
 * @param id - The type.
 * @param patch - The fields to change; a list of properties replaces its own.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The type after the change, or why it was refused.
 */
export function updateProductType(
  id: number,
  patch: z.input<typeof productTypePatch>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    `/v1/admin/catalog/product-types/${id}`,
    productTypeSchema,
    'PATCH',
    patch,
    fetchImpl
  );
}

/**
 * One page of products, active or retired, by name; with words, only those that hold them
 * (FC 105 F2).
 *
 * @param query - Where the previous page ended, the search with the language of its words, and
 *   whether to leave out the variants of a family (FC 148).
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listProducts(
  query: { cursor?: string; q?: string; lang?: string; loose?: boolean } = {},
  fetchImpl: typeof fetch = fetch
) {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.q) {
    params.set('q', query.q);
    if (query.lang) params.set('lang', query.lang);
  }
  if (query.loose) params.set('loose', 'true');
  const text = params.toString();
  const search = text === '' ? '' : `?${text}`;
  return request(
    `/v1/admin/catalog/products${search}`,
    adminProductPageSchema,
    'GET',
    undefined,
    fetchImpl
  );
}

/**
 * Creates a product; its SKU and slug are fixed from then on.
 *
 * @param input - SKU, slug and every editable field.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The new product, or why it was refused.
 */
export function createProduct(
  input: z.input<typeof productCreate>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    '/v1/admin/catalog/products',
    adminProductSchema,
    'POST',
    input,
    fetchImpl
  );
}

/**
 * Edits, retires (`isActive: false`) or reactivates a product.
 *
 * @param id - The product.
 * @param patch - The fields to change.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The product after the change, or why it was refused.
 */
export function updateProduct(
  id: number,
  patch: z.infer<typeof productPatch>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    `/v1/admin/catalog/products/${id}`,
    adminProductSchema,
    'PATCH',
    patch,
    fetchImpl
  );
}

/**
 * Replaces the gallery of a product, in order; the first image is the primary one.
 *
 * @param id - The product.
 * @param gallery - The digests of already uploaded images and their alt texts.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The product with its new gallery, or why it was refused.
 */
export function replaceGallery(
  id: number,
  gallery: z.input<typeof galleryPatch>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    `/v1/admin/catalog/products/${id}/media`,
    adminProductSchema,
    'PATCH',
    gallery,
    fetchImpl
  );
}

/**
 * One page of families, active or retired, by name; with words, only those that hold them or whose
 * variants have that SKU or bar code (FC 148).
 *
 * @param query - Where the previous page ended, and the search.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listFamilies(
  query: { cursor?: string; q?: string } = {},
  fetchImpl: typeof fetch = fetch
) {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.q) params.set('q', query.q);
  const text = params.toString();
  const search = text === '' ? '' : `?${text}`;
  return request(
    `/v1/admin/catalog/families${search}`,
    adminFamilyPageSchema,
    'GET',
    undefined,
    fetchImpl
  );
}

/**
 * Creates a family with all its variants, or nothing at all (FC 148 T2.5).
 *
 * @param input - What the variants share, their photos and each one of them.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The new family, or why it was refused.
 */
export function createFamily(
  input: z.input<typeof familyCreate>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    '/v1/admin/catalog/families',
    adminFamilySchema,
    'POST',
    input,
    fetchImpl
  );
}

/**
 * Edits, retires (`isActive: false`) or reactivates a family.
 *
 * @param id - The family.
 * @param patch - The fields to change; a gallery replaces the one of its value.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The family after the change, or why it was refused.
 */
export function updateFamily(
  id: number,
  patch: z.input<typeof familyPatch>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    `/v1/admin/catalog/families/${id}`,
    adminFamilySchema,
    'PATCH',
    patch,
    fetchImpl
  );
}

/**
 * Gives a family more variants, all or nothing.
 *
 * @param id - The family.
 * @param input - The new variants, and the photos of the values it had none of.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The family with them, or why they were refused.
 */
export function addFamilyVariants(
  id: number,
  input: z.input<typeof familyVariantsCreate>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    `/v1/admin/catalog/families/${id}/variants`,
    adminFamilySchema,
    'POST',
    input,
    fetchImpl
  );
}

/**
 * Joins loose products into a family, new or not (FC 148 D5).
 *
 * @param input - The family, the products and the photos.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The family, or why they could not be joined.
 */
export function mergeIntoFamily(
  input: z.input<typeof familyMerge>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    '/v1/admin/catalog/families/merge',
    mergedFamilySchema,
    'POST',
    input,
    fetchImpl
  );
}

/**
 * Uploads one cropped image as its raw bytes (T1.2): WebP, JPEG or PNG, at most 2 MB, 1200, 600
 * or 300 px wide. The API stores it once per digest and answers with that digest.
 *
 * @param image - The cropped image, whose type is sent as the Content-Type.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns What the API stored, or why it was refused.
 */
export function uploadMedia(image: Blob, fetchImpl: typeof fetch = fetch) {
  return sessionRequest(
    fetchImpl,
    '/v1/admin/catalog/media',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': image.type,
        'Idempotency-Key': crypto.randomUUID(),
      },
      raw: image,
    },
    TIMEOUT_MS,
    mediaUploadedSchema,
    refusal
  );
}

/**
 * The photos a link offers (FC 115): the link itself when it is an image, or those of a Shopify
 * product. The API reads the link; the browser never asks another site for anything.
 *
 * @param url - What the administrator pasted.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns One to ten photos, or why there are none.
 */
export function listSupplierPhotos(
  url: string,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    '/v1/admin/catalog/media/supplier-photos',
    supplierPhotosResponseSchema,
    'POST',
    { url },
    fetchImpl
  );
}

/** A photo as the session transport sees it: only its type, since its bytes are not JSON. */
const supplierImageSchema = z.object({ type: z.enum(SAFE_IMAGE_TYPES) });

/**
 * Brings one photo of a supplier through the API (FC 115), to crop it. The bytes of a 200 are
 * kept aside and the shared transport reads their type, so the timeout, the refusals and the
 * notice of an expired session are the same as in every other request.
 *
 * @param url - The address of the photo, as {@link listSupplierPhotos} gave it.
 * @param thumbnail - Asks for the small version, where the supplier's server can make one.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The photo, or why it could not be brought.
 */
export async function fetchSupplierMedia(
  url: string,
  thumbnail = false,
  fetchImpl: typeof fetch = fetch
): Promise<CatalogResult<Blob>> {
  let photo = new Blob();
  const result = await request(
    '/v1/admin/catalog/media/fetch-supplier',
    supplierImageSchema,
    'POST',
    { url, ...(thumbnail && { width: SUPPLIER_THUMBNAIL_WIDTH }) },
    async (input, init) => {
      const answer = await fetchImpl(input, init);
      if (!answer.ok) return answer;
      photo = await answer.blob();
      return Response.json({ type: photo.type });
    }
  );
  return result.ok ? { ok: true, data: photo } : result;
}

/**
 * Reads the real state of the publication (FC 116 T2.2), the same for every session.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The state, or why it could not be read.
 */
export function getPublishStatus(fetchImpl: typeof fetch = fetch) {
  return request(
    '/v1/admin/catalog/publish/status',
    publishStatusSchema,
    'GET',
    undefined,
    fetchImpl
  );
}

/**
 * Asks the API to rebuild the store with the current catalog (T2.5).
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns When the publication was requested, or why it was refused.
 */
export function publishCatalog(fetchImpl: typeof fetch = fetch) {
  return request(
    '/v1/admin/catalog/publish',
    publishRequestedSchema,
    'POST',
    undefined,
    fetchImpl
  );
}
