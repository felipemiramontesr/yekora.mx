/**
 * Where a visitor returns after signing in to save a product or ask for an alert (FC 093 T2.4,
 * OWASP A01). The product page sends a visitor to the account area with `?next=<product path>` and
 * `action=wishlist|stock-alert`; the area keeps both through sign-in, the second factor and sign-up
 * and only returns to a path this module accepts: the page of a product in either language, and
 * nothing else, so `next` can never be an open redirect.
 *
 * @module
 */
import type { Locale } from '@/app/i18n';
import { routeFor } from '@/lib/routes';

/** What a visitor asked for before signing in. */
export type PendingAction = 'wishlist' | 'stock-alert';

/** The page of one product, in Spanish or in English; the slug is the catalog's own. */
const PRODUCT_PATH = /^\/(?:catalogo|en\/catalog)\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/;

/**
 * Whether a path is the page of a product of this site.
 *
 * @param path - What `?next=` carried.
 * @returns True only for `/catalogo/<slug>/` and `/en/catalog/<slug>/`: no scheme, no host, no
 *   `//`, no query and no fragment.
 */
function isSafeProductReturnPath(path: string | null): path is string {
  return path !== null && PRODUCT_PATH.test(path);
}

/**
 * The address a visitor is sent to so they can sign in or sign up and come back.
 *
 * @param locale - Language of the page.
 * @param productPath - The page of the product, already known to be safe.
 * @param action - What the visitor asked for.
 * @returns The account area with `next` and `action`.
 */
export function signInThenReturnPath(
  locale: Locale,
  productPath: string,
  action: PendingAction
): string {
  const query = new URLSearchParams({ next: productPath, action });
  return `${routeFor('account', locale)}?${query.toString()}`;
}

/** Where the page keeps, for one visit, that an alert was just turned on after signing in. */
const CONFIRMATION_KEY = 'yekora_alert_confirmation';

/** Remembers, until the product page reads it, that the alert was saved on the way back. */
export function rememberAlertConfirmation(): void {
  try {
    globalThis.sessionStorage.setItem(CONFIRMATION_KEY, '1');
  } catch {
    // Storage blocked: the pressed button still says the alert is on.
  }
}

/**
 * Whether an alert was just saved on the way back, read once: the product page says it in words.
 *
 * @returns True the first time after {@link rememberAlertConfirmation}.
 */
export function takeAlertConfirmation(): boolean {
  try {
    const found = globalThis.sessionStorage.getItem(CONFIRMATION_KEY) === '1';
    globalThis.sessionStorage.removeItem(CONFIRMATION_KEY);
    return found;
  } catch {
    return false;
  }
}

/**
 * What the address of the account area asks to do after the session opens.
 *
 * @param search - `location.search`.
 * @returns The product to return to and the action to run there, or null when either is missing
 *   or unsafe.
 */
export function pendingReturnOf(
  search: string
): { next: string; action: PendingAction } | null {
  const query = new URLSearchParams(search);
  const next = query.get('next');
  const action = query.get('action');
  if (!isSafeProductReturnPath(next)) return null;
  return action === 'wishlist' || action === 'stock-alert'
    ? { next, action }
    : null;
}
