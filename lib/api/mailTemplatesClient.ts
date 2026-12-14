/**
 * Client of the mail panel (FC 102): what `{area}correos/` asks `/v1/admin/mail/templates/*`.
 * The API decides who may read it and what may be rewritten; this client carries the request and
 * names a refusal by its machine code (the problem's `detail`).
 *
 * Like the other clients it never throws: offline, a timeout, an answer outside the contract or a
 * refusal become a typed reason.
 *
 * @module
 */
import {
  type MailTemplateDraft,
  mailTemplateListSchema,
  mailTemplatePreviewSchema,
  mailTemplateSavedSchema,
  testMailQueuedSchema,
} from '@/lib/account/mailTemplateTypes';
import { codedRefusal, consoleRequests, sessionRequest } from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the console explains by name. */
const CODES = [
  'PERMISSION_DENIED',
  'SECOND_FACTOR_REQUIRED',
  'SESSION_INVALID_OR_EXPIRED',
  'TEMPLATE_NOT_FOUND',
  'TEMPLATE_LOCKED',
  'TEMPLATE_CONTENT_INVALID',
  'TEMPLATE_TOKENS_INVALID',
] as const;

const { list, write } = consoleRequests(CODES, TIMEOUT_MS);

/** The refusals of every request of the panel, by their machine code. */
const refusal = codedRefusal(CODES);

/**
 * The refusal of a test (FC 102 T1.3): its own hourly limit by name, apart from the general limit
 * of the API, which answers 429 too but means a burst of requests, not five tests.
 */
function testRefusal(status: number, body: unknown) {
  const detail = (body as { detail?: unknown } | undefined)?.detail;
  return status === 429 && detail === 'TEST_MAIL_RATE_LIMITED'
    ? ('TEST_MAIL_RATE_LIMITED' as const)
    : refusal(status, body);
}

/** The path of one kind in one language. */
const pathOf = (eventType: string, locale: string) =>
  `/v1/admin/mail/templates/${encodeURIComponent(eventType)}/${encodeURIComponent(locale)}`;

/**
 * Every kind of mail in both languages, with its rules, its words and its preview. It changes
 * nothing.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The list, or why there is none.
 */
export function listMailTemplates(fetchImpl: typeof fetch = fetch) {
  return list(
    '/v1/admin/mail/templates',
    {},
    mailTemplateListSchema,
    fetchImpl
  );
}

/**
 * What a draft would send, rendered by the API with made-up data (FC 102 T1.4). Nothing is
 * saved, so it carries no `Idempotency-Key`.
 *
 * @param eventType - The kind of mail.
 * @param locale - The language.
 * @param draft - The words as the console holds them.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The subject and both bodies, or why there are none.
 */
export function previewMailTemplate(
  eventType: string,
  locale: string,
  draft: MailTemplateDraft,
  fetchImpl: typeof fetch = fetch
) {
  return sessionRequest(
    fetchImpl,
    `${pathOf(eventType, locale)}/preview`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: draft,
    },
    TIMEOUT_MS,
    mailTemplatePreviewSchema,
    refusal
  );
}

/**
 * Saves the store's words of one kind in one language (FC 102 T1.1), once per key.
 *
 * @param eventType - The kind of mail.
 * @param locale - The language.
 * @param draft - The words to save.
 * @param idempotencyKey - The key of this save; a retry reuses it.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The entry as saved, or why it was not.
 */
export function saveMailTemplate(
  eventType: string,
  locale: string,
  draft: MailTemplateDraft,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  // The shared console write knows POST and PATCH; a whole replacement goes by PUT here.
  return sessionRequest(
    fetchImpl,
    pathOf(eventType, locale),
    {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: draft,
    },
    TIMEOUT_MS,
    mailTemplateSavedSchema,
    refusal
  );
}

/**
 * Restores the default words of one kind in one language (FC 102 Enmienda 3), once per key.
 *
 * @param eventType - The kind of mail.
 * @param locale - The language.
 * @param idempotencyKey - The key of this reset; a retry reuses it.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The entry with its default words, or why it was not restored.
 */
export function resetMailTemplate(
  eventType: string,
  locale: string,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    `${pathOf(eventType, locale)}/reset`,
    {},
    idempotencyKey,
    mailTemplateSavedSchema,
    fetchImpl
  );
}

/**
 * Queues a test of one kind in one language to the person's own e-mail (FC 102 T1.3), with the
 * saved words and made-up data, once per key. The API names the address; this sends none.
 *
 * @param eventType - The kind of mail.
 * @param locale - The language.
 * @param idempotencyKey - The key of this test; a retry reuses it.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns That it was queued, or why it was not.
 */
export function testSendMailTemplate(
  eventType: string,
  locale: string,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return sessionRequest(
    fetchImpl,
    `${pathOf(eventType, locale)}/test-send`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: {},
    },
    TIMEOUT_MS,
    testMailQueuedSchema,
    testRefusal
  );
}
