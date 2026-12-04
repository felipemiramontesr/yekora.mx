/**
 * CRM client (FC 087): what `{area}clientes/` asks `/v1/admin/crm/*`. Only a session with
 * `crm:read` gets the customers and the tags, and only one with `crm:write` writes a note or
 * creates, changes, gives or takes off a tag; the API decides, this client only carries the
 * request.
 *
 * Every request carries credentials (the session cookie) and every write an `Idempotency-Key`.
 * Answers are checked against the same schemas the API uses (lib/account/crmTypes.ts). Like the
 * other clients it never throws: offline, a timeout, an answer outside the contract or a refusal
 * become a typed reason, the refusal by its machine code (the problem's `detail`).
 *
 * @module
 */
import type { z } from 'zod';
import {
  crmCustomerDetailSchema,
  crmCustomerPageSchema,
  crmCustomerTagsSchema,
  crmNoteSchema,
  crmTagPageSchema,
  crmTagSchema,
  type CrmTagCreate,
  type CrmTagPatch,
} from '@/lib/account/crmTypes';
import {
  codedRefusal,
  sessionList,
  sessionRequest,
  type TransportFailure,
} from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the console explains by name. */
const CODES = [
  'CUSTOMER_NOT_FOUND',
  'CRM_TAG_NOT_FOUND',
  'CRM_TAG_SLUG_EXISTS',
  'CRM_TAG_ALREADY_ASSIGNED',
  'CUSTOMER_TAG_LINK_NOT_FOUND',
  'CRM_PAYLOAD_INVALID',
  'INVALID_CURSOR',
  'PERMISSION_DENIED',
  'SECOND_FACTOR_REQUIRED',
  'SESSION_INVALID_OR_EXPIRED',
] as const;

/** Why a request gave no usable answer. */
export type CrmFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** The refusal of an answer, by its machine code or its status. */
const refusal = codedRefusal(CODES);

/** One list request with the filters that were given. */
function list<T>(
  path: string,
  filters: Record<string, string | undefined>,
  schema: z.ZodType<T>,
  fetchImpl: typeof fetch
) {
  return sessionList(fetchImpl, path, filters, TIMEOUT_MS, schema, refusal);
}

/** One write with its key. */
function write<T>(
  method: 'POST' | 'PATCH',
  path: string,
  body: object,
  idempotencyKey: string,
  schema: z.ZodType<T>,
  fetchImpl: typeof fetch
) {
  return sessionRequest(
    fetchImpl,
    path,
    {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body,
    },
    TIMEOUT_MS,
    schema,
    refusal
  );
}

/** The path of one customer. */
const customerPath = (id: string) =>
  `/v1/admin/crm/customers/${encodeURIComponent(id)}`;

/**
 * One page of the customers, newest account first.
 *
 * @param filters - The tag, the consent, the start of the name or e-mail, and where the previous
 *   page ended.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listCustomers(
  filters: {
    tagSlug?: string;
    marketingOptIn?: boolean;
    search?: string;
    cursor?: string;
  },
  fetchImpl: typeof fetch = fetch
) {
  return list(
    '/v1/admin/crm/customers',
    {
      tagSlug: filters.tagSlug,
      marketingOptIn:
        filters.marketingOptIn === undefined
          ? undefined
          : String(filters.marketingOptIn),
      search: filters.search,
      cursor: filters.cursor,
    },
    crmCustomerPageSchema,
    fetchImpl
  );
}

/**
 * The 360° card of one customer, with one page of its notes.
 *
 * @param id - The customer.
 * @param cursor - Where the previous page of notes ended, or none for the newest.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The card, or why there is none.
 */
export function readCustomer(
  id: string,
  cursor?: string,
  fetchImpl: typeof fetch = fetch
) {
  return list(customerPath(id), { cursor }, crmCustomerDetailSchema, fetchImpl);
}

/**
 * Writes a note about a customer.
 *
 * @param id - The customer.
 * @param body - The text, 3 to 1000 characters.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The note, or why it was refused.
 */
export function addCustomerNote(
  id: string,
  body: string,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    `${customerPath(id)}/notes`,
    { body },
    idempotencyKey,
    crmNoteSchema,
    fetchImpl
  );
}

/**
 * Gives a customer an active tag.
 *
 * @param id - The customer.
 * @param tagId - The tag.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The tags the customer carries now, or why it was refused.
 */
export function assignCustomerTag(
  id: string,
  tagId: number,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    `${customerPath(id)}/tags`,
    { tagId },
    idempotencyKey,
    crmCustomerTagsSchema,
    fetchImpl
  );
}

/**
 * Takes a tag off a customer: a POST without a body, never a DELETE (804_AN).
 *
 * @param id - The customer.
 * @param tagId - The tag.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The tags the customer keeps, or why it was refused.
 */
export function removeCustomerTag(
  id: string,
  tagId: number,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    `${customerPath(id)}/tags/${tagId}/remove`,
    {},
    idempotencyKey,
    crmCustomerTagsSchema,
    fetchImpl
  );
}

/**
 * One page of the tags, by name.
 *
 * @param filters - Only the active ones, how many, and where the previous page ended.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listCrmTags(
  filters: { activeOnly?: boolean; limit?: number; cursor?: string },
  fetchImpl: typeof fetch = fetch
) {
  return list(
    '/v1/admin/crm/tags',
    {
      activeOnly: filters.activeOnly ? 'true' : undefined,
      limit: filters.limit === undefined ? undefined : String(filters.limit),
      cursor: filters.cursor,
    },
    crmTagPageSchema,
    fetchImpl
  );
}

/**
 * Creates a tag.
 *
 * @param tag - Its slug, its name and, optionally, its description.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The tag, or why it was refused.
 */
export function createCrmTag(
  tag: CrmTagCreate,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    '/v1/admin/crm/tags',
    tag,
    idempotencyKey,
    crmTagSchema,
    fetchImpl
  );
}

/**
 * Changes a tag's name or description, or retires or reactivates it; its slug never changes.
 *
 * @param id - The tag.
 * @param patch - What changes.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The tag, or why it was refused.
 */
export function patchCrmTag(
  id: number,
  patch: CrmTagPatch,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'PATCH',
    `/v1/admin/crm/tags/${id}`,
    patch,
    idempotencyKey,
    crmTagSchema,
    fetchImpl
  );
}
