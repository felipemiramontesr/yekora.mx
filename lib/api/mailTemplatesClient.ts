/**
 * Client of the mail panel (FC 102 F0): what `{area}correos/` asks `/v1/admin/mail/templates`.
 * The API decides who may read it and what may be rewritten; this client carries the request and
 * names a refusal by its machine code (the problem's `detail`).
 *
 * Like the other clients it never throws: offline, a timeout, an answer outside the contract or a
 * refusal become a typed reason.
 *
 * @module
 */
import { mailTemplateListSchema } from '@/lib/account/mailTemplateTypes';
import { consoleRequests } from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the console explains by name. */
const CODES = [
  'PERMISSION_DENIED',
  'SECOND_FACTOR_REQUIRED',
  'SESSION_INVALID_OR_EXPIRED',
] as const;

const { list } = consoleRequests(CODES, TIMEOUT_MS);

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
