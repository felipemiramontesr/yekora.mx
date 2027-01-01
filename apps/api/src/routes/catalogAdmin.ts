/**
 * The catalog backoffice (FC 029 F2, ADR 0012, ADR 0014): `/v1/admin/catalog/*`.
 *
 * Every route needs `catalog:write` (T1.1 P): the guard of app.ts refuses a missing permission
 * before anything else, with CAT_FORBIDDEN. Then:
 * - DELETE is refused on the whole namespace with 405 CAT_DELETE_FORBIDDEN (T1.1 M, T2.3b):
 *   the catalog only retires rows with `is_active = 0` (T2.3c);
 * - every mutation needs an `Idempotency-Key` (T1.3), checked before the payload, and runs at
 *   most once per key (services/idempotency.ts), with its `audit_log` entry in the same
 *   transaction (T2.4).
 *
 * F2a: images. `POST /v1/admin/catalog/media` takes the raw bytes of the Canvas crop with their
 * type as Content-Type and stores them once per digest (T1.2, T2.2a, T2.2b).
 * FC 115: `media/supplier-photos` and `media/fetch-supplier` bring a photo from a supplier's link
 * to the cropper. They are POST so the link never lands in a log, and need no Idempotency-Key:
 * they store nothing but their trace, with the host, the cause and the size only.
 * F2b: brands, facets and products (routes/catalogEntities.ts, routes/catalogProducts.ts),
 * through routes/catalogMutation.ts. F2c: «Publicar cambios» (routes/catalogPublish.ts).
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SAFE_IMAGE_TYPES } from '../../../../lib/catalog/adminTypes';
import {
  supplierMediaFetchSchema,
  supplierPhotosRequestSchema,
} from '../../../../lib/catalog/supplierMediaTypes';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import { recordAudit } from '../services/audit';
import { checkIdempotencyKey } from '../services/idempotency';
import type { SessionUser } from '../services/identity';
import { inspectMedia, storeMedia } from '../services/media';
import { registerCatalogEntityRoutes } from './catalogEntities';
import { registerCatalogFamilyRoutes } from './catalogFamilies';
import { registerCatalogProductRoutes } from './catalogProducts';
import { registerCatalogPublishRoute } from './catalogPublish';
import { type CatalogAdminDeps, refuse, runOnce } from './catalogMutation';

/** Largest body read from an upload: twice the 2 MB limit, so the service names the refusal. */
const UPLOAD_READ_LIMIT = 4 * 1024 * 1024;

/** Status and title of each refusal of an upload (T1.2). */
const MEDIA_REFUSALS = {
  MEDIA_UNSAFE_TYPE: [415, 'Unsupported image type'],
  MEDIA_SIZE_EXCEEDED: [413, 'Image too large'],
  MEDIA_DIMENSIONS_INVALID: [422, 'Image dimensions not allowed'],
} as const;

/** Status and title of each refusal of a supplier's link (FC 115 T1.1, T1.2). */
const SUPPLIER_REFUSALS = {
  MEDIA_SUPPLIER_URL_INVALID: [400, 'Invalid link'],
  MEDIA_SUPPLIER_HOST_FORBIDDEN: [403, 'Link not allowed'],
  MEDIA_SUPPLIER_TOO_LARGE: [413, 'Photo too large'],
  MEDIA_UNSAFE_TYPE: [415, 'The link is not a photo'],
  MEDIA_SUPPLIER_BUSY: [429, 'Too many downloads at once'],
  MEDIA_SUPPLIER_FETCH_FAILED: [502, 'The link could not be read'],
} as const;

/** What the service answers when the body is not even a link. */
const NOT_A_LINK = {
  ok: false,
  code: 'MEDIA_SUPPLIER_URL_INVALID',
  trace: { host: null, outcome: 'url_invalid', bytes: 0 },
} as const;

/** Headers of a photo of another site: never kept, never read as anything but an image. */
const SUPPLIER_IMAGE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
  'cross-origin-resource-policy': 'same-site',
  'content-security-policy': "default-src 'none'; sandbox",
} as const;

/** The limit of a route, per minute and per client. */
const perMinute = (max: number) => ({
  config: { rateLimit: { max, timeWindow: '1 minute' } },
});

/**
 * Registers the two routes that read a supplier's link (FC 115).
 *
 * @param app - Fastify instance.
 * @param deps - Database and the service that reads links.
 */
function registerSupplierRoutes(
  app: FastifyInstance,
  { db, supplierMedia }: CatalogAdminDeps
): void {
  /** Writes the trace, then sends the data or the refusal. */
  async function settle<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    action: string,
    result:
      | typeof NOT_A_LINK
      | ((
          | { ok: true; data: T }
          | { ok: false; code: keyof typeof SUPPLIER_REFUSALS }
        ) & { trace: object }),
    send: (data: T) => FastifyReply
  ) {
    await recordAudit(db, {
      // The guard set the user: no catalog route is public.
      userId: (request.user as SessionUser).userId,
      action,
      entityType: 'media',
      entityId: '*',
      before: null,
      after: result.trace,
      ip: request.ip,
    });
    if (result.ok) return send(result.data);
    const [status, title] = SUPPLIER_REFUSALS[result.code];
    return refuse(reply, status, title, result.code);
  }

  app.post(
    '/v1/admin/catalog/media/supplier-photos',
    perMinute(20),
    async (request, reply) => {
      const body = supplierPhotosRequestSchema.safeParse(request.body);
      const result = body.success
        ? await supplierMedia.listSupplierPhotos(body.data.url)
        : NOT_A_LINK;
      return settle(request, reply, 'MEDIA_SUPPLIER_PHOTOS', result, (photos) =>
        reply.send({ photos })
      );
    }
  );

  app.post(
    '/v1/admin/catalog/media/fetch-supplier',
    perMinute(60),
    async (request, reply) => {
      const body = supplierMediaFetchSchema.safeParse(request.body);
      const result = body.success
        ? await supplierMedia.fetchSupplierImage(body.data.url, body.data.width)
        : NOT_A_LINK;
      return settle(
        request,
        reply,
        'MEDIA_SUPPLIER_FETCH',
        result,
        ({ type, bytes }) =>
          reply.type(type).headers(SUPPLIER_IMAGE_HEADERS).send(bytes)
      );
    }
  );
}

/**
 * Registers the catalog backoffice.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
 */
export function registerCatalogAdminRoutes(
  app: FastifyInstance,
  deps: CatalogAdminDeps
): void {
  // Image bytes reach the upload route as a Buffer; any other image type (SVG included) too,
  // so the signature check, not the parser, refuses it with MEDIA_UNSAFE_TYPE.
  app.addContentTypeParser(
    /^image\/[a-z0-9.+-]+$/,
    { parseAs: 'buffer', bodyLimit: UPLOAD_READ_LIMIT },
    (_request, body, done) => done(null, body)
  );

  app.post(
    '/v1/admin/catalog/media',
    {
      bodyLimit: UPLOAD_READ_LIMIT,
      errorHandler: (error, request, reply) => {
        if ((error as { code?: string }).code !== 'FST_ERR_CTP_BODY_TOO_LARGE')
          throw error;
        // The body is never read past the cap, so only the declared type can be judged. T1.2
        // ranks the type before the size: an unsafe type is refused as such (M = ⊥), a safe one
        // as too large.
        const safe = (SAFE_IMAGE_TYPES as readonly string[]).includes(
          String(request.headers['content-type'])
        );
        const code = safe ? 'MEDIA_SIZE_EXCEEDED' : 'MEDIA_UNSAFE_TYPE';
        const [status, title] = MEDIA_REFUSALS[code];
        return refuse(reply, status, title, code);
      },
    },
    async (request, reply) => {
      const key = checkIdempotencyKey(request.headers['idempotency-key']);
      if (key.code !== 'IDEMP_KEY_ACCEPTED') {
        return refuse(reply, 400, 'Idempotency-Key required', key.code);
      }
      const bytes = request.body;
      const verdict = Buffer.isBuffer(bytes)
        ? inspectMedia(bytes, String(request.headers['content-type']))
        : ({ code: 'MEDIA_UNSAFE_TYPE' } as const);
      if (verdict.code !== 'MEDIA_ACCEPTED') {
        const [status, title] = MEDIA_REFUSALS[verdict.code];
        return refuse(reply, status, title, verdict.code);
      }
      return runOnce(deps, request, reply, key.key, async (tx, userId) => {
        const created = await storeMedia(tx, bytes as Buffer, verdict);
        const { code, ...stored } = verdict;
        await recordAudit(tx, {
          userId,
          action: 'POST /v1/admin/catalog/media',
          entityType: 'media',
          entityId: verdict.sha256,
          before: created ? null : stored,
          after: stored,
          ip: request.ip,
        });
        return { status: 201, body: { code, created, ...stored } };
      });
    }
  );

  registerSupplierRoutes(app, deps);
  registerCatalogEntityRoutes(app, deps);
  registerCatalogProductRoutes(app, deps);
  registerCatalogFamilyRoutes(app, deps);
  registerCatalogPublishRoute(app, deps);

  // T2.3b: nothing in the catalog is ever deleted; retiring is `is_active = 0` (T2.3c).
  app.delete('/v1/admin/catalog/*', (_request, reply) =>
    reply
      .code(405)
      .header('Allow', 'GET, HEAD, POST, PUT, PATCH')
      .type(PROBLEM_TYPE)
      .send(problem(405, 'Method not allowed', 'CAT_DELETE_FORBIDDEN'))
  );
}
