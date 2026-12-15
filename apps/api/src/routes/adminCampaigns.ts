/**
 * The campaigns API (FC 088, K-49 part B): `/v1/admin/campaigns/*`.
 *
 * The guard of app.ts checks the session, the authenticator and the permission first:
 * `campaigns:read` to look, `campaigns:write` to change. Then:
 *
 * - `GET /v1/admin/campaigns` lists the campaigns newest first, by cursor (T2.5).
 * - `GET /v1/admin/campaigns/deliverability` diagnoses SPF, DKIM and DMARC of the sending domain
 *   (T2.4).
 * - `POST /v1/admin/campaigns/audience-preview` estimates how many customers a target reaches
 *   (T2.1); it reads, so `campaigns:read` is enough.
 * - `POST /v1/admin/campaigns` creates a draft (T1.1); `POST .../:id/launch` queues it (T1.2) and
 *   `POST .../:id/cancel` stops it (T1.4). Each write runs once per UUIDv4 `Idempotency-Key`.
 * - Erasing a campaign answers 405 `CAMPAIGN_DELETE_FORBIDDEN` (T0.3).
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  audiencePreviewSchema,
  campaignCreateSchema,
  campaignQuerySchema,
} from '../../../../lib/account/campaignTypes';
import { judgeListQuery, timeCursorSchema } from '../lib/keyset';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import {
  type CampaignRefusal,
  cancelCampaign,
  createDraft,
  launchCampaign,
  listCampaigns,
  previewAudience,
} from '../services/campaigns';
import type { Db, Transactional, TxQuery } from '../services/db';
import { type DnsPort, diagnoseMailAuth } from '../services/mailAuthDns';
import { refuse, runOnce } from './catalogMutation';

/** Dependencies of the campaigns. */
interface AdminCampaignDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
  /** Whether the outbox can send mail (SMTP and the identity keys configured). */
  mailReady: boolean;
  /** The resolver of the deliverability diagnosis. */
  dns: DnsPort;
  /** The domain that sends the mail. */
  mailDomain: string;
}

/** Status and title of each refusal of a write. */
const REFUSALS: Readonly<Record<CampaignRefusal, readonly [number, string]>> = {
  MAIL_UNAVAILABLE: [503, 'Mail unavailable'],
  CAMPAIGN_NOT_FOUND: [404, 'Not found'],
  CRM_TAG_NOT_FOUND: [404, 'Not found'],
  CAMPAIGN_STATUS_CONFLICT: [409, 'Campaign status conflict'],
  CAMPAIGN_AUDIENCE_OUT_OF_RANGE: [409, 'Audience out of range'],
  CAMPAIGN_DAILY_QUOTA: [409, 'Daily mail quota exceeded'],
};

/** The key of a write: a UUIDv4, so two attempts cannot collide by accident. */
const writeKey = z.uuidv4();

/** Path parameters of one campaign. */
const campaignParams = z.strictObject({
  id: z.coerce.number().int().positive().max(4_294_967_295),
});

/** A write of the campaigns: what it does in the transaction, given its params, body and actor. */
type Write<Params, Body> = (
  tx: TxQuery,
  params: Params,
  body: Body,
  actor: { userId: string; ip: string | null }
) => Promise<object | CampaignRefusal>;

/**
 * Registers the campaign routes.
 *
 * @param app - Fastify instance.
 * @param deps - Database, clock, whether mail can be sent, the resolver and the sending domain.
 */
export function registerAdminCampaignRoutes(
  app: FastifyInstance,
  deps: AdminCampaignDeps
): void {
  /**
   * Validates a write and runs it once under its key; `created` answers 201, otherwise 200. A
   * write that `queuesMail` asks app.ts to wake the dispatcher once the answer has left.
   */
  function write<Params, Body>(
    paramsSchema: z.ZodType<Params>,
    bodySchema: z.ZodType<Body>,
    created: boolean,
    run: Write<Params, Body>,
    queuesMail = false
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
        return refuse(
          reply,
          400,
          'Invalid request',
          'CAMPAIGN_PAYLOAD_INVALID'
        );
      }
      return runOnce(deps, request, reply, key.data, async (tx, userId) => {
        const outcome = await run(tx, params.data, body.data, {
          userId,
          ip: request.ip,
        });
        if (typeof outcome !== 'string') {
          if (queuesMail) request.outboxQueued = true;
          return { status: created ? 201 : 200, body: outcome };
        }
        const [status, title] = REFUSALS[outcome];
        return { status, body: problem(status, title, outcome) };
      });
    };
  }

  app.get('/v1/admin/campaigns', async (request, reply) => {
    const query = judgeListQuery(request.query, {
      query: campaignQuerySchema,
      defaultLimit: 50,
      maxLimit: 100,
      cursor: timeCursorSchema,
    });
    if (!query.ok) return refuse(reply, 400, 'Invalid query', query.code);
    return listCampaigns(deps.db, {
      q: query.filters.q,
      lang: query.filters.lang,
      limit: query.limit,
      cursor: query.cursor,
    });
  });

  app.get('/v1/admin/campaigns/deliverability', async () =>
    diagnoseMailAuth(deps.dns, deps.mailDomain)
  );

  app.post('/v1/admin/campaigns/audience-preview', async (request, reply) => {
    const body = audiencePreviewSchema.safeParse(request.body ?? {});
    if (!body.success) {
      return refuse(reply, 400, 'Invalid request', 'CAMPAIGN_PAYLOAD_INVALID');
    }
    return previewAudience(deps.db, body.data);
  });

  app.post(
    '/v1/admin/campaigns',
    write(
      z.strictObject({}),
      campaignCreateSchema,
      true,
      (tx, _params, body, actor) => createDraft(tx, body, actor)
    )
  );
  app.post(
    '/v1/admin/campaigns/:id/launch',
    write(
      campaignParams,
      z.strictObject({}),
      false,
      (tx, params, _body, actor) =>
        launchCampaign(tx, params.id, actor, {
          mailReady: deps.mailReady,
          now: deps.now(),
        }),
      true
    )
  );
  app.post(
    '/v1/admin/campaigns/:id/cancel',
    write(
      campaignParams,
      z.strictObject({}),
      false,
      (tx, params, _body, actor) => cancelCampaign(tx, params.id, actor)
    )
  );

  // Public on purpose, like the CRM: the refusal holds for anyone and says nothing.
  app.route({
    method: 'DELETE',
    url: '/v1/admin/campaigns/:id',
    handler: (_request, reply) =>
      reply
        .code(405)
        .header('Allow', '')
        .type(PROBLEM_TYPE)
        .send(problem(405, 'Method not allowed', 'CAMPAIGN_DELETE_FORBIDDEN')),
  });
}
