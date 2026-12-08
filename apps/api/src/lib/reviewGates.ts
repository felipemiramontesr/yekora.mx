/**
 * The decisions of the verified-purchase reviews (FC 094, K-39 part B), each a pure function of
 * plain facts so the truth tables of the contract are the tests:
 *
 * - T1.1 {@link evaluateReviewEligibility}: whether an account may review an order line;
 * - T1.2 {@link evaluateReviewModeration}: whether a moderator's action applies;
 * - {@link validateReviewText}: plain text only, no HTML and no links (T2.2);
 * - {@link roundReviewAverage} and {@link formatReviewerDisplayName}: the one rounding of the
 *   average and the least a review shows of its author.
 *
 * Every gate judges its conditions in order and answers with the first one that fails. No rating
 * ever decides anything here: a moderation judges the text, never the stars.
 *
 * @module
 */
import {
  type ModerationAction,
  REJECTION_CODES,
  REVIEW_STATUSES,
} from '../../../../lib/account/reviewTypes';

/** What {@link evaluateReviewEligibility} decides on. */
interface ReviewEligibilityInput {
  /** The order line belongs to an order of the signed-in account (O). */
  ownsOrderItem: boolean;
  /** The order is in `DELIVERED` (D). */
  orderDelivered: boolean;
  /** The line has no return in `REFUNDED` (R). */
  lineNotRefunded: boolean;
  /** The account has no review of that product yet (U). */
  noPriorProductReview: boolean;
}

/** The answer of {@link evaluateReviewEligibility}. */
interface ReviewEligibilityVerdict {
  /** True only when every condition holds. */
  allowed: boolean;
  /** The code of the first condition that failed, or `REVIEW_ALLOWED`. */
  code:
    | 'REVIEW_ALLOWED'
    | 'REVIEW_ORDER_NOT_OWNED'
    | 'REVIEW_ORDER_NOT_DELIVERED'
    | 'REVIEW_LINE_REFUNDED'
    | 'REVIEW_PRODUCT_ALREADY_REVIEWED';
}

/**
 * ReviewEligibilityGate (FC 094 T1.1): `ReviewAllowed ⟺ O ∧ D ∧ R ∧ U`. The order is the order of
 * the letters, so a line that is not the account's never says anything else about itself.
 *
 * @param input - The four facts.
 * @returns Whether the review may be written, and the code of the first failed condition.
 */
export function evaluateReviewEligibility(
  input: Readonly<ReviewEligibilityInput>
): ReviewEligibilityVerdict {
  if (!input.ownsOrderItem) {
    return { allowed: false, code: 'REVIEW_ORDER_NOT_OWNED' };
  }
  if (!input.orderDelivered) {
    return { allowed: false, code: 'REVIEW_ORDER_NOT_DELIVERED' };
  }
  if (!input.lineNotRefunded) {
    return { allowed: false, code: 'REVIEW_LINE_REFUNDED' };
  }
  if (!input.noPriorProductReview) {
    return { allowed: false, code: 'REVIEW_PRODUCT_ALREADY_REVIEWED' };
  }
  return { allowed: true, code: 'REVIEW_ALLOWED' };
}

/** The state of a review. */
type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** What {@link evaluateReviewModeration} decides on. */
interface ReviewModerationInput {
  /** The moderator holds `reviews:moderate` (P). */
  hasModeratePerm: boolean;
  /** The state the review is in now. */
  status: ReviewStatus;
  /** What the moderator asks. */
  action: ModerationAction;
  /** The code of a rejection, when there is one. */
  rejectionCode?: string | undefined;
  /** The note that goes with the code `OTHER`. */
  rejectionReason?: string | undefined;
}

/** The answer of {@link evaluateReviewModeration}. */
interface ReviewModerationVerdict {
  /** True only when every condition holds. */
  allowed: boolean;
  /** The code of the first condition that failed, or `REVIEW_MODERATION_APPLIED`. */
  code:
    | 'REVIEW_MODERATION_APPLIED'
    | 'REVIEW_MODERATION_FORBIDDEN'
    | 'REVIEW_INVALID_TRANSITION'
    | 'REVIEW_REASON_REQUIRED';
  /** The state the review goes to, when the action applies. */
  next: ReviewStatus | null;
}

/** The state each action leads to, from the states it may start from (S). */
const TRANSITIONS: Record<
  ModerationAction,
  { from: ReviewStatus; to: ReviewStatus }
> = {
  APPROVE: { from: 'PENDING', to: 'PUBLISHED' },
  REJECT: { from: 'PENDING', to: 'REJECTED' },
  HIDE: { from: 'PUBLISHED', to: 'HIDDEN' },
  RESTORE: { from: 'HIDDEN', to: 'PUBLISHED' },
};

/** Whether the payload of the action is whole (A): a rejection carries its code, `OTHER` a note. */
function payloadIsWhole(input: Readonly<ReviewModerationInput>): boolean {
  if (input.action !== 'REJECT') return true;
  if (
    !(REJECTION_CODES as readonly string[]).includes(input.rejectionCode ?? '')
  ) {
    return false;
  }
  return (
    input.rejectionCode !== 'OTHER' ||
    (input.rejectionReason ?? '').trim() !== ''
  );
}

/**
 * ReviewModerationGate (FC 094 T1.2): `ModerationAllowed ⟺ P ∧ S ∧ A`. The stars never enter: the
 * same action applies to a one-star and a five-star review alike.
 *
 * @param input - The permission, the state, the action and its payload.
 * @returns Whether it applies, the state it leads to, and the first failed condition.
 */
export function evaluateReviewModeration(
  input: Readonly<ReviewModerationInput>
): ReviewModerationVerdict {
  if (!input.hasModeratePerm) {
    return {
      allowed: false,
      code: 'REVIEW_MODERATION_FORBIDDEN',
      next: null,
    };
  }
  const step = TRANSITIONS[input.action];
  if (step.from !== input.status) {
    return { allowed: false, code: 'REVIEW_INVALID_TRANSITION', next: null };
  }
  if (!payloadIsWhole(input)) {
    return { allowed: false, code: 'REVIEW_REASON_REQUIRED', next: null };
  }
  return {
    allowed: true,
    code: 'REVIEW_MODERATION_APPLIED',
    next: step.to,
  };
}

/** The shortest and the longest title and body of a review. */
const TITLE_LENGTH = { min: 3, max: 120 };
const BODY_LENGTH = { min: 10, max: 2000 };

/** What is not plain text: a tag, a protocol-relative or scheme address, a mail link, `www.`, or a bare domain (a letter or digit, a dot and two letters). */
const NOT_PLAIN = /[<>]|\/\/|mailto:|www\.|[a-z0-9-]\.[a-z]{2}/i;

/** The answer of {@link validateReviewText}. */
type ReviewTextVerdict =
  | { ok: true }
  | { ok: false; code: 'REVIEW_TEXT_LENGTH' | 'REVIEW_TEXT_NOT_PLAIN' };

/**
 * Plain text only (FC 094 T2.2, OWASP A03): a title of 3–120 and a body of 10–2000 characters,
 * with no HTML tag and no address of any kind. A bare domain such as `example.com` is refused too,
 * and so is «sirve.Excelente» without a space after the dot, a false positive the contract accepts.
 *
 * @param title - The title, as typed.
 * @param body - The body, as typed.
 * @returns Whether both are acceptable, and why not.
 */
export function validateReviewText(
  title: string,
  body: string
): ReviewTextVerdict {
  const fits = (text: string, { min, max }: { min: number; max: number }) =>
    text.trim().length >= min && text.length <= max;
  if (!fits(title, TITLE_LENGTH) || !fits(body, BODY_LENGTH)) {
    return { ok: false, code: 'REVIEW_TEXT_LENGTH' };
  }
  if (NOT_PLAIN.test(title) || NOT_PLAIN.test(body)) {
    return { ok: false, code: 'REVIEW_TEXT_NOT_PLAIN' };
  }
  return { ok: true };
}

/**
 * The one rounding of the average of a product (FC 094 T1.3 V): one decimal, shared by the page,
 * the structured data and the catalog hash so they can never differ.
 *
 * @param sum - The sum of the stars of the published reviews.
 * @param count - How many there are.
 * @returns The average with one decimal, or 0 when there are none.
 */
export function roundReviewAverage(sum: number, count: number): number {
  return count === 0 ? 0 : Math.round((sum / count) * 10) / 10;
}

/**
 * The least a review shows of its author: the first name and the initial of the last name, as in
 * `Ana F.` (LFPDPPP, data minimization).
 *
 * @param fullName - The full name of the account.
 * @returns The first name and the initial of the last one; the first name alone when it has only one.
 */
export function formatReviewerDisplayName(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  const [first = ''] = words;
  const last = words.length > 1 ? words[words.length - 1] : '';
  return last === '' ? first : `${first} ${last[0].toUpperCase()}.`;
}
