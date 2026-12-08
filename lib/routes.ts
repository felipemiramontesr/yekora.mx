/**
 * Route map and page metadata of the static site (FC 003, ADR 0002).
 *
 * Spanish lives at the root and English under /en/ with translated slugs. Every route ends in
 * `/`: the static export writes each page as a folder with index.html, which Apache serves as is.
 *
 * @module
 */
import type { Metadata } from 'next';
import {
  defaultLocale,
  getMessages,
  type Locale,
  type Messages,
} from '@/app/i18n';
import { API_URL } from '@/lib/api/http';
import {
  disciplineCopy,
  isIndexableDiscipline,
  type DisciplinePage,
} from '@/lib/catalog/disciplinePages';
import { productMetaDescription } from '@/lib/seo/metaDescription';

/** Origin of the published site: base of every canonical, hreflang and Open Graph URL. */
export const SITE_ORIGIN = 'https://yekora.mx';

/**
 * The brand image every shared link shows when the page has no photo of its own (FC 091, R5):
 * 1200×630, the size Open Graph and Twitter cards expect.
 */
const OG_BRAND_IMAGE = {
  url: '/og/yekora-og.png',
  width: 1200,
  height: 630,
} as const;

/** Open Graph spelling of each language (underscore, not hyphen). */
const OG_LOCALE: Record<Locale, string> = { 'es-MX': 'es_MX', en: 'en_US' };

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

function pageTitle(messages: Messages, page: Page): string {
  if (page === 'home') return messages.meta.title;
  if (page === 'about') return messages.about.metaTitle;
  if (page === 'offline') return messages.offline.metaTitle;
  if (page === 'catalog') return messages.catalog.metaTitle;
  if (page === 'cart') return messages.cart.metaTitle;
  if (page === 'checkout') return messages.checkout.metaTitle;
  if (page === 'checkoutSuccess')
    return messages.checkout.return.success.metaTitle;
  if (page === 'checkoutCancel')
    return messages.checkout.return.cancel.metaTitle;
  if (page === 'account') return messages.account.metaTitle;
  if (page === 'unsubscribe') return `${messages.unsubscribe.title} | YĒKORA`;
  return messages.legal[page].metaTitle;
}

/**
 * Site-wide metadata of a root layout: base URL for absolute links, default title and description.
 *
 * @param locale - Language of the layout.
 */
export function siteMetadata(locale: Locale): Metadata {
  const { meta } = getMessages(locale);
  return {
    metadataBase: new URL(SITE_ORIGIN),
    title: meta.title,
    description: meta.description,
  };
}

/**
 * A page's metadata: localized title, canonical in its own language and the hreflang set,
 * with Spanish as `x-default`. An indexable page also carries its own description and the
 * Open Graph and Twitter cards with the brand image (FC 091 F0).
 *
 * @param page - Which page.
 * @param locale - Language of this copy of the page.
 */
export function pageMetadata(page: Page, locale: Locale): Metadata {
  const messages = getMessages(locale);
  const title = pageTitle(messages, page);
  const pathIn = (target: Locale) => routeFor(page, target);
  const base = localizedMetadata(title, pathIn, locale);
  if (!isIndexablePage(page)) return base;
  const description = messages.seo.descriptions[page];
  return {
    ...base,
    description,
    ...shareCards({ title, description, path: pathIn(locale), locale }),
  };
}

/**
 * A product page's metadata: the product name as title, a description of 70 to 160 characters
 * (`productMetaDescription`), canonical and hreflang to the same product in the other language,
 * and share cards with its first photo, or the brand image when it has none.
 *
 * @param product - Slug, name, description, discipline name and photos of the product.
 * @param locale - Language of this copy of the page.
 */
export function productMetadata(
  product: {
    slug: string;
    name: string;
    description: string;
    disciplineName: string;
    images: readonly { path: string; alt: string }[];
  },
  locale: Locale
): Metadata {
  const title = `${product.name} | YĒKORA`;
  const description = productMetaDescription(product, locale);
  const pathIn = (target: Locale) => productPath(product.slug, target);
  const [photo] = product.images;
  return {
    ...localizedMetadata(title, pathIn, locale),
    description,
    ...shareCards({
      title,
      description,
      path: pathIn(locale),
      locale,
      image: photo
        ? { url: `${API_URL}${photo.path}`, alt: photo.alt }
        : undefined,
    }),
  };
}

/**
 * A discipline page's metadata (FC 091 F2): its own title and description, canonical and
 * hreflang to the same discipline in the other language, and the share cards with the brand
 * image. A discipline with no products yet is `noindex, follow` (T2.4): its links still lead
 * crawlers to the rest of the site.
 *
 * @param page - Slug, name and products of the discipline, in this language.
 * @param locale - Language of this copy of the page.
 */
export function disciplineMetadata(
  page: DisciplinePage,
  locale: Locale
): Metadata {
  const { metaTitle: title, metaDescription: description } = disciplineCopy(
    page,
    locale
  );
  const pathIn = (target: Locale) => disciplinePath(page.slug, target);
  return {
    ...localizedMetadata(title, pathIn, locale),
    description,
    ...shareCards({ title, description, path: pathIn(locale), locale }),
    ...(isIndexableDiscipline(page)
      ? {}
      : { robots: { index: false, follow: true } }),
  };
}

/** What a share card shows. */
interface ShareCard {
  /** Title of the page. */
  title: string;
  /** Its meta description. */
  description: string;
  /** Its path in this language. */
  path: string;
  /** Language of this copy. */
  locale: Locale;
  /** Its own photo; the brand image when absent. */
  image?: { url: string; alt: string };
}

function shareCards({
  title,
  description,
  path,
  locale,
  image,
}: ShareCard): Pick<Metadata, 'openGraph' | 'twitter'> {
  const picture = image ?? {
    ...OG_BRAND_IMAGE,
    alt: getMessages(locale).meta.title,
  };
  return {
    openGraph: {
      type: 'website',
      siteName: 'YĒKORA',
      title,
      description,
      url: path,
      locale: OG_LOCALE[locale],
      alternateLocale: (Object.keys(OG_LOCALE) as Locale[])
        .filter((other) => other !== locale)
        .map((other) => OG_LOCALE[other]),
      images: [picture],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [picture.url],
    },
  };
}

function localizedMetadata(
  title: string,
  pathIn: (locale: Locale) => string,
  locale: Locale
): Metadata {
  return {
    title,
    alternates: {
      canonical: pathIn(locale),
      languages: {
        'es-MX': pathIn('es-MX'),
        en: pathIn('en'),
        'x-default': pathIn(defaultLocale),
      },
    },
  };
}
