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
  type MovementRequest,
  movementPageSchema,
  movementRecordedSchema,
  type MovementType,
  stockPageSchema,
} from '@/lib/account/inventoryTypes';
import { sessionRequest, type TransportFailure } from './http';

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
  'INVALID_CURSOR',
  'PERMISSION_DENIED',
] as const;

/** Why a request gave no usable answer. */
export type InventoryFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** The refusal of an answer, by its machine code or its status. */
function refusal(status: number, body: unknown): InventoryFailure {
  if (status === 429) return 'rate_limited';
  const detail = (body as { detail?: unknown } | undefined)?.detail;
  return CODES.find((code) => code === detail) ?? 'unknown';
}

/** One list request with the filters that were given. */
function list<T>(
  path: string,
  filters: Record<string, string | undefined>,
  schema: z.ZodType<T>,
  fetchImpl: typeof fetch
) {
  const given = Object.entries(filters).filter(
    (entry): entry is [string, string] => Boolean(entry[1])
  );
  const query =
    given.length > 0 ? `?${new URLSearchParams(given).toString()}` : '';
  return sessionRequest(
    fetchImpl,
    `${path}${query}`,
    { method: 'GET', headers: { Accept: 'application/json' } },
    TIMEOUT_MS,
    schema,
    refusal
  );
}

/**
 * One page of the stock of every product, by name.
 *
 * @param filters - Text to search, only the low ones, and where the previous page ended.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listStock(
  filters: { q?: string; lowStockOnly?: boolean; cursor?: string },
  fetchImpl: typeof fetch = fetch
) {
  return list(
    '/v1/admin/inventory/summary',
    {
      q: filters.q,
      lowStockOnly: filters.lowStockOnly ? 'true' : undefined,
      cursor: filters.cursor,
    },
    stockPageSchema,
    fetchImpl
  );
}

/**
 * One page of the ledger, newest first.
 *
 * @param filters - One SKU, one kind of movement, and where the previous page ended.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listMovements(
  filters: { sku?: string; movementType?: MovementType; cursor?: string },
  fetchImpl: typeof fetch = fetch
) {
  return list(
    '/v1/admin/inventory/movements',
    {
      sku: filters.sku,
      movementType: filters.movementType,
      cursor: filters.cursor,
    },
    movementPageSchema,
    fetchImpl
  );
}

/**
 * Records a stock-in, shrinkage or adjustment.
 *
 * @param movement - The product, the kind, the signed units and the reason.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns What the movement left, or why it was refused.
 */
export function recordMovement(
  movement: MovementRequest,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return sessionRequest(
    fetchImpl,
    '/v1/admin/inventory/movements',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: movement,
    },
    TIMEOUT_MS,
    movementRecordedSchema,
    refusal
  );
}
