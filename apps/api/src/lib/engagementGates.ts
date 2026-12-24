/**
 * The three decisions of the wishlist and the back-in-stock alerts (FC 093, K-39 part A), each a
 * pure function of plain facts so the truth tables of the contract are the tests:
 *
 * - T1.1 {@link evaluateStockAlertDispatch}: whether a movement of stock sends the alert;
 * - T1.2 {@link evaluateEngagementWrite}: whether an account may add to its wishlist or alerts.
 *
 * Every gate judges its conditions in order and answers with the first one that fails.
 *
 * @module
 */

/** The most products one account keeps in its wishlist (T1.2). */
const MAX_WISHLIST_ITEMS = 100;

/** The most back-in-stock alerts one account keeps waiting (T1.2). */
const MAX_STOCK_ALERTS = 50;

/** What {@link evaluateStockAlertDispatch} decides on. */
interface StockAlertDispatchInput {
  /** Units the web warehouse could sell before the change (`location_stock`, FC 127). */
  previousStock: number;
  /** Units the web warehouse can sell after the change. */
  nextStock: number;
  /** Whether an active account waits for this product (`notified_at IS NULL`). */
  hasPendingAlert: boolean;
}

/** The answer of {@link evaluateStockAlertDispatch}. */
interface StockAlertDispatchVerdict {
  /** True only when every condition holds: the alert is queued. */
  dispatch: boolean;
  /** The code of the first condition that failed, or `STOCK_ALERT_ENQUEUED`. */
  code:
    | 'STOCK_ALERT_ENQUEUED'
    | 'STOCK_ALERT_NO_SUBSCRIBER'
    | 'STOCK_ALERT_STILL_OUT'
    | 'STOCK_ALERT_ALREADY_IN_STOCK';
}

/**
 * StockAlertDispatchGate (FC 093 T1.1): `DispatchAlert ⟺ P ∧ C ∧ A`, where P is the stock before
 * being exactly 0, C the stock after being above 0 and A a pending subscriber. A second movement
 * of a product already in stock never sends it again.
 *
 * @param input - The stock before and after, and whether someone waits.
 * @returns Whether to send, and the code of the first failed condition.
 */
export function evaluateStockAlertDispatch(
  input: Readonly<StockAlertDispatchInput>
): StockAlertDispatchVerdict {
  if (input.previousStock !== 0) {
    return { dispatch: false, code: 'STOCK_ALERT_ALREADY_IN_STOCK' };
  }
  if (input.nextStock <= 0) {
    return { dispatch: false, code: 'STOCK_ALERT_STILL_OUT' };
  }
  if (!input.hasPendingAlert) {
    return { dispatch: false, code: 'STOCK_ALERT_NO_SUBSCRIBER' };
  }
  return { dispatch: true, code: 'STOCK_ALERT_ENQUEUED' };
}

/** What {@link evaluateEngagementWrite} decides on. */
export interface EngagementWriteInput {
  /** Whether the request carries an account with `account:self`. */
  authenticated: boolean;
  /** The product exists and is active, and for an alert it is out of stock right now. */
  productEligible: boolean;
  /** The resource being written: each has its own cap, and they never mix. */
  resourceKind: 'wishlist' | 'stock-alert';
  /** Products already in the wishlist of the account. */
  wishlistCount: number;
  /** Alerts already waiting for the account. */
  stockAlertsCount: number;
  /** The same pair (account, product) is already in that resource: the write changes nothing. */
  alreadyPresent: boolean;
}

/** The answer of {@link evaluateEngagementWrite}. */
interface EngagementWriteVerdict {
  /** True only when every condition holds: the write is kept. */
  allowed: boolean;
  /** The code of the first condition that failed, or `ENGAGEMENT_WRITE_ALLOWED`. */
  code:
    | 'ENGAGEMENT_WRITE_ALLOWED'
    | 'ENGAGEMENT_CAP_REACHED'
    | 'ENGAGEMENT_PRODUCT_INELIGIBLE'
    | 'ENGAGEMENT_UNAUTHORIZED';
}

/**
 * EngagementWriteGate (FC 093 T1.2): `WriteAllowed ⟺ U ∧ E ∧ L`, where U is an account, E an
 * eligible product and L being within the cap of the resource asked for (100 wishlist items, 50
 * alerts) or already holding that very pair. The caps are never crossed: a full wishlist does not
 * stop an alert, nor the other way round.
 *
 * @param input - The facts of the write.
 * @returns Whether to keep it, and the code of the first failed condition.
 */
export function evaluateEngagementWrite(
  input: Readonly<EngagementWriteInput>
): EngagementWriteVerdict {
  if (!input.authenticated) {
    return { allowed: false, code: 'ENGAGEMENT_UNAUTHORIZED' };
  }
  if (!input.productEligible) {
    return { allowed: false, code: 'ENGAGEMENT_PRODUCT_INELIGIBLE' };
  }
  const withinCap =
    input.alreadyPresent ||
    (input.resourceKind === 'wishlist'
      ? input.wishlistCount < MAX_WISHLIST_ITEMS
      : input.stockAlertsCount < MAX_STOCK_ALERTS);
  if (!withinCap) return { allowed: false, code: 'ENGAGEMENT_CAP_REACHED' };
  return { allowed: true, code: 'ENGAGEMENT_WRITE_ALLOWED' };
}
