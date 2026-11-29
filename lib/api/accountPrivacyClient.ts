/**
 * Client of the privacy section of the account (FC 080 F2): the copy of one's data, the consent to
 * marketing mail and the cancellation of the account. The API decides every rule; this client only
 * carries the request and names a refusal by its machine code (the problem's `detail`). A
 * cancellation refused because something is still open answers which things those are.
 *
 * Like the other clients it never throws.
 *
 * @module
 */
import type { z } from 'zod';
import {
  accountCancelledSchema,
  type cancelAccountRequestSchema,
  type PendingOperations,
  pendingOperationsSchema,
  preferencesSavedSchema,
  privacyExportSchema,
  privacyPreferencesSchema,
} from '@/lib/account/privacyTypes';
import { sessionRequest, type TransportFailure } from './http';

/** The copy of one's data is built row by row, and the API may be waking from sleep (FC 028). */
const TIMEOUT_MS = 60_000;

/** Refusals the section explains by name. */
const CODES = [
  'INACTIVE_ACCOUNT',
  'EXPORT_RATE_LIMIT_EXCEEDED',
  'EXPORT_ASSEMBLY_FAILED',
  'INVALID_PREFERENCE_PAYLOAD',
  'PREFERENCE_PERSISTENCE_FAILED',
  'STAFF_ACCOUNT_CANCELLATION_FORBIDDEN',
  'INVALID_CURRENT_PASSWORD',
  'INVALID_2FA_CODE',
  'INVALID_CONFIRMATION_PHRASE',
  'INVALID_REQUEST',
  'AUTH_UNAVAILABLE',
  'SECOND_FACTOR_REQUIRED',
  'SESSION_INVALID_OR_EXPIRED',
] as const;

/** A refusal that says what is still open of the account (T2.7). */
interface StillOpen {
  pending: PendingOperations;
}

/** Why a request gave no usable answer. */
export type PrivacyFailure =
  | (typeof CODES)[number]
  | 'rate_limited'
  | 'unknown'
  | TransportFailure
  | StillOpen;

/** The refusal of an answer, by its machine code or its status. */
function refusal(
  status: number,
  body: unknown
): Exclude<PrivacyFailure, TransportFailure> {
  const detail = (body as { detail?: unknown } | undefined)?.detail;
  if (detail === 'PENDING_OPERATIONS_ACTIVE') {
    const open = pendingOperationsSchema.safeParse(body);
    return open.success ? { pending: open.data } : 'unknown';
  }
  const known = CODES.find((code) => code === detail);
  // The limit of copies answers 429 with its own code; any other 429 is the limit of tries.
  return known ?? (status === 429 ? 'rate_limited' : 'unknown');
}

/** One request with the session cookie. */
function request<T>(
  path: string,
  schema: z.ZodType<T>,
  fetchImpl: typeof fetch,
  write: { method: 'POST' | 'PATCH'; body: object } | null = null
) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (write) headers['Content-Type'] = 'application/json';
  return sessionRequest(
    fetchImpl,
    `/v1/account/privacy/${path}`,
    { method: write?.method ?? 'GET', headers, body: write?.body },
    TIMEOUT_MS,
    schema,
    refusal
  );
}

/**
 * Asks for the copy of everything the store keeps of the account.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The copy, or why not.
 */
export function downloadData(fetchImpl: typeof fetch = fetch) {
  return request('export', privacyExportSchema, fetchImpl);
}

/**
 * Reads the consent to marketing mail.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The preference, or why not.
 */
export function readPreferences(fetchImpl: typeof fetch = fetch) {
  return request('preferences', privacyPreferencesSchema, fetchImpl);
}

/**
 * Gives or takes back the consent to marketing mail.
 *
 * @param marketingOptIn - The answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The stored preference, or why not.
 */
export function savePreferences(
  marketingOptIn: boolean,
  fetchImpl: typeof fetch = fetch
) {
  return request('preferences', preferencesSavedSchema, fetchImpl, {
    method: 'PATCH',
    body: { marketingOptIn },
  });
}

/**
 * Cancels the account of the session.
 *
 * @param body - The password, the second factor if the account has one, and the typed words.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Whether it was cancelled, or why not.
 */
export function cancelAccount(
  body: z.input<typeof cancelAccountRequestSchema>,
  fetchImpl: typeof fetch = fetch
) {
  return request('cancel-account', accountCancelledSchema, fetchImpl, {
    method: 'POST',
    body,
  });
}
