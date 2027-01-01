/**
 * Route map of the static site (FC 003, ADR 0002).
 *
 * Spanish lives at the root and English under /en/ with translated slugs. Every route ends in
 * `/`: the static export writes each page as a folder with index.html, which Apache serves as is.
 *
 * The browser imports this module (links, the language switch), so it never reaches the
 * dictionaries: the metadata of each page, which reads them, lives in lib/seo/routeMetadata.ts
 * (FC 103 F2, T1.3).
 *
 * @module
 */
import { defaultLocale, type Locale } from '@/lib/i18n/localeSet';

/** Origin of the published site: base of every canonical, hreflang and Open Graph URL. */
export const SITE_ORIGIN = 'https://yekora.mx';

const ROUTE_MAP = {
  home: { 'es-MX': '/', en: '/en/' },
  about: { 'es-MX': '/nosotros/', en: '/en/about/' },
  privacy: { 'es-MX': '/privacidad/', en: '/en/privacy/' },
  cookies: { 'es-MX': '/cookies/', en: '/en/cookies/' },
  terms: { 'es-MX': '/terminos/', en: '/en/terms/' },
  shipping: {
    'es-MX': '/envios-y-devoluciones/',
    en: '/en/shipping-and-returns/',
  },
  // Offline fallback served by the service worker (FC 007); noindex, never linked.
  offline: { 'es-MX': '/offline/', en: '/en/offline/' },
  // Catalog (FC 008); each product lives one level below, under the same slug in both languages.
  catalog: { 'es-MX': '/catalogo/', en: '/en/catalog/' },
  // Guest cart (FC 009); noindex: its content lives in the visitor's browser.
  cart: { 'es-MX': '/carrito/', en: '/en/cart/' },
  // Checkout and its return pages (FC 012); noindex. The return paths are the ones the API
  // gives the processors (CHECKOUT_RETURN_PATHS, checked equal in lib/routes.test.ts).
  checkout: { 'es-MX': '/checkout/', en: '/en/checkout/' },
  checkoutSuccess: { 'es-MX': '/checkout/exito/', en: '/en/checkout/success/' },
  checkoutCancel: {
    'es-MX': '/checkout/cancelado/',
    en: '/en/checkout/cancel/',
  },
  // Account area and panel (FC 028 F2): one client-rendered page per language; its sub-paths
  // (an order) fall back to it in public/.htaccess. noindex: private.
  account: { 'es-MX': '/cuenta/', en: '/en/account/' },
  // The unsubscribe link of a campaign mail (FC 088); noindex: it only acts on a token.
  unsubscribe: { 'es-MX': '/desuscribir/', en: '/en/unsubscribe/' },
} as const satisfies Record<string, Record<Locale, string>>;

/** A page that exists in every language (key of the route map). */
export type Page = keyof typeof ROUTE_MAP;

/** Every page of the route map, private ones included. */
export const PAGES = Object.keys(ROUTE_MAP) as Page[];

/**
 * The pages search engines may index (FC 091): each has its own description and Open Graph card
 * and is listed in the sitemap. Every other page is `noindex` and blocked in robots.txt.
 */
export const INDEXABLE_PAGES = [
  'home',
  'about',
  'catalog',
  'privacy',
  'cookies',
  'terms',
  'shipping',
] as const satisfies readonly Page[];

/** One of the indexable pages. */
type IndexablePage = (typeof INDEXABLE_PAGES)[number];

/**
 * Whether a page may be indexed.
 *
 * @param page - Any page of the route map.
 */
export function isIndexablePage(page: Page): page is IndexablePage {
  return (INDEXABLE_PAGES as readonly Page[]).includes(page);
}

/**
 * URL path of a page in a language.
 *
 * @param page - Which page.
 * @param locale - Which language.
 * @returns Absolute path with trailing slash, e.g. `/en/about/`.
 */
export function routeFor(page: Page, locale: Locale): string {
  return ROUTE_MAP[page][locale];
}

/**
 * The review policy inside the terms and conditions (FC 094), the page a review links to.
 *
 * @param locale - Language of the page.
 * @returns `/terminos/#politica-de-resenas` or `/en/terms/#review-policy`.
 */
export function reviewPolicyPath(locale: Locale): string {
  const anchor = locale === 'en' ? 'review-policy' : 'politica-de-resenas';
  return `${routeFor('terms', locale)}#${anchor}`;
}

/**
 * Which page a path belongs to, in either language, so the language switcher can open the
 * same page translated.
 *
 * @param path - URL path with its final slash ({@link translatePath} normalizes it).
 * @returns The matching page, or `home` for an unknown path.
 */
function pageFromPath(path: string): Page {
  const match = (Object.keys(ROUTE_MAP) as Page[]).find((page) =>
    Object.values(ROUTE_MAP[page]).includes(path as never)
  );
  return match ?? 'home';
}

/**
 * URL path of a product page. The slug is the same in both languages; only the catalog prefix
 * is translated.
 *
 * @param slug - Product slug.
 * @param locale - Which language.
 * @returns e.g. `/catalogo/arnes-alpino/` or `/en/catalog/arnes-alpino/`.
 */
export function productPath(slug: string, locale: Locale): string {
  return `${ROUTE_MAP.catalog[locale]}${slug}/`;
}

/**
 * URL path of the page of a family with one of its variants chosen (FC 148 B1): the only place that
 * builds it, for every link of the site and of the mails.
 *
 * @param familySlug - Family slug.
 * @param sku - SKU of the variant.
 * @param locale - Which language.
 * @returns e.g. `/catalogo/bota-alpina/?sku=BOTA-N-26`.
 */
export function variantPath(
  familySlug: string,
  sku: string,
  locale: Locale
): string {
  return `${productPath(familySlug, locale)}?sku=${sku}`;
}

/**
 * Where a product is seen: its own page, or that of its family with it chosen.
 *
 * @param product - Its slug, its SKU and the slug of its family, if it has one.
 * @param locale - Which language.
 * @returns The path of {@link productPath} or of {@link variantPath}.
 */
export function pathOfProduct(
  product: { slug: string; sku: string; familySlug?: string | null },
  locale: Locale
): string {
  return product.familySlug
    ? variantPath(product.familySlug, product.sku, locale)
    : productPath(product.slug, locale);
}

/**
 * Prefix of the discipline pages (FC 091 F2), apart from the catalog's so a discipline slug and
 * a product slug can never meet on one path. It is not a page of the route map: the folder alone
 * has no page, and robots.txt must not block the pages under it.
 */
const DISCIPLINE_PREFIX: Record<Locale, string> = {
  'es-MX': '/disciplina/',
  en: '/en/discipline/',
};

/**
 * URL path of a discipline page. The slug is the same in both languages; only the prefix is
 * translated.
 *
 * @param slug - Discipline slug.
 * @param locale - Which language.
 * @returns e.g. `/disciplina/escalada/` or `/en/discipline/escalada/`.
 */
export function disciplinePath(slug: string, locale: Locale): string {
  return `${DISCIPLINE_PREFIX[locale]}${slug}/`;
}

/**
 * Where the product search index of a language is served from (FC 047 T0.2): a static file written
 * with the site, one per language, next to the catalog it describes.
 *
 * @param locale - Which language.
 * @returns e.g. `/search-index.json` or `/en/search-index.json`.
 */
export function searchIndexPath(locale: Locale): string {
  return locale === defaultLocale
    ? '/search-index.json'
    : `/${locale}/search-index.json`;
}

/**
 * The current page in another language, for the language switcher: a product page maps to the
 * same product, a discipline page to the same discipline, a path inside the account area to the
 * same view (lib/account/accountPaths.ts), any other path to its page in the route map.
 *
 * @param pathname - Current URL path, with or without the final slash.
 * @param target - Language to switch to.
 * @returns Absolute path with trailing slash.
 */
export function translatePath(pathname: string, target: Locale): string {
  const path = pathname.endsWith('/') ? pathname : `${pathname}/`;
  for (const prefix of Object.values(ROUTE_MAP.catalog)) {
    if (path.startsWith(prefix) && path.length > prefix.length) {
      return productPath(path.slice(prefix.length, -1), target);
    }
  }
  for (const prefix of Object.values(DISCIPLINE_PREFIX)) {
    if (path.startsWith(prefix) && path.length > prefix.length) {
      return disciplinePath(path.slice(prefix.length, -1), target);
    }
  }
  for (const prefix of Object.values(ROUTE_MAP.account)) {
    if (path.startsWith(prefix)) {
      return `${ROUTE_MAP.account[target]}${path.slice(prefix.length)}`;
    }
  }
  return routeFor(pageFromPath(path), target);
}
