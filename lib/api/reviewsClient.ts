/**
 * Client of the reviews (FC 094 F2): what the product page, `{area}resenas/` and the moderation
 * console ask `/v1/catalog/products/:slug/reviews`, `/v1/account/reviews` and
 * `/v1/admin/reviews`. The API decides every rule (who may review, the text, the window of
 * edition, who may moderate); this client carries the request and names a refusal by its machine
 * code (the problem's `detail`).
 *
 * Every write carries a fresh `Idempotency-Key`, and a new review also an anti-bot proof solved
 * here, so the page never handles it. Like the other clients it never throws: offline, a timeout,
 * an answer outside the contract or a refusal become a typed reason.
 *
 * @module
 */
import type { z } from 'zod';
import { botChallengeSchema } from '@/lib/account/authTypes';
import { solveBotChallenge } from '@/lib/account/botSolver';
import {
  accountReviewsSchema,
  adminReviewsPageSchema,
  bulkApproveReviewsResponseSchema,
  productReviewsPageSchema,
  reviewSavedSchema,
} from '@/lib/account/reviewTypes';
import { consoleRequests, sessionRequest, type TransportFailure } from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the pages explain by name. */
const CODES = [
  'REVIEW_ORDER_NOT_OWNED',
  'REVIEW_ORDER_NOT_DELIVERED',
  'REVIEW_LINE_REFUNDED',
  'REVIEW_PRODUCT_ALREADY_REVIEWED',
  'REVIEW_TEXT_LENGTH',
  'REVIEW_TEXT_NOT_PLAIN',
  'REVIEW_NOT_FOUND',
  'REVIEW_EDIT_NOT_ALLOWED',
  'REVIEW_EDIT_WINDOW_CLOSED',
  'REVIEW_MODERATION_FORBIDDEN',
  'REVIEW_INVALID_TRANSITION',
  'REVIEW_REASON_REQUIRED',
  'BOT_CHALLENGE_FAILED',
  'PRODUCT_NOT_FOUND',
  'PERMISSION_DENIED',
  'SECOND_FACTOR_REQUIRED',
  'SESSION_INVALID_OR_EXPIRED',
] as const;

/** Why a request gave no usable answer. */
export type ReviewsFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** A review of the account, in any state. */
export type OwnReview = z.infer<typeof accountReviewsSchema>['items'][number];

/** An order line the account may review now. */
export type EligibleLine = z.infer<
  typeof accountReviewsSchema
>['eligible'][number];

/** A review as the moderator reads it. */
export type AdminReview = z.infer<
  typeof adminReviewsPageSchema
>['items'][number];

/** The text and the stars of a review. */
export interface ReviewDraft {
  /** Whole stars, 1 to 5. */
  rating: number;
  /** Short headline. */
  title: string;
  /** The opinion. */
  body: string;
}

/** What a moderator decides about a review. */
export interface ModerationDecision {
  /** The transition. */
  action: 'APPROVE' | 'REJECT' | 'HIDE' | 'RESTORE';
  /** The closed reason of a rejection. */
  rejectionCode?: string;
  /** The note that goes with the reason `OTHER`. */
  rejectionReason?: string;
}

const { list, write } = consoleRequests(CODES, TIMEOUT_MS);

/**
 * One page of the published reviews of a product, newest first, optionally of one star count.
 *
 * @param slug - The product.
 * @param filters - The star filter and where the previous page ended.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page with the summary of the product, or why there is none.
 */
export function listProductReviews(
  slug: string,
  filters: { rating?: number; cursor?: string } = {},
  fetchImpl: typeof fetch = fetch
) {
  return list(
    `/v1/catalog/products/${encodeURIComponent(slug)}/reviews`,
    {
      rating: filters.rating === undefined ? undefined : String(filters.rating),
      cursor: filters.cursor,
    },
    productReviewsPageSchema,
    fetchImpl
  );
}

/**
 * The reviews of the account and the order lines it may still review.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Both lists, or why there are none.
 */
export function listOwnReviews(fetchImpl: typeof fetch = fetch) {
  return list('/v1/account/reviews', {}, accountReviewsSchema, fetchImpl);
}

/**
 * Writes a review of a delivered order line. The anti-bot proof is fetched and solved first; a
 * challenge no number solves can only be forged, so it reads as an answer outside the contract.
 *
 * @param orderItemId - The line of the order.
 * @param draft - Stars, headline and opinion.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The review waiting for moderation, or why it was refused.
 */
export async function createReview(
  orderItemId: number,
  draft: ReviewDraft,
  fetchImpl: typeof fetch = fetch
) {
  const challenge = await sessionRequest(
    fetchImpl,
    '/v1/auth/bot-challenge',
    { method: 'GET', headers: { Accept: 'application/json' } },
    TIMEOUT_MS,
    botChallengeSchema,
    (): ReviewsFailure => 'unknown'
  );
  if (!challenge.ok) return challenge;
  const altcha = await solveBotChallenge(challenge.data);
  if (altcha === null)
    return { ok: false as const, reason: 'invalid' as const };
  return write(
    'POST',
    '/v1/account/reviews',
    { orderItemId, ...draft, altcha },
    crypto.randomUUID(),
    reviewSavedSchema,
    fetchImpl
  );
}

/**
 * Edits a review of the account; it goes back to moderation.
 *
 * @param id - The review.
 * @param draft - The new stars, headline and opinion.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The review waiting again, or why it was refused.
 */
export function editReview(
  id: number,
  draft: ReviewDraft,
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'PATCH',
    `/v1/account/reviews/${id}`,
    draft,
    crypto.randomUUID(),
    reviewSavedSchema,
    fetchImpl
  );
}

/**
 * One page of the moderation queue, oldest first.
 *
 * @param filters - One state, or all, what was searched (FC 105 F2; the language goes only with
 *   words) and where the previous page ended.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listReviewQueue(
  filters: { status?: string; q?: string; lang?: string; cursor?: string } = {},
  fetchImpl: typeof fetch = fetch
) {
  return list(
    '/v1/admin/reviews',
    {
      status: filters.status,
      q: filters.q,
      lang: filters.q ? filters.lang : undefined,
      cursor: filters.cursor,
    },
    adminReviewsPageSchema,
    fetchImpl
  );
}

/**
 * Approves, rejects, hides or restores a review.
 *
 * @param id - The review.
 * @param decision - The transition and, for a rejection, its reason.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The review as it stands, or why it was refused.
 */
export function moderateReview(
  id: number,
  decision: ModerationDecision,
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'PATCH',
    `/v1/admin/reviews/${id}/moderate`,
    decision,
    crypto.randomUUID(),
    reviewSavedSchema,
    fetchImpl
  );
}

/**
 * Publishes up to 50 pending reviews in one request (FC 125 T1.3), with one `Idempotency-Key`
 * for the whole batch. The answer names the ones published and the ones left as they were.
 *
 * @param ids - The reviews, 1 to 50.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The ids published and skipped, or why the batch was refused.
 */
export function bulkApproveReviews(
  ids: readonly number[],
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    '/v1/admin/reviews/bulk-approve',
    { ids },
    crypto.randomUUID(),
    bulkApproveReviewsResponseSchema,
    fetchImpl
  );
}
