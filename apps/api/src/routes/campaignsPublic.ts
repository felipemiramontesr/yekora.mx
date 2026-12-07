/**
 * The one-click unsubscribe of the campaigns (FC 088 T0.2, T1.3, T2.3): `POST
 * /v1/campaigns/unsubscribe`, public and limited to 30 requests a minute per address.
 *
 * Mail clients that honour RFC 8058 post `List-Unsubscribe=One-Click` as a form to the address of
 * the `List-Unsubscribe` header, so the token travels in the query; the site's page posts it as
 * JSON. The route takes it from the query, a form or JSON, in that order. The form parser lives in
 * this route's own scope, so no other route accepts forms, and it needs no new dependency.
 *
 * A GET never unsubscribes: mail scanners open links, and a person must confirm.
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import { stockAlertsUnsubscribedSchema } from '../../../../lib/account/engagementTypes';
import {
  readStockAlertToken,
  readUnsubscribeToken,
} from '../services/campaignTokens';
import { unsubscribe } from '../services/campaigns';
import type { Db, Transactional, TxQuery } from '../services/db';
import { removeAllStockAlerts } from '../services/engagement';

/** Dependencies of the unsubscribe. */
interface CampaignsPublicDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** AUTH_SECRET, which keys the tokens; null where identity is not configured. */
  authSecret: Buffer | null;
  /** Clock. */
  now: () => Date;
}

/** T1.3: one-click unsubscribes, 30 per minute per IP. */
const LIMIT = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

/** The largest form the route reads: a token is about 100 characters. */
const FORM_LIMIT = 4096;

/** Where a token may come: the query, or a body of form fields or JSON. */
const carrier = z.object({ token: z.string().max(512).optional() });

/**
 * Registers the one-click unsubscribe.
 *
 * @param app - Fastify instance.
 * @param deps - Database, AUTH_SECRET and clock.
 */
export async function registerCampaignsPublicRoutes(
  app: FastifyInstance,
  deps: CampaignsPublicDeps
): Promise<void> {
  // Callback-style plugin: registration is synchronous, so it signals the end with `done`.
  await app.register((scope, _options, done) => {
    scope.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: FORM_LIMIT },
      (_request, body, parsed) =>
        parsed(null, Object.fromEntries(new URLSearchParams(body as string)))
    );
    /** The one-click unsubscribe of one kind of token: what it reads and what it undoes. */
    const oneClick =
      (
        read: typeof readUnsubscribeToken,
        undo: (tx: TxQuery, userId: string, ip: string) => Promise<unknown>,
        answer: unknown
      ) =>
      async (request: FastifyRequest, reply: FastifyReply) => {
        const fail = (status: number, title: string, code: string) =>
          reply
            .code(status)
            .type(PROBLEM_TYPE)
            .send(problem(status, title, code));
        if (deps.authSecret === null) {
          return fail(503, 'Service unavailable', 'SERVICE_UNAVAILABLE');
        }
        const query = carrier.safeParse(request.query);
        const body = carrier.safeParse(request.body ?? {});
        const token =
          (query.success ? query.data.token : undefined) ??
          (body.success ? body.data.token : undefined) ??
          '';
        const verdict = read(deps.authSecret, token, deps.now());
        if (typeof verdict === 'string') {
          return fail(400, 'Invalid unsubscribe link', verdict);
        }
        await deps.db.transaction((tx) => undo(tx, verdict.userId, request.ip));
        return answer;
      };
    scope.post(
      '/v1/campaigns/unsubscribe',
      LIMIT,
      oneClick(readUnsubscribeToken, unsubscribe, { unsubscribed: true })
    );
    // FC 093: the alerts have their own token and their own switch, apart from the marketing one.
    scope.post(
      '/v1/stock-alerts/unsubscribe',
      LIMIT,
      oneClick(
        readStockAlertToken,
        removeAllStockAlerts,
        stockAlertsUnsubscribedSchema.parse({ unsubscribed: true })
      )
    );
    done();
  });
}
