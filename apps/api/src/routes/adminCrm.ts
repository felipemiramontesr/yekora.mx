/**
 * The CRM API (FC 087, K-49 part A): `/v1/admin/crm/*`, the customer directory, the 360° card,
 * the staff's notes and the tags.
 *
 * The guard of app.ts checks the session, the authenticator and the permission first (T2.4:
 * `crm:read` to look, `crm:write` to change). Then:
 *
 * - `GET /v1/admin/crm/customers` lists the customers newest first, by cursor, filtered by tag,
 *   by consent or by the start of the e-mail or name (T2.1, T2.5).
 * - `GET /v1/admin/crm/customers/:id` is the card of one customer, with one page of its notes.
 * - `POST .../notes` writes a note (T1.3); `POST .../tags` and `POST .../tags/:tag_id/remove` give a
 *   tag and take it off (T1.2). `GET`, `POST` and `PATCH` of `/v1/admin/crm/tags` list, create
 *   (T1.1) and change or retire tags (T1.4). Each write runs once per UUIDv4 `Idempotency-Key`.
 * - Erasing a note or a tag answers 405 `CRM_DELETE_FORBIDDEN` (T0.2).
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  crmCustomerDetailQuerySchema,
  crmCustomerQuerySchema,
  crmNoteCreateSchema,
  crmTagAssignSchema,
  crmTagCreateSchema,
  crmTagPatchSchema,
  crmTagQuerySchema,
} from '../../../../lib/account/crmTypes';
import {
  judgeListQuery,
  nameCursorSchema,
  timeCursorSchema,
} from '../lib/keyset';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import {
  addNote,
  assignTag,
  createTag,
  type CrmRefusal,
  listCustomers,
  listTags,
  patchTag,
  readCustomer,
  unassignTag,
} from '../services/crm';
import type { Db, Transactional, TxQuery } from '../services/db';
import { refuse, runOnce } from './catalogMutation';

/** Dependencies of the CRM. */
interface AdminCrmDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
  /** CHECKOUT_PII_KEY, to open a customer's phone; null where it is not configured. */
  piiKey: Buffer | null;
}

/** Status and title of each refusal of a write. */
const REFUSALS: Readonly<Record<CrmRefusal, readonly [number, string]>> = {
  CUSTOMER_NOT_FOUND: [404, 'Not found'],
  CRM_TAG_NOT_FOUND: [404, 'Not found'],
  CUSTOMER_TAG_LINK_NOT_FOUND: [404, 'Not found'],
  CRM_TAG_SLUG_EXISTS: [409, 'Tag slug already exists'],
  CRM_TAG_ALREADY_ASSIGNED: [409, 'Tag already assigned'],
};

/** The paths whose rows are never erased, each with the methods it does answer. */
const UNDELETABLE_PATHS = [
  { url: '/v1/admin/crm/tags/:id', allow: 'PATCH' },
  // A note is never changed either: its own path answers nothing else.
  { url: '/v1/admin/crm/customers/:id/notes/:note_id', allow: '' },
] as const;

/** The key of a write: a UUIDv4, so two attempts cannot collide by accident. */
const writeKey = z.uuidv4();

/** An account id: the 36 characters of a UUID. */
const accountId = z.string().regex(/^[0-9a-f-]{36}$/);

/** The sort key of the directory: the account's creation and its id. */
const customerCursorSchema = z.strictObject({
  t: z.iso.datetime(),
  u: accountId,
});

/** Path parameters of the routes, by shape. */
const customerParams = z.strictObject({ id: accountId });
const tagParams = z.strictObject({ id: z.coerce.number().int().positive() });
const linkParams = z.strictObject({
  id: accountId,
  tag_id: z.coerce.number().int().positive(),
});

/** A write of the CRM: what it does in the transaction, given its params, body and who acts. */
type Write<Params, Body> = (
  tx: TxQuery,
  params: Params,
  body: Body,
  actor: { userId: string; ip: string | null }
) => Promise<object | CrmRefusal>;

/**
 * Registers the CRM routes.
 *
 * @param app - Fastify instance.
 * @param deps - Database, clock and the PII key.
 */
export function registerAdminCrmRoutes(
  app: FastifyInstance,
  deps: AdminCrmDeps
): void {
  /** Validates a write and runs it once under its key; `created` answers 201, otherwise 200. */
  function write<Params, Body>(
    paramsSchema: z.ZodType<Params>,
    bodySchema: z.ZodType<Body>,
    created: boolean,
    run: Write<Params, Body>
  ) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      const key = writeKey.safeParse(request.headers['idempotency-key']);
      if (!key.success) {
        return refuse(
          reply,
          400,
          'Idempotency-Key required',
          'IDEMP_KEY_INVALID'
        );
      }
      const params = paramsSchema.safeParse(request.params);
      const body = bodySchema.safeParse(request.body ?? {});
      if (!params.success || !body.success) {
        return refuse(reply, 400, 'Invalid request', 'CRM_PAYLOAD_INVALID');
      }
      return runOnce(deps, request, reply, key.data, async (tx, userId) => {
        const outcome = await run(tx, params.data, body.data, {
          userId,
          ip: request.ip,
        });
        if (typeof outcome !== 'string') {
          return { status: created ? 201 : 200, body: outcome };
        }
        const [status, title] = REFUSALS[outcome];
        return { status, body: problem(status, title, outcome) };
      });
    };
  }

  app.get('/v1/admin/crm/customers', async (request, reply) => {
    const query = judgeListQuery(request.query, {
      query: crmCustomerQuerySchema,
      defaultLimit: 50,
      maxLimit: 100,
      cursor: customerCursorSchema,
    });
    if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
    const { tagSlug, marketingOptIn, search, q, lang } = query.filters;
    // FC 105 F3b (T1.5): the schema already refused ranges that do not apply.
    const { minOrders, maxOrders, minLtvMxnCents, maxLtvMxnCents } =
      query.filters;
    return listCustomers(deps.db, {
      minOrders,
      maxOrders,
      minLtvMxnCents,
      maxLtvMxnCents,
      tagSlug,
      marketingOptIn:
        marketingOptIn === undefined ? undefined : marketingOptIn === 'true',
      search,
      q,
      lang,
      limit: query.limit,
      cursor: query.cursor,
    });
  });

  app.get('/v1/admin/crm/customers/:id', async (request, reply) => {
    const params = customerParams.safeParse(request.params);
    if (!params.success) {
      return refuse(reply, 404, 'Not found', 'CUSTOMER_NOT_FOUND');
    }
    const query = judgeListQuery(request.query, {
      query: crmCustomerDetailQuerySchema,
      defaultLimit: 20,
      maxLimit: 50,
      cursor: timeCursorSchema,
    });
    if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
    const card = await readCustomer(deps.db, deps.piiKey, params.data.id, {
      limit: query.limit,
      cursor: query.cursor,
    });
    return card ?? refuse(reply, 404, 'Not found', 'CUSTOMER_NOT_FOUND');
  });

  app.post(
    '/v1/admin/crm/customers/:id/notes',
    write(
      customerParams,
      crmNoteCreateSchema,
      true,
      (tx, params, body, actor) => addNote(tx, params.id, body.body, actor)
    )
  );
  app.post(
    '/v1/admin/crm/customers/:id/tags',
    write(customerParams, crmTagAssignSchema, true, (tx, params, body, actor) =>
      assignTag(tx, params.id, body.tagId, actor)
    )
  );
  // A POST, not a DELETE: no DELETE of the panel changes data (804_AN).
  app.post(
    '/v1/admin/crm/customers/:id/tags/:tag_id/remove',
    write(linkParams, z.strictObject({}), false, (tx, params, _body, actor) =>
      unassignTag(tx, params.id, params.tag_id, actor)
    )
  );

  app.get('/v1/admin/crm/tags', async (request, reply) => {
    const query = judgeListQuery(request.query, {
      query: crmTagQuerySchema,
      defaultLimit: 50,
      maxLimit: 100,
      cursor: nameCursorSchema,
    });
    if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
    return listTags(deps.db, {
      activeOnly: query.filters.activeOnly === 'true',
      q: query.filters.q,
      lang: query.filters.lang,
      limit: query.limit,
      cursor: query.cursor,
    });
  });
  app.post(
    '/v1/admin/crm/tags',
    write(
      z.strictObject({}),
      crmTagCreateSchema,
      true,
      (tx, _params, body, actor) => createTag(tx, body, actor)
    )
  );
  app.patch(
    '/v1/admin/crm/tags/:id',
    write(tagParams, crmTagPatchSchema, false, (tx, params, body, actor) =>
      patchTag(tx, params.id, body, actor)
    )
  );

  // Public on purpose, like the ledger: the refusal holds for anyone and says nothing.
  for (const { url, allow } of UNDELETABLE_PATHS) {
    app.route({
      method: 'DELETE',
      url,
      handler: (_request, reply) =>
        reply
          .code(405)
          .header('Allow', allow)
          .type(PROBLEM_TYPE)
          .send(problem(405, 'Method not allowed', 'CRM_DELETE_FORBIDDEN')),
    });
  }
}
