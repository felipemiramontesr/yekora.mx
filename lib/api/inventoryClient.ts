/**
 * Inventory client (FC 084): what `{area}inventario/` asks `/v1/admin/inventory/*`. Only a
 * session with `inventory:read` gets a list and only one with `inventory:write` records a
 * movement; the API decides, this client only carries the request.
 *
 * Every request carries credentials (the session cookie) and every write an `Idempotency-Key`.
 * Answers are checked against the same schemas the API uses (lib/account/inventoryTypes.ts).
 * Like the other clients it never throws: offline, a timeout, an answer outside the contract or
 * a refusal become a typed reason, the refusal by its machine code (the problem's `detail`).
 *
 * @module
 */
import type { z } from 'zod';
import {
  type BatchReceive,
  batchReceivedSchema,
  type MovementRequest,
  movementPageSchema,
  movementRecordedSchema,
  type MovementType,
  stockPageSchema,
} from '@/lib/account/inventoryTypes';
import {
  codedRefusal,
  sessionList,
  sessionRequest,
  type TransportFailure,
} from './http';

/** The most rows the API gives in a page: a family of many sizes fits in few of them (FC 148). */
const STOCK_PAGE = '100';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the console explains by name. */
const CODES = [
  'INV_PRODUCT_NOT_FOUND',
  'INV_STOCK_NEGATIVE_REJECT',
  'INV_STOCK_BELOW_RESERVED',
  'INV_STOCK_CAP_EXCEEDED',
  'INV_REASON_INVALID',
  'INV_VALIDATION_ERROR',
  'LOCATION_REQUIRED',
  'LOCATION_NOT_FOUND',
  'LOCATION_ACCESS_FORBIDDEN',
  'INVALID_CURSOR',
  'PERMISSION_DENIED',
] as const;

/** Why a request gave no usable answer. */
export type InventoryFailure =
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

/**
 * One page of the stock of every product, by name.
 *
 * @param filters - Text to search with the language of its words (FC 105 F2), only the low ones,
 *   one store (every one the person reaches without it, FC 131) and where the previous page ended.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listStock(
  filters: {
    q?: string;
    lang?: string;
    lowStockOnly?: boolean;
    locationId?: number;
    cursor?: string;
  },
  fetchImpl: typeof fetch = fetch
) {
  return list(
    '/v1/admin/inventory/summary',
    {
      q: filters.q,
      lang: filters.q ? filters.lang : undefined,
      lowStockOnly: filters.lowStockOnly ? 'true' : undefined,
      locationId: filters.locationId?.toString(),
      limit: STOCK_PAGE,
      cursor: filters.cursor,
    },
    stockPageSchema,
    fetchImpl
  );
}

/**
 * One page of the ledger, newest first.
 *
 * @param filters - One SKU, one kind of movement, the search with the language of its words
 *   (FC 105 F2), one store (FC 131), and where the previous page ended.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listMovements(
  filters: {
    sku?: string;
    movementType?: MovementType;
    locationId?: number;
    q?: string;
    lang?: string;
    cursor?: string;
  },
  fetchImpl: typeof fetch = fetch
) {
  return list(
    '/v1/admin/inventory/movements',
    {
      sku: filters.sku,
      q: filters.q,
      lang: filters.q ? filters.lang : undefined,
      movementType: filters.movementType,
      locationId: filters.locationId?.toString(),
      cursor: filters.cursor,
    },
    movementPageSchema,
    fetchImpl
  );
}

/** One write of the inventory, under its key. */
function write<T>(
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
      method: 'POST',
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

/**
 * Receives the merchandise of a whole grid in one store: all of it enters, or none (FC 148 T1.5).
 *
 * @param batch - The units of each product, the reason and the store.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns What it left of each product, or why it was refused.
 */
export function receiveBatch(
  batch: BatchReceive,
  idempotencyKey: string,
  fetchImpl: typeof fetch = fetch
) {
  return write(
    '/v1/admin/inventory/adjustments/batch',
    batch,
    idempotencyKey,
    batchReceivedSchema,
    fetchImpl
  );
}

/**
 * Records a stock-in, shrinkage or adjustment.
 *
 * @param movement - The product, the kind, the signed units, the reason and the store.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns What the movement left, or why it was refused.
 */
export function recordMovement(
  movement: MovementRequest,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    '/v1/admin/inventory/movements',
    movement,
    idempotencyKey,
    movementRecordedSchema,
    fetchImpl
  );
}
