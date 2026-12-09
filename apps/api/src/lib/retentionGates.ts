/**
 * The decisions of the legal retention of orders (FC 095, K-96), each a pure function of plain
 * facts so the truth tables of the contract are the tests:
 *
 * - {@link computeRetentionDeadline} and {@link retentionCutoff}: when an order may be erased;
 * - T1.1 {@link evaluateOrderPurgeEligibility}: whether one order may be erased for real;
 * - T1.2 {@link evaluateBlockedOrderAccess}: whether the owner may read a blocked order;
 * - FC 096 T1.2 {@link evaluateCancelBlockedNotice}: what the cancellation mail says is blocked.
 *
 * The Commercial Code asks to keep the records of a sale at least 10 years (CCom 38, 46, 49; the
 * ordinary commercial prescription of art. 1047 is also 10 years). The Federal Tax Code (CFF 30)
 * asks only 5 years, so it is the shorter duty and the Commercial Code rules. The term runs from the 1st of May after the fiscal year of the order, the day after the
 * annual return of natural persons is due, so an order of year `Y` may go from the 1st of May of
 * `Y + 11`. That start is the prudent default and waits for the advisor's word ([ASESOR], 875_AN
 * §1); the floor of 10 years is fixed in code and no parameter lowers it. Every gate judges its
 * conditions in order and answers with the first one that fails.
 *
 * @module
 */

/** Years an order is kept at the very least (CCom 38, 46, 49 and 1047). No parameter can lower it. */
const MIN_RETENTION_YEARS = 10;

/**
 * Hours that Mexico City is behind UTC. Mexico abolished daylight saving time in October 2022, so
 * midnight of any date from then on is `06:00` UTC. A change of that law is a change of this line.
 */
const MEXICO_CITY_UTC_OFFSET_HOURS = 6;

/** The ids of `order_statuses` that end an order: EXPIRED, CANCELLED, REFUNDED and DELIVERED. */
export const TERMINAL_ORDER_STATUS_IDS = [3, 4, 5, 9] as const;

/** The calendar year of an instant in Mexico City, where the fiscal year of an order is judged. */
function mexicoCityYear(instant: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Mexico_City',
      year: 'numeric',
    }).format(instant)
  );
}

/** The instant of midnight in Mexico City at the start of a day of the year. */
function mexicoCityMidnight(year: number, month: number, day: number): Date {
  return new Date(
    Date.UTC(year, month, day, MEXICO_CITY_UTC_OFFSET_HOURS, 0, 0)
  );
}

/**
 * The first instant an order may be erased: the 1st of May of `Y + 11` at midnight in Mexico City,
 * where `Y` is the year the order was created in that zone. It is always more than 10 full years
 * after the order and after the close of its fiscal year.
 *
 * @param orderCreatedAt - When the order was created.
 * @returns The instant its retention ends.
 */
export function computeRetentionDeadline(orderCreatedAt: Date): Date {
  return mexicoCityMidnight(
    mexicoCityYear(orderCreatedAt) + MIN_RETENTION_YEARS + 1,
    4,
    1
  );
}

/**
 * The instant before which an order was created if, and only if, its term is over at `now`: an
 * order created before it satisfies `now >= computeRetentionDeadline(createdAt)`. The preview and
 * the purge read by it, so the database never scans every order to learn which are due.
 *
 * @param now - The clock.
 * @returns The 1st of January of the first year whose orders are not due yet, in Mexico City.
 */
export function retentionCutoff(now: Date): Date {
  const candidate = now.getUTCFullYear() - MIN_RETENTION_YEARS - 1;
  const lastDueYear =
    mexicoCityMidnight(candidate + MIN_RETENTION_YEARS + 1, 4, 1) <= now
      ? candidate
      : candidate - 1;
  return mexicoCityMidnight(lastDueYear + 1, 0, 1);
}

/**
 * Whether the id of `order_statuses` ends an order, so it is not on its way to anything.
 *
 * @param statusId - The `orders.status_id`.
 * @returns True for EXPIRED, CANCELLED, REFUNDED and DELIVERED.
 */
export function isTerminalOrderStatus(statusId: number): boolean {
  return (TERMINAL_ORDER_STATUS_IDS as readonly number[]).includes(statusId);
}

/** What {@link evaluateOrderPurgeEligibility} decides on. */
interface OrderPurgeInput {
  /** `now` is at or after the retention deadline of the order (T). */
  retentionElapsed: boolean;
  /** The order is in a terminal status (C). */
  terminalStatus: boolean;
  /** The order has no legal hold (H). */
  noLegalHold: boolean;
  /** The order has no return in `REQUESTED`, `PREPARED` or `REFUNDING` and no invoice request in `PENDING` (O). */
  noOpenExceptions: boolean;
}

/** The answer of {@link evaluateOrderPurgeEligibility}. */
interface OrderPurgeVerdict {
  /** True only when every condition holds. */
  eligible: boolean;
  /** The code of the first condition that failed, or `RETENTION_PURGE_ELIGIBLE`. */
  code:
    | 'RETENTION_PURGE_ELIGIBLE'
    | 'RETENTION_PERIOD_ACTIVE'
    | 'RETENTION_ORDER_ACTIVE'
    | 'RETENTION_LEGAL_HOLD'
    | 'RETENTION_OPEN_EXCEPTION';
}

/**
 * OrderPurgeEligibilityGate (FC 095 T1.1): `PurgeEligible ⟺ T ∧ C ∧ H ∧ O`. The term is judged
 * first, so a young order never says anything else about itself.
 *
 * @param input - The four facts.
 * @returns Whether the order may be erased, and the code of the first failed condition.
 */
export function evaluateOrderPurgeEligibility(
  input: Readonly<OrderPurgeInput>
): OrderPurgeVerdict {
  if (!input.retentionElapsed) {
    return { eligible: false, code: 'RETENTION_PERIOD_ACTIVE' };
  }
  if (!input.terminalStatus) {
    return { eligible: false, code: 'RETENTION_ORDER_ACTIVE' };
  }
  if (!input.noLegalHold) {
    return { eligible: false, code: 'RETENTION_LEGAL_HOLD' };
  }
  if (!input.noOpenExceptions) {
    return { eligible: false, code: 'RETENTION_OPEN_EXCEPTION' };
  }
  return { eligible: true, code: 'RETENTION_PURGE_ELIGIBLE' };
}

/** The fewest characters a legal reason may have once trimmed. */
const MIN_ACCESS_REASON_LENGTH = 5;

/** What {@link evaluateBlockedOrderAccess} decides on. */
interface BlockedAccessInput {
  /** The signed-in user holds `orders:retention` (P). */
  hasRetentionPerm: boolean;
  /** The request asked for blocked orders explicitly (I). */
  includeBlocked: boolean;
  /** The legal or tax reason the owner gave, as typed (R). */
  accessReason: string | undefined;
}

/** The answer of {@link evaluateBlockedOrderAccess}. */
interface BlockedAccessVerdict {
  /** True only when every condition holds. */
  allowed: boolean;
  /** The code of the first condition that failed, or `BLOCKED_ACCESS_GRANTED`. */
  code:
    | 'BLOCKED_ACCESS_GRANTED'
    | 'BLOCKED_ACCESS_FORBIDDEN'
    | 'BLOCKED_ORDER_HIDDEN'
    | 'BLOCKED_ACCESS_REASON_REQUIRED';
}

/**
 * BlockedOrderAccessGate (FC 095 T1.2): `BlockedAccessAllowed ⟺ P ∧ I ∧ R`. Whoever lacks the
 * permission learns nothing of the order, not even that it is hidden.
 *
 * @param input - The three facts.
 * @returns Whether the blocked order may be read, and the code of the first failed condition.
 */
export function evaluateBlockedOrderAccess(
  input: Readonly<BlockedAccessInput>
): BlockedAccessVerdict {
  if (!input.hasRetentionPerm) {
    return { allowed: false, code: 'BLOCKED_ACCESS_FORBIDDEN' };
  }
  if (!input.includeBlocked) {
    return { allowed: false, code: 'BLOCKED_ORDER_HIDDEN' };
  }
  if ((input.accessReason ?? '').trim().length < MIN_ACCESS_REASON_LENGTH) {
    return { allowed: false, code: 'BLOCKED_ACCESS_REASON_REQUIRED' };
  }
  return { allowed: true, code: 'BLOCKED_ACCESS_GRANTED' };
}

/** What {@link evaluateCancelBlockedNotice} decides on. */
interface CancelNoticeInput {
  /** How many orders of the cancelled account are now blocked (H is `blockedOrdersCount > 0`). */
  blockedOrdersCount: number;
}

/** The answer of {@link evaluateCancelBlockedNotice}. */
interface CancelNoticeVerdict {
  /** True when the mail must say what is blocked and until when. */
  withBlockedPeriod: boolean;
  /** The code of the branch taken. */
  code: 'CANCEL_NOTICE_WITH_BLOCKED_PERIOD' | 'CANCEL_NOTICE_NO_ORDERS';
}

/**
 * CancelBlockedNoticeGate (FC 096 T1.2): `IncludeBlockedPeriod ⟺ H`. LFPDPPP art. 24 tells the
 * holder when their data is blocked, so the mail that confirms the cancellation names what stays
 * and until when, or says that nothing did.
 *
 * @param input - The count of blocked orders.
 * @returns Whether the mail carries the blocked period, and the code of the branch.
 */
export function evaluateCancelBlockedNotice(
  input: Readonly<CancelNoticeInput>
): CancelNoticeVerdict {
  return input.blockedOrdersCount > 0
    ? { withBlockedPeriod: true, code: 'CANCEL_NOTICE_WITH_BLOCKED_PERIOD' }
    : { withBlockedPeriod: false, code: 'CANCEL_NOTICE_NO_ORDERS' };
}
