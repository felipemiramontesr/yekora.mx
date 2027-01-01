/**
 * The verified-purchase reviews on the database (FC 094, K-39 part B).
 *
 * A review belongs to one order line of a delivered order that was not refunded, written by the
 * account that bought it, once per account and product (T1.1). It starts `PENDING`; a moderator
 * publishes, rejects or hides it (T1.2) and no rating ever decides that. The author may edit it
 * for 30 days after it was written, and every edit sends it back to moderation. When the account
 * is cancelled the review stays, with its rating and text, as «Cliente verificado» / «Verified
 * buyer» (LFPDPPP). The pure decisions live in `reviewGates`; this module keeps and reads.
 *
 * @module
 */
import type {
  ModerationAction,
  REJECTION_CODES,
  REVIEW_STATUSES,
} from '../../../../lib/account/reviewTypes';
import {
  evaluateReviewEligibility,
  evaluateReviewModeration,
  formatReviewerDisplayName,
  roundReviewAverage,
  validateReviewText,
} from '../lib/reviewGates';
import { pageOf } from '../lib/keyset';
import { codesShowing } from '../lib/searchLabels';
import { judgeSearch } from '../lib/likePattern';
import { recordAudit } from './audit';
import type { Db, TxQuery } from './db';

/** Why a write of the reviews changed nothing. */
export type ReviewRefusal =
  | 'REVIEW_ORDER_NOT_OWNED'
  | 'REVIEW_ORDER_NOT_DELIVERED'
  | 'REVIEW_LINE_REFUNDED'
  | 'REVIEW_PRODUCT_ALREADY_REVIEWED'
  | 'REVIEW_TEXT_LENGTH'
  | 'REVIEW_TEXT_NOT_PLAIN'
  | 'REVIEW_NOT_FOUND'
  | 'REVIEW_EDIT_NOT_ALLOWED'
  | 'REVIEW_EDIT_WINDOW_CLOSED'
  | 'REVIEW_MODERATION_FORBIDDEN'
  | 'REVIEW_INVALID_TRANSITION'
  | 'REVIEW_REASON_REQUIRED';

/** The days the author may edit a review, counted from when it was written (T2.4). */
const EDIT_WINDOW_DAYS = 30;

const DAY_MS = 86_400_000;

const iso = (value: Date) => new Date(value).toISOString();

/** The state of a review. */
type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** One review written or edited: where it stands. */
interface ReviewSaved {
  id: number;
  status: ReviewStatus;
}

/** What an account types to write or edit a review. */
interface ReviewDraft {
  rating: number;
  title: string;
  body: string;
}

/**
 * Writes a review (T1.1, T2.2). The account row is locked first, so two requests of the same
 * account cannot both pass «one review per product».
 *
 * @param tx - Transaction.
 * @param input - The account and the line it reviews; its name and language are read here.
 * @returns The review, which waits for moderation, or the first refusal.
 */
export async function createReview(
  tx: TxQuery,
  input: ReviewDraft & { userId: string; orderItemId: number }
): Promise<ReviewSaved | ReviewRefusal> {
  const text = validateReviewText(input.title, input.body);
  if (!text.ok) return text.code;
  const [account] = await tx.query<{
    full_name: string;
    preferred_locale: string;
  }>('SELECT full_name, preferred_locale FROM users WHERE id = ? FOR UPDATE', [
    input.userId,
  ]);
  const [line] = await tx.query<{
    product_id: number;
    owner: string | null;
    status: string;
    refunded: number;
    reviewed: number;
  }>(
    "SELECT oi.product_id, o.user_id AS owner, os.code AS status, (SELECT COUNT(*) FROM order_return_items ri JOIN order_returns r ON r.id = ri.return_id WHERE ri.order_item_id = oi.id AND r.status = 'REFUNDED') AS refunded, (SELECT COUNT(*) FROM product_reviews x WHERE x.user_id = ? AND x.product_id = oi.product_id) AS reviewed FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN order_statuses os ON os.id = o.status_id WHERE oi.id = ?",
    [input.userId, input.orderItemId]
  );
  const verdict = evaluateReviewEligibility({
    ownsOrderItem: line?.owner === input.userId,
    orderDelivered: line?.status === 'DELIVERED',
    lineNotRefunded: Number(line?.refunded) === 0,
    noPriorProductReview: Number(line?.reviewed) === 0,
  });
  if (!verdict.allowed || line === undefined) {
    return verdict.code as ReviewRefusal;
  }
  const inserted = await tx.query(
    'INSERT INTO product_reviews (product_id, order_item_id, user_id, rating, title, body, display_name, locale) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [
      line.product_id,
      input.orderItemId,
      input.userId,
      input.rating,
      input.title.trim(),
      input.body.trim(),
      formatReviewerDisplayName(account?.full_name ?? ''),
      account?.preferred_locale === 'en' ? 'en' : 'es-MX',
    ]
  );
  return {
    id: (inserted as unknown as { insertId: number }).insertId,
    status: 'PENDING',
  };
}

/**
 * Edits the author's own review (T2.4): only within 30 days of when it was written, never one a
 * moderator hid, and it goes back to `PENDING` whatever state it was in.
 *
 * @param tx - Transaction.
 * @param input - The account, the review and the new text.
 * @param now - Clock.
 * @returns The review, waiting again, or the refusal.
 */
export async function editReview(
  tx: TxQuery,
  input: ReviewDraft & { userId: string; id: number },
  now: Date
): Promise<ReviewSaved | ReviewRefusal> {
  const text = validateReviewText(input.title, input.body);
  if (!text.ok) return text.code;
  const [review] = await tx.query<{ status: string; created_at: Date }>(
    'SELECT status, created_at FROM product_reviews WHERE id = ? AND user_id = ? FOR UPDATE',
    [input.id, input.userId]
  );
  if (review === undefined) return 'REVIEW_NOT_FOUND';
  if (review.status === 'HIDDEN') return 'REVIEW_EDIT_NOT_ALLOWED';
  const age = now.getTime() - new Date(review.created_at).getTime();
  if (age > EDIT_WINDOW_DAYS * DAY_MS) return 'REVIEW_EDIT_WINDOW_CLOSED';
  await tx.query(
    "UPDATE product_reviews SET rating = ?, title = ?, body = ?, status = 'PENDING', rejection_code = NULL, rejection_reason = NULL, moderated_by = NULL, moderated_at = NULL WHERE id = ?",
    [input.rating, input.title.trim(), input.body.trim(), input.id]
  );
  return { id: input.id, status: 'PENDING' };
}

/** One review of the account, as the database holds it. */
interface OwnRow {
  id: number;
  slug: string;
  rating: number;
  title: string;
  body: string;
  status: ReviewStatus;
  rejection_code: (typeof REJECTION_CODES)[number] | null;
  created_at: Date;
}

/**
 * The reviews of an account, in any state, newest first.
 *
 * @param db - Database port.
 * @param userId - The account.
 * @returns Its reviews, with when each stops being editable.
 */
export async function listOwnReviews(db: Db, userId: string) {
  const rows = await db.query<OwnRow>(
    'SELECT r.id, p.slug, r.rating, r.title, r.body, r.status, r.rejection_code, r.created_at FROM product_reviews r JOIN products p ON p.id = r.product_id WHERE r.user_id = ? ORDER BY r.created_at DESC, r.id DESC',
    [userId]
  );
  return rows.map((row) => ({
    id: Number(row.id),
    slug: row.slug,
    rating: Number(row.rating),
    title: row.title,
    body: row.body,
    status: row.status,
    rejectionCode: row.rejection_code,
    createdAt: iso(row.created_at),
    editableUntil: new Date(
      new Date(row.created_at).getTime() + EDIT_WINDOW_DAYS * DAY_MS
    ).toISOString(),
  }));
}

/**
 * The reviews of an account, and the order lines it may review now: delivered, not refunded and of
 * a product it has not reviewed (a product bought twice is offered once).
 *
 * @param db - Database port.
 * @param userId - The account.
 * @returns Its reviews, newest first, and its eligible lines.
 */
export async function ownReviews(db: Db, userId: string) {
  const [items, lines] = await Promise.all([
    listOwnReviews(db, userId),
    db.query<{ id: number; order_number: string; slug: string }>(
      "SELECT oi.id, o.order_number, p.slug FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN order_statuses os ON os.id = o.status_id AND os.code = 'DELIVERED' JOIN products p ON p.id = oi.product_id WHERE o.user_id = ? AND NOT EXISTS (SELECT 1 FROM order_return_items ri JOIN order_returns r ON r.id = ri.return_id WHERE ri.order_item_id = oi.id AND r.status = 'REFUNDED') AND NOT EXISTS (SELECT 1 FROM product_reviews x WHERE x.user_id = o.user_id AND x.product_id = oi.product_id) ORDER BY o.created_at DESC, oi.id DESC LIMIT 100",
      [userId]
    ),
  ]);
  const seen = new Set<string>();
  return {
    items,
    eligible: lines
      .filter((line) => !seen.has(line.slug) && seen.add(line.slug))
      .map((line) => ({
        orderItemId: Number(line.id),
        orderNumber: line.order_number,
        slug: line.slug,
      })),
  };
}

/** The summary of the published reviews of one product. */
interface ReviewSummary {
  averageRating: number;
  reviewCount: number;
  distribution: { 1: number; 2: number; 3: number; 4: number; 5: number };
}

/**
 * The average, the count and the stars of the published reviews of a product; the rounding is the
 * one of {@link roundReviewAverage}, shared by the page, the structured data and the catalog hash.
 *
 * @param db - Database port.
 * @param productIds - The products it covers, one at least ({@link reviewedIdsOf}).
 * @returns The summary; all zeros when nobody has reviewed them.
 */
async function reviewSummaryOf(
  db: Db,
  productIds: readonly number[]
): Promise<ReviewSummary> {
  const rows = await db.query<{ rating: number; n: number }>(
    "SELECT rating, COUNT(*) AS n FROM product_reviews WHERE product_id IN (?) AND status = 'PUBLISHED' GROUP BY rating",
    [productIds]
  );
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  let count = 0;
  for (const { rating, n } of rows) {
    distribution[Number(rating) as keyof typeof distribution] = Number(n);
    sum += Number(rating) * Number(n);
    count += Number(n);
  }
  return {
    averageRating: roundReviewAverage(sum, count),
    reviewCount: count,
    distribution,
  };
}

/** A published review, as the database holds it. */
interface PublishedRow {
  id: number;
  rating: number;
  title: string;
  body: string;
  display_name: string;
  created_at: Date;
}

/** A published review with the size or color its author bought, null for a loose product (FC 148). */
interface PublicRow extends PublishedRow {
  variant_es: string | null;
  variant_en: string | null;
}

/**
 * Whose reviews a product shows (FC 148 T2.3): its own, or those of every variant of its family, the
 * retired ones too, since what their buyers said of it is still true.
 *
 * @param db - Database port.
 * @param slug - A product on sale, or an active family.
 * @returns The ids of the products; none when nothing on sale has that address.
 */
async function reviewedIdsOf(db: Db, slug: string): Promise<number[]> {
  const rows = await db.query<{ id: number }>(
    'SELECT DISTINCT m.id FROM products m JOIN (SELECT p.id, f.id AS family_id FROM products p LEFT JOIN product_families f ON f.id = p.family_id AND f.is_active = 1 WHERE p.slug = ? AND p.is_active = 1 UNION ALL SELECT NULL, f.id FROM product_families f WHERE f.slug = ? AND f.is_active = 1) s ON m.id = s.id OR m.family_id = s.family_id',
    [slug, slug]
  );
  return rows.map(({ id }) => Number(id));
}

const publicOf = (row: PublicRow) => ({
  id: Number(row.id),
  rating: Number(row.rating),
  title: row.title,
  body: row.body,
  displayName: row.display_name,
  verified: true as const,
  createdAt: iso(row.created_at),
  // Both languages: what was bought reads in the one of the page, the text in the author's.
  ...(row.variant_es && row.variant_en
    ? { variant: { 'es-MX': row.variant_es, en: row.variant_en } }
    : {}),
});

/**
 * One page of the published reviews of a product, newest first, by cursor (T1.3, Q02), with an
 * optional filter by stars and the summary of the whole product, or of its whole family (FC 148).
 *
 * @param db - Database port.
 * @param slug - The product or the family.
 * @param query - The page size, where the previous page ended and the stars to show.
 * @returns The page, or null when neither is in the store.
 */
export async function publishedReviews(
  db: Db,
  slug: string,
  query: {
    limit: number;
    cursor: { t: string; i: number } | null;
    rating: number | null;
  }
) {
  const ids = await reviewedIdsOf(db, slug);
  if (ids.length === 0) return null;
  const at = query.cursor === null ? null : new Date(query.cursor.t);
  const id = query.cursor?.i ?? null;
  const [rows, summary] = await Promise.all([
    db.query<PublicRow>(
      "SELECT r.id, r.rating, r.title, r.body, r.display_name, r.created_at, (SELECT GROUP_CONCAT(v.value_es ORDER BY a.sort_order SEPARATOR ', ') FROM product_family_axes a JOIN product_facet_values v ON v.group_id = a.group_id JOIN product_facet_links k ON k.value_id = v.id WHERE a.family_id = p.family_id AND k.product_id = p.id) AS variant_es, (SELECT GROUP_CONCAT(v.value_en ORDER BY a.sort_order SEPARATOR ', ') FROM product_family_axes a JOIN product_facet_values v ON v.group_id = a.group_id JOIN product_facet_links k ON k.value_id = v.id WHERE a.family_id = p.family_id AND k.product_id = p.id) AS variant_en FROM product_reviews r JOIN products p ON p.id = r.product_id WHERE r.product_id IN (?) AND r.status = 'PUBLISHED' AND (? IS NULL OR r.rating = ?) AND (? IS NULL OR r.created_at < ? OR (r.created_at = ? AND r.id < ?)) ORDER BY r.created_at DESC, r.id DESC LIMIT ?",
      [ids, query.rating, query.rating, at, at, at, id, query.limit + 1]
    ),
    reviewSummaryOf(db, ids),
  ]);
  const { rows: page, ...rest } = pageOf(rows, query.limit, (row) => ({
    t: iso(row.created_at),
    i: Number(row.id),
  }));
  return { items: page.map(publicOf), ...rest, summary };
}

/**
 * The three most recent published reviews of a product, for the static page and its structured
 * data (T1.3): exactly what the visitor sees is what the search engine is told.
 *
 * @param db - Database port.
 * @param productIds - The products they are of, one at least.
 * @returns Up to three, newest first.
 */
export async function recentReviews(db: Db, productIds: readonly number[]) {
  const rows = await db.query<PublicRow>(
    "SELECT r.id, r.rating, r.title, r.body, r.display_name, r.created_at, (SELECT GROUP_CONCAT(v.value_es ORDER BY a.sort_order SEPARATOR ', ') FROM product_family_axes a JOIN product_facet_values v ON v.group_id = a.group_id JOIN product_facet_links k ON k.value_id = v.id WHERE a.family_id = p.family_id AND k.product_id = p.id) AS variant_es, (SELECT GROUP_CONCAT(v.value_en ORDER BY a.sort_order SEPARATOR ', ') FROM product_family_axes a JOIN product_facet_values v ON v.group_id = a.group_id JOIN product_facet_links k ON k.value_id = v.id WHERE a.family_id = p.family_id AND k.product_id = p.id) AS variant_en FROM product_reviews r JOIN products p ON p.id = r.product_id WHERE r.product_id IN (?) AND r.status = 'PUBLISHED' ORDER BY r.created_at DESC, r.id DESC LIMIT 3",
    [productIds]
  );
  return rows.map(publicOf);
}

/**
 * What the static page of a product shows of its reviews, and what its structured data states
 * (T1.3): the average, the count and the three most recent published reviews; those of the whole
 * family in every variant of one (FC 148).
 *
 * @param db - Database port.
 * @param slug - The product.
 * @returns The block, or undefined when the product has no published review: then the page and its
 *   structured data say nothing of ratings.
 */
export async function productReviewBlock(db: Db, slug: string) {
  const ids = await reviewedIdsOf(db, slug);
  if (ids.length === 0) return undefined;
  const [summary, recent] = await Promise.all([
    reviewSummaryOf(db, ids),
    recentReviews(db, ids),
  ]);
  return summary.reviewCount === 0
    ? undefined
    : {
        averageRating: summary.averageRating,
        reviewCount: summary.reviewCount,
        recentReviews: recent,
      };
}

/** A review of the queue, as the database holds it. */
interface QueueRow extends PublishedRow {
  slug: string;
  locale: string;
  status: ReviewStatus;
  rejection_code: (typeof REJECTION_CODES)[number] | null;
  rejection_reason: string | null;
  moderated_at: Date | null;
}

/**
 * One page of the moderation queue, oldest first so nothing waits forever, by cursor (Q02); with
 * words, only the reviews that hold them (FC 105 F2): the product's slug, SKU or name, the title,
 * the text, the author, the number of the order it comes from in any case, the state and the
 * reason of a rejection in words, or its note.
 *
 * @param db - Database port.
 * @param query - The state to show (all when null), the words and their language, the page size
 *   and where the last page ended.
 * @returns The page.
 */
export async function reviewQueue(
  db: Db,
  query: {
    limit: number;
    cursor: { t: string; i: number } | null;
    status: ReviewStatus | null;
    q?: string;
    lang?: 'es-MX' | 'en';
  }
) {
  const at = query.cursor === null ? null : new Date(query.cursor.t);
  const id = query.cursor?.i ?? null;
  const verdict = judgeSearch(query.q);
  const searched = verdict.code === 'QUERY_FILTERED_KEYSET';
  const pattern = searched ? verdict.pattern : null;
  const words = searched ? verdict.text : '';
  const rows = await db.query<QueueRow>(
    String.raw`SELECT r.id, p.slug, r.rating, r.title, r.body, r.display_name, r.locale, r.status, r.rejection_code, r.rejection_reason, r.moderated_at, r.created_at FROM product_reviews r JOIN products p ON p.id = r.product_id WHERE (? IS NULL OR r.status = ?) AND (? IS NULL OR p.slug LIKE ? ESCAPE '\\' OR p.sku LIKE ? ESCAPE '\\' OR p.name_es LIKE ? ESCAPE '\\' OR p.name_en LIKE ? ESCAPE '\\' OR r.title LIKE ? ESCAPE '\\' OR r.body LIKE ? ESCAPE '\\' OR r.display_name LIKE ? ESCAPE '\\' OR r.rejection_reason LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.id = r.order_item_id AND CONVERT(o.order_number USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '\\') OR r.status IN (?) OR r.rejection_code IN (?)) AND (? IS NULL OR r.created_at > ? OR (r.created_at = ? AND r.id > ?)) ORDER BY r.created_at ASC, r.id ASC LIMIT ?`,
    [
      query.status,
      query.status,
      pattern,
      ...Array.from({ length: 9 }, () => pattern),
      codesShowing(
        words,
        query.lang,
        (dictionary) => dictionary.account.reviews.statuses
      ),
      codesShowing(
        words,
        query.lang,
        (dictionary) => dictionary.account.reviews.reasons
      ),
      at,
      at,
      at,
      id,
      query.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, query.limit, (row) => ({
    t: iso(row.created_at),
    i: Number(row.id),
  }));
  return {
    items: page.map((row) => ({
      id: Number(row.id),
      rating: Number(row.rating),
      title: row.title,
      body: row.body,
      displayName: row.display_name,
      createdAt: iso(row.created_at),
      slug: row.slug,
      locale: row.locale,
      status: row.status,
      rejectionCode: row.rejection_code,
      rejectionReason: row.rejection_reason,
      moderatedAt: row.moderated_at === null ? null : iso(row.moderated_at),
    })),
    ...rest,
  };
}

/** The `audit_log` action of each moderation: the code of the rejection, never its text. */
const AUDIT_ACTION: Record<ModerationAction, string> = {
  APPROVE: 'REVIEW_APPROVED',
  REJECT: 'REVIEW_REJECTED',
  HIDE: 'REVIEW_HIDDEN',
  RESTORE: 'REVIEW_RESTORED',
};

/**
 * Applies a moderation (T1.2, T2.4): the review is locked, judged by the gate, changed and traced
 * in `audit_log` in the same transaction. The audit keeps the states and the code of a rejection,
 * never the text of the review nor the note.
 *
 * @param tx - Transaction.
 * @param input - The review, what is asked and who asks.
 * @param now - Clock.
 * @returns The review in its new state, or the refusal.
 */
export async function moderateReview(
  tx: TxQuery,
  input: {
    id: number;
    action: ModerationAction;
    rejectionCode?: string;
    rejectionReason?: string;
    actor: { userId: string; ip: string | null };
  },
  now: Date
): Promise<ReviewSaved | ReviewRefusal> {
  const [review] = await tx.query<{ status: ReviewStatus }>(
    'SELECT status FROM product_reviews WHERE id = ? FOR UPDATE',
    [input.id]
  );
  if (review === undefined) return 'REVIEW_NOT_FOUND';
  const verdict = evaluateReviewModeration({
    hasModeratePerm: true,
    status: review.status,
    action: input.action,
    rejectionCode: input.rejectionCode,
    rejectionReason: input.rejectionReason,
  });
  if (!verdict.allowed || verdict.next === null) {
    return verdict.code as ReviewRefusal;
  }
  const rejected = input.action === 'REJECT';
  await tx.query(
    'UPDATE product_reviews SET status = ?, rejection_code = ?, rejection_reason = ?, moderated_by = ?, moderated_at = ? WHERE id = ?',
    [
      verdict.next,
      rejected ? input.rejectionCode : null,
      rejected && input.rejectionCode === 'OTHER'
        ? // The gate refused an OTHER without its note, so it is here.
          (input.rejectionReason as string).trim()
        : null,
      input.actor.userId,
      now,
      input.id,
    ]
  );
  await recordAudit(tx, {
    userId: input.actor.userId,
    action: AUDIT_ACTION[input.action],
    entityType: 'reviews',
    entityId: String(input.id),
    before: { status: review.status },
    after: {
      status: verdict.next,
      // Not `rejectionCode`: the audit redacts every key that says «code», and this one is public.
      reason: rejected ? input.rejectionCode : null,
    },
    ip: input.actor.ip,
  });
  return { id: input.id, status: verdict.next };
}

/** The state an approval leads to (FC 094 T1.2: `PENDING → PUBLISHED`). */
const PUBLISHED: ReviewStatus = 'PUBLISHED';

/** A review a bulk approval left as it was, and why. */
interface BulkSkip {
  id: number;
  code: 'REVIEW_NOT_FOUND' | 'REVIEW_INVALID_TRANSITION';
}

/**
 * Publishes several pending reviews at once (FC 125 T2.4). The ids are deduplicated and sorted
 * before one `SELECT … ORDER BY id FOR UPDATE` locks them all, so two batches never wait on each
 * other in opposite orders; mysql2 expands the array of `IN (?)` with escaping (A03). Each review is judged by the same gate as a single approval
 * ({@link evaluateReviewModeration}); the ones that are missing or no longer pending are reported
 * as skipped and the rest are still published, each with its own `audit_log` entry, all in the
 * caller's transaction. Rejecting stays one by one, since each rejection needs its reason.
 *
 * @param tx - Transaction.
 * @param input - The reviews and who approves them.
 * @param now - Clock.
 * @returns The ids published and the ones skipped, both in ascending order.
 */
export async function bulkApproveReviews(
  tx: TxQuery,
  input: { ids: number[]; actor: { userId: string; ip: string | null } },
  now: Date
): Promise<{ approved: number[]; skipped: BulkSkip[] }> {
  const ids = [...new Set(input.ids)].sort((a, b) => a - b);
  const rows = await tx.query<{ id: number; status: ReviewStatus }>(
    'SELECT id, status FROM product_reviews WHERE id IN (?) ORDER BY id FOR UPDATE',
    [ids]
  );
  const statusOf = new Map(rows.map((row) => [Number(row.id), row.status]));
  const approved: number[] = [];
  const skipped: BulkSkip[] = [];
  for (const id of ids) {
    const status = statusOf.get(id);
    const verdict =
      status === undefined
        ? null
        : evaluateReviewModeration({
            hasModeratePerm: true,
            status,
            action: 'APPROVE',
          });
    if (verdict === null) skipped.push({ id, code: 'REVIEW_NOT_FOUND' });
    else if (verdict.allowed) approved.push(id);
    else skipped.push({ id, code: 'REVIEW_INVALID_TRANSITION' });
  }
  if (approved.length > 0) {
    await tx.query(
      'UPDATE product_reviews SET status = ?, rejection_code = NULL, rejection_reason = NULL, moderated_by = ?, moderated_at = ? WHERE id IN (?)',
      [PUBLISHED, input.actor.userId, now, approved]
    );
  }
  // One entry per review, written one after the other so the trail keeps the order of the ids.
  await approved.reduce(
    (previous, id) =>
      previous.then(() =>
        recordAudit(tx, {
          userId: input.actor.userId,
          action: AUDIT_ACTION.APPROVE,
          entityType: 'reviews',
          entityId: String(id),
          before: { status: 'PENDING' },
          after: { status: PUBLISHED, reason: null },
          ip: input.actor.ip,
        })
      ),
    Promise.resolve()
  );
  return { approved, skipped };
}
