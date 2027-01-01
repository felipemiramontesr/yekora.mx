/**
 * Product families of the catalog backoffice (FC 148): the console lists them, creates one with its
 * variants, edits or retires it, gives it more variants and makes one out of loose products, through
 * routes/catalogMutation.ts (Idempotency-Key, payload, once per key, audit in the same transaction).
 * The rules of the data live in services/catalogFamilies.ts.
 *
 * @module
 */
import type { FastifyInstance } from 'fastify';
import {
  familyCreate,
  familyListQuery,
  familyMerge,
  familyPatch,
  familyVariantsCreate,
} from '../../../../lib/catalog/adminTypes';
import { judgeListQuery, nameCursorSchema } from '../lib/keyset';
import {
  addVariants,
  createFamily,
  updateFamily,
} from '../services/catalogFamilies';
import { mergeProducts } from '../services/familyMerge';
import { listAdminFamilies } from '../services/familyReads';
import {
  type CatalogAdminDeps,
  idParams,
  mutationRoute,
  refuse,
} from './catalogMutation';

/**
 * Registers the family routes.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
 */
export function registerCatalogFamilyRoutes(
  app: FastifyInstance,
  deps: CatalogAdminDeps
): void {
  app.get('/v1/admin/catalog/families', async (request, reply) => {
    // A family carries up to 100 variants: a page holds fewer of them than of products.
    const query = judgeListQuery(request.query, {
      query: familyListQuery,
      defaultLimit: 20,
      maxLimit: 50,
      cursor: nameCursorSchema,
    });
    if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
    return listAdminFamilies(
      deps.db,
      { limit: query.limit, cursor: query.cursor },
      query.filters.q
    );
  });

  const entityType = 'product_families';
  mutationRoute(app, deps, {
    method: 'POST',
    url: '/v1/admin/catalog/families',
    entityType,
    body: familyCreate,
    run: (tx, { body, userId }) => createFamily(tx, body, userId),
  });
  mutationRoute(app, deps, {
    method: 'PATCH',
    url: '/v1/admin/catalog/families/:id',
    entityType,
    params: idParams,
    body: familyPatch,
    run: (tx, { params, body }) => updateFamily(tx, params.id, body),
  });
  mutationRoute(app, deps, {
    method: 'POST',
    url: '/v1/admin/catalog/families/:id/variants',
    entityType,
    params: idParams,
    body: familyVariantsCreate,
    run: (tx, { params, body, userId }) =>
      addVariants(tx, params.id, body, userId),
  });
  mutationRoute(app, deps, {
    method: 'POST',
    url: '/v1/admin/catalog/families/merge',
    entityType,
    body: familyMerge,
    run: (tx, { body }) => mergeProducts(tx, body),
  });
}
