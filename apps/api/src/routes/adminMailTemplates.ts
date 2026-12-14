/**
 * The mail panel (FC 102, K-103): `/v1/admin/mail/templates/*`, for the holders of
 * `mail:templates` (the owner and the administrators). app.ts checks the session, the second
 * factor and that permission before anything here runs.
 *
 * - `GET …/templates` lists every kind of mail in both languages with its rules, its words and a
 *   preview rendered with made-up data.
 * - `POST …/:event_type/:locale/preview` renders a draft through the gate of a save (T1.4) and
 *   writes nothing.
 * - `PUT …/:event_type/:locale` saves the store's words of one of the 11 rewritable kinds (T1.1),
 *   once per `Idempotency-Key`, and traces `MAIL_TEMPLATE_UPDATED`.
 * - `POST …/:event_type/:locale/reset` restores the default words, once per `Idempotency-Key`,
 *   and traces `MAIL_TEMPLATE_RESET`. It is a command, not a DELETE: no route of the panel deletes
 *   (FC 028 T2.3c, FC 102 Enmienda 3).
 *
 * - `POST …/:event_type/:locale/test-send` queues a test of one pair to the person who asks and to
 *   no one else, at most five an hour, once per `Idempotency-Key` (T1.3).
 *
 * Only the test sends mail, through `outbox_events`; the samples of the rest have no transport.
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  type MailTemplate,
  mailTemplateListSchema,
  mailTemplateParams,
  mailTemplatePreviewSchema,
  mailTemplateSavedSchema,
  testMailQueuedSchema,
} from '../../../../lib/account/mailTemplateTypes';
import { problem } from '../lib/problem';
import type { Db, Transactional } from '../services/db';
import {
  checkIdempotencyKey,
  type MutationAnswer,
} from '../services/idempotency';
import {
  listMailTemplates,
  previewMailTemplate,
  resetMailTemplate,
  saveMailTemplate,
  type TemplateRefusal,
  type TestSendRefusal,
  testSendMailTemplate,
} from '../services/mailTemplates';
import { refuse, runOnce } from './catalogMutation';

/** Dependencies of the mail panel. */
interface MailTemplateDeps {
  /** Database with transactions, for the save and the reset. */
  db: Db & Transactional;
  /** Clock, for the keys of the writes. */
  now: () => Date;
}

/** The status and title of each refusal of the panel. */
const REFUSALS: Readonly<
  Record<TemplateRefusal | TestSendRefusal, { status: number; title: string }>
> = {
  TEMPLATE_NOT_FOUND: { status: 404, title: 'Unknown kind of mail' },
  TEMPLATE_LOCKED: { status: 403, title: 'This mail cannot be rewritten' },
  TEMPLATE_CONTENT_INVALID: {
    status: 400,
    title: 'Plain text only, in the fields of this mail',
  },
  TEMPLATE_TOKENS_INVALID: {
    status: 400,
    title: 'Use only the tokens of this mail, and every required one',
  },
  TEST_MAIL_RATE_LIMITED: {
    status: 429,
    title: 'Five tests an hour at most',
  },
};

/** The kind and language of a path, as strings the gate judges. */
function pairOf(request: FastifyRequest): {
  eventType: string;
  locale: string;
} {
  const params = mailTemplateParams.safeParse(request.params);
  // An over-long segment names no pair: the gate answers it as unknown.
  return params.success
    ? { eventType: params.data.event_type, locale: params.data.locale }
    : { eventType: '', locale: '' };
}

/** The key of a write, or the refusal already sent. */
function keyOf(request: FastifyRequest, reply: FastifyReply): string | null {
  const key = checkIdempotencyKey(request.headers['idempotency-key']);
  if (key.code === 'IDEMP_KEY_ACCEPTED') return key.key;
  refuse(reply, 400, 'Idempotency-Key required', key.code);
  return null;
}

/** A refusal of the panel as a problem. */
function refusalOf(code: TemplateRefusal | TestSendRefusal): MutationAnswer {
  const { status, title } = REFUSALS[code];
  return { status, body: problem(status, title, code) };
}

/** The answer of a save or a reset: the entry, or its refusal as a problem. */
function answerOf(outcome: TemplateRefusal | MailTemplate): MutationAnswer {
  if (typeof outcome === 'string') return refusalOf(outcome);
  return {
    status: 200,
    body: mailTemplateSavedSchema.parse({ template: outcome }),
  };
}

/**
 * Registers the routes of the mail panel.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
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

  app.post(
    '/v1/admin/mail/templates/:event_type/:locale/preview',
    async (request, reply) => {
      const { eventType, locale } = pairOf(request);
      const preview = await previewMailTemplate(
        eventType,
        locale,
        request.body
      );
      if (typeof preview === 'string') {
        const { status, title } = REFUSALS[preview];
        return refuse(reply, status, title, preview);
      }
      return mailTemplatePreviewSchema.parse(preview);
    }
  );

  app.put(
    '/v1/admin/mail/templates/:event_type/:locale',
    async (request, reply) => {
      const key = keyOf(request, reply);
      if (key === null) return reply;
      const { eventType, locale } = pairOf(request);
      return runOnce(deps, request, reply, key, async (tx, userId) =>
        answerOf(
          await saveMailTemplate(tx, eventType, locale, request.body, {
            userId,
            ip: request.ip,
          })
        )
      );
    }
  );

  app.post(
    '/v1/admin/mail/templates/:event_type/:locale/reset',
    async (request, reply) => {
      const key = keyOf(request, reply);
      if (key === null) return reply;
      const { eventType, locale } = pairOf(request);
      return runOnce(deps, request, reply, key, async (tx, userId) =>
        answerOf(
          await resetMailTemplate(tx, eventType, locale, {
            userId,
            ip: request.ip,
          })
        )
      );
    }
  );

  app.post(
    '/v1/admin/mail/templates/:event_type/:locale/test-send',
    async (request, reply) => {
      const key = keyOf(request, reply);
      if (key === null) return reply;
      const { eventType, locale } = pairOf(request);
      return runOnce(deps, request, reply, key, async (tx, userId) => {
        const outcome = await testSendMailTemplate(
          tx,
          eventType,
          locale,
          userId
        );
        if (outcome !== 'TEST_MAIL_QUEUED') return refusalOf(outcome);
        // The dispatcher wakes once the answer leaves; the queue holds the test until then.
        request.outboxQueued = true;
        return {
          status: 202,
          body: testMailQueuedSchema.parse({ code: outcome }),
        };
      });
    }
  );
}
