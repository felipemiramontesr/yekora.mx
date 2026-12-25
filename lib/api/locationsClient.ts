/**
 * Stores client (FC 131 F1): what `{area}tiendas/`, the store picker and the transfers ask
 * `/v1/admin/locations`. Any role of the staff reads its own stores and the directory; only one
 * with `locations:manage` creates or changes a store. The API decides, this client only carries
 * the request.
 *
 * Every request carries credentials (the session cookie) and every write an `Idempotency-Key`.
 * Answers are checked against the same schemas the API uses (lib/account/locationTypes.ts). Like
 * the other clients it never throws: offline, a timeout, an answer outside the contract or a
 * refusal become a typed reason, the refusal by its machine code (the problem's `detail`).
 *
 * @module
 */
import {
  type LocationChange,
  type LocationCreate,
  locationDirectorySchema,
  locationListSchema,
  locationSchema,
} from '@/lib/account/locationTypes';
import { consoleRequests, type TransportFailure } from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the console explains by name. */
const CODES = [
  'LOCATION_NOT_FOUND',
  'LOCATION_CODE_TAKEN',
  'LOCATION_HAS_ACTIVE_OPERATIONS',
  'WEB_LOCATION_INACTIVE',
  'WEB_FULFILLMENT_LOCATION_REQUIRED',
  'INVALID_REQUEST',
  'PERMISSION_DENIED',
] as const;

/** Why a request gave no usable answer. */
export type LocationsFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** One list request, and one write (POST or PATCH) with its key. */
const { list, write } = consoleRequests(CODES, TIMEOUT_MS);

/**
 * The stores the session may see: all of them for the owner and the administrators, the inactive
 * ones included; for anyone else the active ones they work in.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The stores, or why there are none.
 */
export function listLocations(fetchImpl: typeof fetch = fetch) {
  return list('/v1/admin/locations', {}, locationListSchema, fetchImpl);
}

/**
 * Every active store by name, also those the session does not work in: whom to ask for
 * merchandise, and what the store of a sale is called.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The stores, or why there are none.
 */
export function listLocationDirectory(fetchImpl: typeof fetch = fetch) {
  return list(
    '/v1/admin/locations/directory',
    {},
    locationDirectorySchema,
    fetchImpl
  );
}

/**
 * Creates a store. It is born inactive.
 *
 * @param input - Its short code and its name.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The store, or why it was not created.
 */
export function createLocation(
  input: LocationCreate,
  idempotencyKey: string,
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    '/v1/admin/locations',
    input,
    idempotencyKey,
    locationSchema,
    fetchImpl
  );
}

/**
 * Renames a store, switches it on or off, or makes it the one the online store sells from.
 *
 * @param id - The store.
 * @param change - What changes.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The store after it, or why nothing changed.
 */
export function updateLocation(
  id: number,
  change: LocationChange,
  idempotencyKey: string,
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'PATCH',
    `/v1/admin/locations/${id}`,
    change,
    idempotencyKey,
    locationSchema,
    fetchImpl
  );
}
