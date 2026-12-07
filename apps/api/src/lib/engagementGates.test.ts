import { describe, expect, it } from 'vitest';
import {
  evaluateEngagementWrite,
  evaluateStockAlertDispatch,
} from './engagementGates';

describe('evaluateStockAlertDispatch (FC 093 T1.1, the 8 rows)', () => {
  // P: stock before is 0, C: stock after is above 0, A: someone waits.
  const rows: [boolean, boolean, boolean, boolean, string][] = [
    [true, true, true, true, 'STOCK_ALERT_ENQUEUED'],
    [true, true, false, false, 'STOCK_ALERT_NO_SUBSCRIBER'],
    [true, false, true, false, 'STOCK_ALERT_STILL_OUT'],
    [true, false, false, false, 'STOCK_ALERT_STILL_OUT'],
    [false, true, true, false, 'STOCK_ALERT_ALREADY_IN_STOCK'],
    [false, true, false, false, 'STOCK_ALERT_ALREADY_IN_STOCK'],
    [false, false, true, false, 'STOCK_ALERT_ALREADY_IN_STOCK'],
    [false, false, false, false, 'STOCK_ALERT_ALREADY_IN_STOCK'],
  ];
  it.each(rows)('P=%s C=%s A=%s → %s', (p, c, a, dispatch, code) => {
    expect(
      evaluateStockAlertDispatch({
        previousStock: p ? 0 : 3,
        nextStock: c ? 5 : 0,
        hasPendingAlert: a,
      })
    ).toEqual({ dispatch, code });
  });

  it('a product that was already in stock never sends it again', () => {
    expect(
      evaluateStockAlertDispatch({
        previousStock: 2,
        nextStock: 9,
        hasPendingAlert: true,
      }).dispatch
    ).toBe(false);
  });
});

describe('evaluateEngagementWrite (FC 093 T1.2, the 8 rows)', () => {
  const base = {
    resourceKind: 'wishlist' as const,
    wishlistCount: 0,
    stockAlertsCount: 0,
    alreadyPresent: false,
  };
  // U: an account, E: eligible product, L: within the cap.
  const rows: [boolean, boolean, boolean, boolean, string][] = [
    [true, true, true, true, 'ENGAGEMENT_WRITE_ALLOWED'],
    [true, true, false, false, 'ENGAGEMENT_CAP_REACHED'],
    [true, false, true, false, 'ENGAGEMENT_PRODUCT_INELIGIBLE'],
    [true, false, false, false, 'ENGAGEMENT_PRODUCT_INELIGIBLE'],
    [false, true, true, false, 'ENGAGEMENT_UNAUTHORIZED'],
    [false, true, false, false, 'ENGAGEMENT_UNAUTHORIZED'],
    [false, false, true, false, 'ENGAGEMENT_UNAUTHORIZED'],
    [false, false, false, false, 'ENGAGEMENT_UNAUTHORIZED'],
  ];
  it.each(rows)('U=%s E=%s L=%s → %s', (u, e, l, allowed, code) => {
    expect(
      evaluateEngagementWrite({
        ...base,
        authenticated: u,
        productEligible: e,
        wishlistCount: l ? 0 : 100,
      })
    ).toEqual({ allowed, code });
  });

  it('judges each resource by its own cap and never crosses them', () => {
    const full = { ...base, authenticated: true, productEligible: true };
    // A full wishlist does not stop an alert…
    expect(
      evaluateEngagementWrite({
        ...full,
        resourceKind: 'stock-alert',
        wishlistCount: 100,
      }).allowed
    ).toBe(true);
    // …and full alerts do not stop the wishlist.
    expect(
      evaluateEngagementWrite({
        ...full,
        stockAlertsCount: 50,
      }).allowed
    ).toBe(true);
    // Each is refused at its own cap.
    expect(
      evaluateEngagementWrite({
        ...full,
        resourceKind: 'stock-alert',
        stockAlertsCount: 50,
      }).code
    ).toBe('ENGAGEMENT_CAP_REACHED');
    expect(
      evaluateEngagementWrite({
        ...full,
        wishlistCount: 100,
      }).code
    ).toBe('ENGAGEMENT_CAP_REACHED');
  });

  it('lets the same pair through at the cap, because it changes nothing', () => {
    expect(
      evaluateEngagementWrite({
        ...base,
        authenticated: true,
        productEligible: true,
        wishlistCount: 100,
        alreadyPresent: true,
      }).allowed
    ).toBe(true);
  });
});
