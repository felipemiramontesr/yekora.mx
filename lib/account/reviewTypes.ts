/**
 * The verified-purchase reviews (FC 094, K-39 part B): the shapes of `GET /v1/catalog/products/
 * :slug/reviews`, `/v1/account/reviews` and `/v1/admin/reviews`, shared by the API and the browser
 * (ADR 0008).
 *
 * A review is plain text, written by the account that bought and received the product, and shown
 * as first name and last initial. A moderator publishes, rejects (with a code of a closed catalog)
 * or hides it; no rating ever decides a moderation.
 *
 * @module
 */
import { z } from 'zod';
import { cursorFields, cursorPage, searchFields } from './cursorPage';

/** The four states of a review. */
export const REVIEW_STATUSES = [
  'PENDING',
  'PUBLISHED',
  'REJECTED',
  'HIDDEN',
] as const;

/** What a moderator may do to a review. */
const MODERATION_ACTIONS = ['APPROVE', 'REJECT', 'HIDE', 'RESTORE'] as const;

/** The reasons a review is rejected for: a closed catalog, never a free text on its own. */
export const REJECTION_CODES = [
  'SPAM',
  'OFFENSIVE',
  'PERSONAL_DATA',
  'OFF_TOPIC',
  'OTHER',
] as const;

/** The most reviews one page of the public list holds. */
const REVIEWS_PAGE_MAX = 50;

/** A product slug as the catalog stores it. */
const slugSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/** The star rating of a review: a whole number from 1 to 5. */
const ratingSchema = z.number().int().min(1).max(5);

/** Path of the public list of one product. */
export const productReviewsParams = z.object({ slug: slugSchema });

/** Path of one review. */
export const reviewIdParams = z.object({
  id: z.coerce.number().int().positive().max(4_294_967_295),
});

/** Query of the public list: the page and, optionally, one star filter. */
export const productReviewsQuery = z.strictObject({
  rating: z.coerce.number().int().min(1).max(5).optional(),
  ...cursorFields(REVIEWS_PAGE_MAX),
});

/** One published review as anyone sees it. */
export const publicReviewSchema = z.object({
  id: z.number().int().positive(),
  rating: ratingSchema,
  title: z.string(),
  body: z.string(),
  displayName: z.string(),
  verified: z.literal(true),
  createdAt: z.string(),
  /** The size or color its author bought, in both languages (FC 148); none for a loose product. */
  variant: z.object({ 'es-MX': z.string(), en: z.string() }).optional(),
});

/** The average, the count and how many reviews each star has. */
const reviewSummarySchema = z.object({
  averageRating: z.number().min(0).max(5),
  reviewCount: z.number().int().nonnegative(),
  distribution: z.object({
    1: z.number().int().nonnegative(),
    2: z.number().int().nonnegative(),
    3: z.number().int().nonnegative(),
    4: z.number().int().nonnegative(),
    5: z.number().int().nonnegative(),
  }),
});

/** One page of published reviews, newest first, with the summary of the whole product. */
export const productReviewsPageSchema = cursorPage(publicReviewSchema).extend({
  summary: reviewSummarySchema,
});

/** A review of the signed-in account, in any state. */
export const ownReviewSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string(),
  rating: ratingSchema,
  title: z.string(),
  body: z.string(),
  status: z.enum(REVIEW_STATUSES),
  rejectionCode: z.enum(REJECTION_CODES).nullable(),
  createdAt: z.string(),
  /** Until when the author may edit it: 30 days after it was written. */
  editableUntil: z.string(),
});

/** An order line the account may review now. */
const eligibleLineSchema = z.object({
  orderItemId: z.number().int().positive(),
  orderNumber: z.string(),
  slug: z.string(),
});

/** Answer of `GET /v1/account/reviews`: the account's reviews and the lines it may review. */
export const accountReviewsSchema = z.object({
  items: z.array(ownReviewSchema),
  eligible: z.array(eligibleLineSchema),
});

/** The text and the stars of a review, as typed; the gate judges the text. */
const reviewFields = {
  rating: ratingSchema,
  title: z.string().max(300),
  body: z.string().max(3000),
};

/** Body of `POST /v1/account/reviews`: the order line, the review and the anti-bot answer. */
export const reviewCreateSchema = z.strictObject({
  orderItemId: z.number().int().positive().max(4_294_967_295),
  ...reviewFields,
  altcha: z.string().min(1).max(2000).optional(),
});

/** Body of `PATCH /v1/account/reviews/:id`: the same fields, which send it back to moderation. */
export const reviewEditSchema = z.strictObject(reviewFields);

/** Answer of a write of the account: the review and where it stands. */
export const reviewSavedSchema = z.object({
  id: z.number().int().positive(),
  status: z.enum(REVIEW_STATUSES),
});

/** Query of `GET /v1/admin/reviews`: the queue of one state, or of all. */
export const adminReviewsQuery = z.strictObject({
  status: z.enum(REVIEW_STATUSES).optional(),
  ...cursorFields(REVIEWS_PAGE_MAX),
  /** Words to look for in anything a review of the queue shows (FC 105 F2). */
  ...searchFields,
});

/** One review as the moderator reads it. */
const adminReviewSchema = publicReviewSchema.omit({ verified: true }).extend({
  slug: z.string(),
  locale: z.string(),
  status: z.enum(REVIEW_STATUSES),
  rejectionCode: z.enum(REJECTION_CODES).nullable(),
  rejectionReason: z.string().nullable(),
  moderatedAt: z.string().nullable(),
});

/** One page of the moderation queue. */
export const adminReviewsPageSchema = cursorPage(adminReviewSchema);

/** Body of `PATCH /v1/admin/reviews/:id/moderate`. */
export const moderateReviewSchema = z.strictObject({
  action: z.enum(MODERATION_ACTIONS),
  rejectionCode: z.string().max(24).optional(),
  rejectionReason: z.string().max(300).optional(),
});

/** What a moderator may do, as the body names it. */
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

/** The most reviews one bulk approval takes (FC 125 T1.3): one page of the queue. */
export const MAX_BULK_APPROVE = REVIEWS_PAGE_MAX;

/** Body of `POST /v1/admin/reviews/bulk-approve` (FC 125 T1.3): 1 to 50 reviews to publish. */
export const bulkApproveReviewsSchema = z.strictObject({
  ids: z
    .array(z.number().int().positive().max(4_294_967_295))
    .min(1)
    .max(MAX_BULK_APPROVE),
});

/** Why one review of a bulk approval was left as it was. */
const BULK_SKIP_CODES = [
  'REVIEW_NOT_FOUND',
  'REVIEW_INVALID_TRANSITION',
] as const;

/**
 * Answer of a bulk approval (FC 125 T2.4): the reviews published, and the ones left untouched
 * because they do not exist or are no longer pending (another moderator got there first).
 */
export const bulkApproveReviewsResponseSchema = z.object({
  approved: z.array(z.number().int().positive()),
  skipped: z.array(
    z.object({
      id: z.number().int().positive(),
      code: z.enum(BULK_SKIP_CODES),
    })
  ),
});
