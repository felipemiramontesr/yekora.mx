/**
 * Client of the retention console (FC 095 F2): what `{area}retencion/` asks
 * `/v1/admin/retention/*`. The API decides every rule (the term of ten years, who may erase, what
 * is held, the backup that must exist); this client carries the request and names a refusal by
 * its machine code (the problem's `detail`).
 *
 * Every write carries a fresh `Idempotency-Key`. Like the other clients it never throws: offline,
 * a timeout, an answer outside the contract or a refusal become a typed reason.
 *
 * @module
 */
import type { z } from 'zod';
import {
  legalHoldSavedSchema,
  retentionPreviewSchema,
  retentionPurgedSchema,
} from '@/lib/account/retentionTypes';
import { consoleRequests, type TransportFailure } from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the console explains by name. */
const CODES = [
  'RETENTION_BACKUP_NOT_CONFIRMED',
  'LEGAL_HOLD_REASON_REQUIRED',
  'ORDER_NOT_FOUND',
  'PERMISSION_DENIED',
  'SECOND_FACTOR_REQUIRED',
  'SESSION_INVALID_OR_EXPIRED',
] as const;

/** Why a request gave no usable answer. */
export type RetentionFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** The orders that finished their term, as the preview counts them. */
export type RetentionPreview = z.infer<typeof retentionPreviewSchema>;

const { list, write } = consoleRequests(CODES, TIMEOUT_MS);

/**
 * The preview of the orders that may be erased now: how many, since when and which. It changes
 * nothing.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The preview, or why there is none.
 */
export function previewRetention(fetchImpl: typeof fetch = fetch) {
  return list(
    '/v1/admin/retention/preview',
    {},
    retentionPreviewSchema,
    fetchImpl
  );
}

/**
 * Puts a legal hold on an order, or lifts it. A held order is never erased, whatever its age.
 *
 * @param orderNumber - The public number of the order.
 * @param hold - True to hold it, false to lift the hold.
 * @param reason - Why it is held; required to hold it.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The order as it stands, or why it was refused.
 */
export function setLegalHold(
  orderNumber: string,
  hold: boolean,
  reason: string,
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'PATCH',
    `/v1/admin/retention/orders/${encodeURIComponent(orderNumber)}/legal-hold`,
    { hold, ...(reason === '' ? {} : { reason }) },
    crypto.randomUUID(),
    legalHoldSavedSchema,
    fetchImpl
  );
}

/**
 * Erases, for good, one batch of the orders that finished their term. The API refuses it unless
 * the owner confirms that a recent backup exists.
 *
 * @param confirmBackupTaken - The owner's confirmation of the backup.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns How many orders were erased, or why it was refused.
 */
export function purgeRetention(
  confirmBackupTaken: boolean,
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    '/v1/admin/retention/purge',
    { confirmBackupTaken },
    crypto.randomUUID(),
    retentionPurgedSchema,
    fetchImpl
  );
}
