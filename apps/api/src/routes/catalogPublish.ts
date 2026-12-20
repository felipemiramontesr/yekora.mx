/**
 * «Publicar cambios» (FC 029 F2c, T2.5, 321_AN): `POST /v1/admin/catalog/publish` asks GitHub
 * to run deploy.yml on main, so the static store is rebuilt from the catalog in MariaDB after
 * passing every gate of the pipeline. With the GitHub App (FC 107 T2.3) it first publishes the
 * fresh catalog snapshot on `catalog-data`, so the run it dispatches already finds it; a snapshot
 * GitHub did not take is the same 502 as a run it did not queue.
 *
 * Like every catalog write it needs `catalog:write` and an `Idempotency-Key`, runs at most once
 * per key and records its `audit_log` entry in the same transaction (routes/catalogMutation.ts).
 * Without a way to GitHub (the App, or the legacy token, with GITHUB_REPOSITORY) the route is closed (503 CAT_PUBLISH_UNAVAILABLE); when GitHub does
 * not queue the run it is a 502 CAT_PUBLISH_FAILED, which is not stored, so the same key may
 * try again. A burst is cut by a tight rate limit. The dispatch says only the catalog changed, so
 * deploy.yml may take its fast lane when the commit is already certified (FC 116 T1.1).
 *
 * `GET /v1/admin/catalog/publish/status` (FC 116 T2.2) answers the real state of the publication
 * from `audit_log` and GitHub; it is a 200 also when GitHub cannot be asked.
 *
 * @module
 */
import type { FastifyInstance } from 'fastify';
import { problem } from '../lib/problem';
import { recordAudit } from '../services/audit';
import { checkIdempotencyKey } from '../services/idempotency';
import { publishCatalog } from '../services/publish';
import { createPublishStatus } from '../services/publishStatus';
import { type CatalogAdminDeps, refuse, runOnce } from './catalogMutation';

/**
 * Registers the publish route and the one that reads its state.
 *
 * @param app - Fastify instance.
 * @param deps - Database, clock and the way to GitHub (null when not configured).
 */
export function registerCatalogPublishRoute(
  app: FastifyInstance,
  deps: CatalogAdminDeps
): void {
  const status = createPublishStatus({
    db: deps.db,
    port: deps.publish,
    now: deps.now,
  });
  app.get('/v1/admin/catalog/publish/status', () => status.read());
  app.post(
    '/v1/admin/catalog/publish',
    { config: { rateLimit: { max: 3, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      const key = checkIdempotencyKey(request.headers['idempotency-key']);
      if (key.code !== 'IDEMP_KEY_ACCEPTED') {
        return refuse(reply, 400, 'Idempotency-Key required', key.code);
      }
      const port = deps.publish;
      if (port === null) {
        return refuse(
          reply,
          503,
          'Publishing unavailable',
          'CAT_PUBLISH_UNAVAILABLE'
        );
      }
      const answer = await runOnce(
        deps,
        request,
        reply,
        key.key,
        async (tx, userId) => {
          const { outcome, snapshotCapturedAt } = await publishCatalog(port);
          if (outcome === 'CAT_PUBLISH_FAILED') {
            return {
              status: 502,
              body: problem(
                502,
                'GitHub did not queue the publication',
                outcome
              ),
            };
          }
          const published = {
            workflow: 'deploy.yml',
            ref: 'main',
            requestedAt: deps.now().toISOString(),
          };
          await recordAudit(tx, {
            userId,
            action: 'POST /v1/admin/catalog/publish',
            entityType: 'publish',
            entityId: 'deploy.yml',
            before: null,
            // The trail's redaction walks plain objects only: the moment goes as text.
            after: {
              ...published,
              snapshotCapturedAt: snapshotCapturedAt?.toISOString() ?? null,
            },
            ip: request.ip,
          });
          return { status: 202, body: { code: outcome, ...published } };
        }
      );
      // The run just queued is not in what GitHub said a moment ago.
      status.forget();
      return answer;
    }
  );
}
