/**
 * The mail panel (FC 102 F0, K-103): `GET /v1/admin/mail/templates`, for the holders of
 * `mail:templates` (the owner and the administrators). app.ts checks the session, the second
 * factor and that permission before anything here runs.
 *
 * It lists every kind of mail in both languages with its rules, its words and a preview rendered
 * with made-up data. It never writes and never sends: the samples have no transport.
 *
 * @module
 */
import type { FastifyInstance } from 'fastify';
import { mailTemplateListSchema } from '../../../../lib/account/mailTemplateTypes';
import type { Db } from '../services/db';
import { listMailTemplates } from '../services/mailTemplates';

/** Dependencies of the mail panel. */
interface MailTemplateDeps {
  /** Database, read only. */
  db: Db;
}

/**
 * Registers the routes of the mail panel.
 *
 * @param app - Fastify instance.
 * @param deps - Database.
 */
export function registerMailTemplateRoutes(
  app: FastifyInstance,
  deps: MailTemplateDeps
): void {
  app.get('/v1/admin/mail/templates', async () =>
    mailTemplateListSchema.parse({
      templates: await listMailTemplates(deps.db),
    })
  );
}
