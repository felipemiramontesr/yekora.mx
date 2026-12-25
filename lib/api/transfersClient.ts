/**
 * Transfers client (FC 131 F1): what the tab «Traspasos» of `{area}inventario/` asks
 * `/v1/admin/inventory/transfers`. A session with `inventory:read` sees the transfers that leave or
 * reach a store it works in, and one with `inventory:write` asks for, sends, receives or cancels
 * them; the API decides every step, this client only carries the request.
 *
 * Every request carries credentials (the session cookie) and every write an `Idempotency-Key`.
 * Answers are checked against the same schemas the API uses (lib/account/transferTypes.ts). Like
 * the other clients it never throws: offline, a timeout, an answer outside the contract or a
 * refusal become a typed reason, the refusal by its machine code (the problem's `detail`).
 *
 * @module
 */
import {
  type TransferCreate,
  transferPageSchema,
  type TransferReceive,
  transferSchema,
  type TransferStatus,
} from '@/lib/account/transferTypes';
import { consoleRequests, type TransportFailure } from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** The transfers under the inventory. */
const PATH = '/v1/admin/inventory/transfers';

/** Refusals the tab explains by name. */
const CODES = [
  'TRANSFER_NOT_FOUND',
  'TRANSFER_STATUS_CONFLICT',
  'TRANSFER_LOCATION_INACTIVE',
  'TRANSFER_PRODUCT_NOT_FOUND',
  'TRANSFER_STOCK_INSUFFICIENT',
  'TRANSFER_FOUR_EYES_REQUIRED',
  'TRANSFER_QUANTITY_INVALID',
  'TRANSFER_NOTE_REQUIRED',
  'TRANSFER_VALIDATION_ERROR',
  'INV_REASON_INVALID',
  'INV_STOCK_CAP_EXCEEDED',
  'LOCATION_ACCESS_FORBIDDEN',
  'LOCATION_NOT_FOUND',
  'INVALID_CURSOR',
  'PERMISSION_DENIED',
] as const;

/** Why a request gave no usable answer. */
export type TransfersFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** One list request with its filters, and one write with its key. */
const { list, write } = consoleRequests(CODES, TIMEOUT_MS);

/** One write on the transfers. */
const post = (
  path: string,
  body: object,
  idempotencyKey: string,
  fetchImpl: typeof fetch
) =>
  write(
    'POST',
    `${PATH}${path}`,
    body,
    idempotencyKey,
    transferSchema,
    fetchImpl
  );

/**
 * One page of the transfers, newest first.
 *
 * @param filters - One stage, one store at either end, and where the previous page ended.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listTransfers(
  filters: { status?: TransferStatus; locationId?: number; cursor?: string },
  fetchImpl: typeof fetch = fetch
) {
  return list(
    PATH,
    {
      status: filters.status,
      locationId: filters.locationId?.toString(),
      cursor: filters.cursor,
    },
    transferPageSchema,
    fetchImpl
  );
}

/**
 * Asks to move merchandise from one store to another; nothing leaves yet.
 *
 * @param input - Both stores, why, and the units of each product.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The transfer, or why it was refused.
 */
export function requestTransfer(
  input: TransferCreate,
  idempotencyKey: string,
  fetchImpl: typeof fetch = fetch
) {
  return post('', input, idempotencyKey, fetchImpl);
}

/**
 * Takes a step that carries no data: sends the merchandise, or cancels a transfer not sent yet.
 *
 * @param id - The transfer.
 * @param step - `dispatch` or `cancel`.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The transfer after it, or why it was refused.
 */
export function stepTransfer(
  id: number,
  step: 'dispatch' | 'cancel',
  idempotencyKey: string,
  fetchImpl: typeof fetch = fetch
) {
  return post(`/${id}/${step}`, {}, idempotencyKey, fetchImpl);
}

/**
 * Receives a transfer: the units that arrived and, when some are missing, why.
 *
 * @param id - The transfer.
 * @param input - The units counted of every product, and the note.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The transfer after it, or why it was refused.
 */
export function receiveTransfer(
  id: number,
  input: TransferReceive,
  idempotencyKey: string,
  fetchImpl: typeof fetch = fetch
) {
  return post(`/${id}/receive`, input, idempotencyKey, fetchImpl);
}
