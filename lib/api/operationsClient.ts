/**
 * Client of the operations console (FC 099 F0): what `{area}operacion/` asks of the payments mode.
 * The API decides every rule (who may ask, the owner alone confirms, the phrase, the second factor,
 * three attempts, ten minutes); this client carries the request and names a refusal by its machine
 * code (the problem's `detail`).
 *
 * Like the other clients it never throws: offline, a timeout, an answer outside the contract or a
 * refusal become a typed reason.
 *
 * @module
 */
import {
  paymentModeApprovalSchema,
  paymentModeHistorySchema,
  paymentModeTicketSchema,
} from '@/lib/account/paymentsBunkerTypes';
import { paymentsHealthSchema } from '@/lib/account/paymentsHealthTypes';
import { consoleRequests, type TransportFailure } from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the console explains by name (FC 075 T1.1 and the guard). */
const CODES = [
  'SWITCH_TARGET_UNCHANGED',
  'SWITCH_CHALLENGE_INVALID',
  'SWITCH_PHRASE_MISMATCH',
  'SWITCH_TOTP_FAILED',
  'SWITCH_OWNER_REQUIRED',
  'INVALID_REQUEST',
  'PERMISSION_DENIED',
  'SECOND_FACTOR_REQUIRED',
  'SESSION_INVALID_OR_EXPIRED',
] as const;

/** Why a request gave no usable answer. */
export type OperationsFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

const { list, write } = consoleRequests(CODES, TIMEOUT_MS);

/**
 * The payments mode and whether each processor answers (`orders:read`). It changes nothing.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The health, or why there is none.
 */
export function readPaymentsHealth(fetchImpl: typeof fetch = fetch) {
  return list('/v1/admin/payments/health', {}, paymentsHealthSchema, fetchImpl);
}

/**
 * The mode of the API, the approval waiting for its redeploy and the latest ten tickets.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The history, or why there is none.
 */
export function readModeHistory(fetchImpl: typeof fetch = fetch) {
  return list(
    '/v1/admin/payments/mode/history',
    {},
    paymentModeHistorySchema,
    fetchImpl
  );
}

/**
 * Asks to change the payments mode: a ticket the owner confirms within ten minutes.
 *
 * @param targetMode - The mode asked for.
 * @param reason - Why, in a few words.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The ticket, or why it was refused.
 */
export function prepareModeChange(
  targetMode: 'sandbox' | 'live',
  reason: string,
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    '/v1/admin/payments/mode/prepare',
    { targetMode, reason },
    crypto.randomUUID(),
    paymentModeTicketSchema,
    fetchImpl
  );
}

/**
 * Confirms a ticket with the canonical phrase and the code of the authenticator: an approval the
 * start of the API demands. The mode of the running API does not change.
 *
 * @param challengeId - The ticket.
 * @param confirmationPhrase - The words the owner types.
 * @param totpCode - The six digits of the authenticator.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The approval, or why it was refused.
 */
export function confirmModeChange(
  challengeId: string,
  confirmationPhrase: string,
  totpCode: string,
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    '/v1/admin/payments/mode/confirm',
    { challengeId, confirmationPhrase, totpCode },
    crypto.randomUUID(),
    paymentModeApprovalSchema,
    fetchImpl
  );
}
