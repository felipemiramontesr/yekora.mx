/**
 * Where a visitor returns after signing in to save a product or ask for an alert (FC 093 T2.4,
 * OWASP A01). The product page sends a visitor to the account area with `?next=<product path>` and
 * `action=wishlist|stock-alert`; the area keeps both through sign-in, the second factor and sign-up
 * and only returns to a path this module accepts: the page of a product in either language, with at
 * most the SKU chosen in the page of a family (FC 148), and nothing else, so `next` can never be an
 * open redirect.
 *
 * @module
 */
import type { Locale } from '@/app/i18n';
import { routeFor } from '@/lib/routes';

/** What a visitor asked for before signing in. */
export type PendingAction = 'wishlist' | 'stock-alert';

/**
 * The page of one product or of one family, in Spanish or in English, the second with the SKU chosen
 * in it; slug and SKU are written as the catalog writes them.
 */
const PRODUCT_PATH =
  /^\/(?:catalogo|en\/catalog)\/[a-z0-9]+(?:-[a-z0-9]+)*\/(?:\?sku=[A-Z0-9][A-Z0-9-]{0,63})?$/;

/** A product as the catalog names it in an address. */
const PRODUCT_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Whether a path is the page of a product of this site.
 *
 * @param path - What `?next=` carried.
 * @returns True only for `/catalogo/<slug>/` and `/en/catalog/<slug>/`, alone or with `?sku=<sku>`:
 *   no scheme, no host, no `//`, no other parameter and no fragment.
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
 * @param slug - The product: in the page of a family, the variant chosen.
 * @returns The account area with `next` and `action`, and `product` when the page does not say it.
 */
export function signInThenReturnPath(
  locale: Locale,
  productPath: string,
  action: PendingAction,
  slug: string
): string {
  const query = new URLSearchParams({ next: productPath, action });
  if (productPath.includes('?')) query.set('product', slug);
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
 * The product an address of sign-in is about. The page of a loose product is the product itself,
 * whatever else the address says; that of a family does not say which variant it was, so the address
 * has to name it, and never by the slug of the family.
 */
function productOf(
  next: string,
  named: string | null
): Pick<PendingReturn, 'slug' | 'chosen'> {
  const [path, query] = next.split('?');
  const pageSlug = path.split('/').findLast(Boolean) as string;
  if (query === undefined) return { slug: pageSlug, chosen: null };
  const isVariant =
    named !== null && named !== pageSlug && PRODUCT_SLUG.test(named);
  return {
    slug: isVariant ? named : null,
    chosen: { sku: query.slice('sku='.length), familySlug: pageSlug },
  };
}

/** What to do once the session opens, and where to go then. */
export interface PendingReturn {
  /** The page to return to. */
  next: string;
  /** What to run there. */
  action: PendingAction;
  /** The product to run it on, or null when the address does not say. */
  slug: string | null;
  /**
   * In the page of a family, the variant it had chosen: whoever runs the action checks with the
   * catalog that the product is that one. Null for a loose product.
   */
  chosen: { sku: string; familySlug: string } | null;
}

/**
 * What the address of the account area asks to do after the session opens.
 *
 * @param search - `location.search`.
 * @returns The page to return to, the action to run, its product and the variant chosen, or null when the page or the
 *   action is missing or unsafe.
 */
export function pendingReturnOf(search: string): PendingReturn | null {
  const query = new URLSearchParams(search);
  const next = query.get('next');
  const action = query.get('action');
  if (!isSafeProductReturnPath(next)) return null;
  return action === 'wishlist' || action === 'stock-alert'
    ? { next, action, ...productOf(next, query.get('product')) }
    : null;
}
