/**
 * Catalog routes (FC 008): `GET /v1/catalog` and `GET /v1/catalog/:slug`, and
 * `GET /v1/catalog/live` (FC 128), what the static site asks when a page loads.
 *
 * Input is validated with Zod before any query (slugs, sort keys, language, paging). Output
 * carries one language, the price in MXN cents, the USD reference derived from the current FIX
 * (null when there is none) and the FIX it used, so the site can say which rate it shows.
 * An empty catalog is a normal answer (production starts empty until K-07).
 *
 * @module
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { mexicoDateOf } from '../../../../lib/account/mexicoTime';
import type { LiveCatalog } from '../../../../lib/catalog/liveCatalog';
import { languageSchema } from '../lib/language';
import { usdCents } from '../lib/money';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import { roundReviewAverage } from '../lib/reviewGates';
import {
  availabilityOf,
  findProduct,
  findProductMedia,
  findProductDisciplines,
  findProductProperties,
  listLiveCatalog,
  type LiveRow,
  type PropertyRow,
  listProducts,
  SORTS,
  type DisciplineRow,
  type ProductRow,
} from '../services/catalog';
import type { Db } from '../services/db';
import {
  liveCacheControl,
  type LiveCatalogCache,
} from '../services/liveCatalogCache';
import { productReviewBlock } from '../services/reviews';
import type { CurrentRate } from '../services/exchangeRate';

const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(160);

/** Query of `GET /v1/catalog`; also the request of the API contract (contract.ts). */
export const catalogListQuery = z.object({
  discipline: slug.max(40).optional(),
  sort: z.enum(SORTS).default('name'),
  lang: languageSchema,
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(48).default(24),
});

/** Path parameters of `GET /v1/catalog/:slug`. */
export const catalogItemParams = z.object({ slug });

/** Query of `GET /v1/catalog/live`: one product, or all of them. */
export const catalogLiveQuery = z.object({ slug: slug.optional() });

/** Dependencies of the catalog routes. */
export interface CatalogDeps {
  /** Database port. */
  db: Db;
  /** Current FIX (cached), or null when none is stored. */
  rate: () => Promise<CurrentRate | null>;
  /** Clock: a product stops being featured when its last day ends in Mexico City (FC 144). */
  now: () => Date;
}

/** The properties of a product as the API returns them, in one language (FC 048 T0.2). */
function presentProperties(
  rows: readonly PropertyRow[],
  language: 'es-MX' | 'en'
) {
  const english = language === 'en';
  return rows.map((row) => ({
    groupCode: row.group_code,
    groupName: english ? row.group_name_en : row.group_name_es,
    valueCode: row.value_code,
    valueName: english ? row.value_en : row.value_es,
    isFilterable: Number(row.is_filterable) === 1,
    role: row.role,
    isOrdered: Number(row.is_ordered) === 1,
  }));
}

/**
 * The price of a product as the store shows it (FC 085): what the buyer pays now and, while an
 * offer is in force, the regular price it lowers and when it ends.
 */
function priceOf(
  row: Pick<
    ProductRow,
    'price_mxn_cents' | 'effective_price_mxn_cents' | 'promo_ends_at'
  >,
  fix: number | null
) {
  const price = Number(row.effective_price_mxn_cents);
  const regular = Number(row.price_mxn_cents);
  const onOffer = price < regular && row.promo_ends_at !== null;
  return {
    priceMxnCents: price,
    priceUsdCents: usdCents(price, fix),
    regularPriceMxnCents: onOffer ? regular : null,
    promoEndsAt: onOffer
      ? new Date(row.promo_ends_at as Date).toISOString()
      : null,
  };
}

/**
 * Every discipline of a product, in one language (FC 114): the main one first, from the product
 * itself, then the other linked ones, none twice.
 */
function disciplinesOf(
  row: ProductRow,
  linked: readonly DisciplineRow[],
  english: boolean
) {
  const all = [
    {
      slug: row.discipline,
      name_es: row.discipline_name_es,
      name_en: row.discipline_name_en,
    },
    ...linked.filter(({ slug }) => slug !== row.discipline),
  ];
  return {
    disciplines: all.map(({ slug }) => slug),
    disciplineNames: all.map((one) => (english ? one.name_en : one.name_es)),
  };
}

/**
 * The family of a product and what tells it apart there, in one language (FC 148); nothing for a
 * loose product, whose answer stays as it was.
 */
function familyOf(
  row: ProductRow,
  properties: readonly PropertyRow[],
  language: 'es-MX' | 'en'
) {
  if (!row.family_slug) return {};
  const axes = properties
    .filter((one) => one.axis_order !== null)
    .sort((a, b) => Number(a.axis_order) - Number(b.axis_order));
  return {
    familySlug: row.family_slug,
    // The names come with the slug, in the same row.
    familyName: (language === 'en'
      ? row.family_name_en
      : row.family_name_es) as string,
    variantValues: presentProperties(axes, language).map(
      ({ groupCode, groupName, valueCode, valueName }) => ({
        groupCode,
        groupName,
        valueCode,
        valueName,
      })
    ),
  };
}

/**
 * Where the home page features a product by hand (FC 144): the discipline, while its last day has
 * not ended in Mexico City, or neither. The day after, the answer changes by itself, and with it
 * the hash of the snapshot the automatic publication watches (FC 130).
 */
function pinOf(linked: readonly DisciplineRow[], today: string) {
  const pin = linked.find(
    (one) =>
      Number(one.is_featured) === 1 &&
      (one.featured_until === null || one.featured_until >= today)
  );
  return {
    featuredDiscipline: pin?.slug ?? null,
    featuredUntil: pin?.featured_until ?? null,
  };
}

/** Product as the API returns it, in one language. */
function present(
  row: ProductRow,
  language: 'es-MX' | 'en',
  fix: number | null,
  properties: readonly PropertyRow[],
  linked: readonly DisciplineRow[],
  today: string
) {
  const english = language === 'en';
  const availability = availabilityOf(Number(row.stock));
  return {
    sku: row.sku,
    slug: row.slug,
    name: english ? row.name_en : row.name_es,
    description: english ? row.description_en : row.description_es,
    discipline: row.discipline,
    disciplineName: english ? row.discipline_name_en : row.discipline_name_es,
    ...disciplinesOf(row, linked, english),
    brand: row.brand,
    brandName: row.brand_name,
    productType: row.product_type,
    productTypeName: english
      ? row.product_type_name_en
      : row.product_type_name_es,
    properties: presentProperties(properties, language),
    ...priceOf(row, fix),
    inStock: availability !== 'none',
    availability,
    allowsReturn: Number(row.allows_return) === 1,
    createdAt: new Date(row.created_at).toISOString(),
    ...pinOf(linked, today),
    ...familyOf(row, properties, language),
  };
}

/**
 * One page of the active catalog, as `GET /v1/catalog` answers it. Also read by the catalog
 * snapshot of FC 107 (services/catalogSnapshot.ts), so the snapshot is the API's own answer.
 *
 * @param deps - Database and FIX provider.
 * @param query - The validated query.
 * @returns The page, its size, the total and the FIX it used.
 */
export async function catalogPage(
  deps: CatalogDeps,
  query: z.infer<typeof catalogListQuery>
) {
  const [{ items, total }, rate] = await Promise.all([
    listProducts(deps.db, {
      ...query,
      discipline: query.discipline ?? null,
    }),
    deps.rate(),
  ]);
  const fix = rate ? Number(rate.rate) : null;
  const today = mexicoDateOf(deps.now());
  // Two short statements per product of the page (at most 48): no `IN (…)` is ever built (A03).
  const [properties, linked] = await Promise.all([
    Promise.all(items.map((row) => findProductProperties(deps.db, row.slug))),
    Promise.all(items.map((row) => findProductDisciplines(deps.db, row.slug))),
  ]);
  return {
    items: items.map((row, index) =>
      present(row, query.lang, fix, properties[index], linked[index], today)
    ),
    page: query.page,
    pageSize: query.pageSize,
    total,
    exchangeRate: rate,
  };
}

/**
 * One product with its gallery and its reviews, as `GET /v1/catalog/:slug` answers it; also
 * read by the catalog snapshot of FC 107.
 *
 * @param deps - Database and FIX provider.
 * @param slug - A valid product slug.
 * @param language - Language of names, descriptions and image alt texts.
 * @returns The product, or null when no active product has that slug.
 */
export async function catalogProduct(
  deps: CatalogDeps,
  slug: string,
  language: 'es-MX' | 'en'
) {
  const [found, media, properties, linked, rate, reviews] = await Promise.all([
    findProduct(deps.db, slug),
    findProductMedia(deps.db, slug),
    findProductProperties(deps.db, slug),
    findProductDisciplines(deps.db, slug),
    deps.rate(),
    productReviewBlock(deps.db, slug),
  ]);
  if (!found) return null;
  const product = present(
    found,
    language,
    rate ? Number(rate.rate) : null,
    properties,
    linked,
    mexicoDateOf(deps.now())
  );
  const english = language === 'en';
  return {
    ...product,
    // FC 029 F1: each image by its digest; the site prefixes the API origin. An image without
    // an alt text in this language is named after the product, never left unlabeled.
    // FC 117: a version the photo lacks is left out, so the site falls back to the photo itself.
    images: media.map((image) => ({
      path: `/v1/media/${image.sha256}`,
      ...(image.thumb_sha256 === null
        ? {}
        : { thumbPath: `/v1/media/${image.thumb_sha256}` }),
      ...(image.zoom_sha256 === null
        ? {}
        : { zoomPath: `/v1/media/${image.zoom_sha256}` }),
      alt: (english ? image.alt_text_en : image.alt_text_es) ?? product.name,
    })),
    exchangeRate: rate,
    // FC 094: only a product with published reviews says anything of ratings.
    ...(reviews === undefined ? {} : { reviewSummary: reviews }),
  };
}

/** One product of the live answer. */
function presentLive(row: LiveRow, fix: number | null) {
  const count = Number(row.rating_count ?? 0);
  const { promo_price_mxn_cents: promo } = row;
  return {
    slug: row.slug,
    ...priceOf(
      {
        price_mxn_cents: row.price_mxn_cents,
        effective_price_mxn_cents: promo ?? row.price_mxn_cents,
        promo_ends_at: row.promo_ends_at,
      },
      fix
    ),
    availability: availabilityOf(Number(row.stock)),
    // T1.4: only a product with published reviews says anything of ratings.
    ...(count === 0
      ? {}
      : {
          reviewSummary: {
            averageRating: roundReviewAverage(Number(row.rating_sum), count),
            reviewCount: count,
          },
        }),
  };
}

/**
 * The live catalog as of one instant, as {@link LiveCatalogCache} keeps it (FC 128 F0).
 *
 * @param deps - Database and FIX provider.
 * @param asOf - The instant it describes.
 * @returns The answer and the next moment an offer starts or ends.
 */
export async function loadLiveCatalog(
  deps: CatalogDeps,
  asOf: Date
): Promise<{ value: LiveCatalog; nextPromoBoundary: Date | null }> {
  const [{ rows, complete, nextPromoBoundary }, rate] = await Promise.all([
    listLiveCatalog(deps.db, asOf),
    deps.rate(),
  ]);
  const fix = rate ? Number(rate.rate) : null;
  return {
    value: { items: rows.map((row) => presentLive(row, fix)), complete },
    nextPromoBoundary,
  };
}

/**
 * Registers the catalog routes.
 *
 * @param app - Fastify instance.
 * @param deps - Database, FIX provider, the cache of the live answer and the clock.
 */
export function registerCatalogRoutes(
  app: FastifyInstance,
  deps: CatalogDeps & { live: LiveCatalogCache<LiveCatalog> }
): void {
  // Before `:slug`; no product can take this name (productCreate refuses it).
  app.get(
    '/v1/catalog/live',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = catalogLiveQuery.safeParse(request.query);
      if (!parsed.success) {
        return reply
          .code(400)
          .type(PROBLEM_TYPE)
          .send(problem(400, 'Invalid query', parsed.error.issues[0]?.message));
      }
      const { value, expiresAt } = await deps.live.read();
      reply.header('cache-control', liveCacheControl(expiresAt, deps.now()));
      const { slug: asked } = parsed.data;
      return asked === undefined
        ? value
        : { ...value, items: value.items.filter((one) => one.slug === asked) };
    }
  );

  app.get('/v1/catalog', async (request, reply) => {
    const parsed = catalogListQuery.safeParse(request.query);
    if (!parsed.success) {
      return reply
        .code(400)
        .type(PROBLEM_TYPE)
        .send(problem(400, 'Invalid query', parsed.error.issues[0]?.message));
    }
    return catalogPage(deps, parsed.data);
  });

  app.get('/v1/catalog/:slug', async (request, reply) => {
    const params = catalogItemParams.safeParse(request.params);
    const language = languageSchema.safeParse(
      (request.query as { lang?: unknown }).lang
    );
    if (!params.success || !language.success) {
      return reply
        .code(400)
        .type(PROBLEM_TYPE)
        .send(problem(400, 'Invalid request'));
    }
    const product = await catalogProduct(deps, params.data.slug, language.data);
    if (!product) {
      return reply
        .code(404)
        .type(PROBLEM_TYPE)
        .send(problem(404, 'Product not found'));
    }
    return product;
  });
}
