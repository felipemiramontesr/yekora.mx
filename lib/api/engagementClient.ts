/**
 * Client of the wishlist and the stock alerts (FC 093 F2): what the product pages and
 * `{area}deseos/` ask `/v1/account/wishlist` and `/v1/account/stock-alerts`. Only a session
 * reaches them; the API decides every rule (the caps, which product may ask for an alert), this
 * client carries the request and names a refusal by its machine code (the problem's `detail`).
 * Every write carries an `Idempotency-Key`, and like the other clients it never throws.
 *
 * @module
 */
import { z } from 'zod';
import {
  engagementListSchema,
  engagementSavedSchema,
} from '@/lib/account/engagementTypes';
import { codedRefusal, sessionRequest, type TransportFailure } from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the pages explain by name. */
const CODES = [
  'PRODUCT_NOT_FOUND',
  'ENGAGEMENT_PRODUCT_INELIGIBLE',
  'ENGAGEMENT_CAP_REACHED',
  'SESSION_INVALID_OR_EXPIRED',
] as const;

/** Why a request gave no usable answer. */
export type EngagementFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** The two lists of the account. */
export type EngagementList = 'wishlist' | 'stock-alerts';

const refusal = codedRefusal(CODES);

/** The path of a list, or of one product in it. */
const pathOf = (list: EngagementList, slug?: string) => {
  const base = `/v1/account/${list}`;
  return slug === undefined ? base : `${base}/${encodeURIComponent(slug)}`;
};

/**
 * What the account saved, or waits for, newest first.
 *
 * @param list - The wishlist or the stock alerts.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The slugs with the day they were added, or why there are none.
 */
export function listEngagement(
  list: EngagementList,
  fetchImpl: typeof fetch = fetch
) {
  return sessionRequest(
    fetchImpl,
    pathOf(list),
    { method: 'GET', headers: { Accept: 'application/json' } },
    TIMEOUT_MS,
    engagementListSchema,
    refusal
  );
}

/**
 * Saves a product, or asks to be told when it is back. Asking twice answers the same.
 *
 * @param list - The wishlist or the stock alerts.
 * @param slug - The product.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns `{ saved: true }`, or why not.
 */
export function addEngagement(
  list: EngagementList,
  slug: string,
  fetchImpl: typeof fetch = fetch
) {
  return sessionRequest(
    fetchImpl,
    pathOf(list, slug),
    {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
    },
    TIMEOUT_MS,
    engagementSavedSchema,
    refusal
  );
}

/**
 * Takes a product out; one that was not there is not an error.
 *
 * @param list - The wishlist or the stock alerts.
 * @param slug - The product.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Nothing (the API answers 204), or why not.
 */
export function removeEngagement(
  list: EngagementList,
  slug: string,
  fetchImpl: typeof fetch = fetch
) {
  return sessionRequest(
    fetchImpl,
    pathOf(list, slug),
    {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
    },
    TIMEOUT_MS,
    z.undefined(),
    refusal
  );
}
