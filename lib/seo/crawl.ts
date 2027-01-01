/**
 * What crawlers may visit and what the site asks them to index (FC 091 F0, T1.1 S and R):
 * the rules of `robots.txt` and the entries of `sitemap.xml`, both derived from the route map
 * and the catalog snapshot so they can never drift from the pages the build writes.
 *
 * @module
 */
import type { MetadataRoute } from 'next';
import { defaultLocale, locales, type Locale } from '@/lib/i18n/localeSet';
import {
  disciplinePages,
  isIndexableDiscipline,
} from '@/lib/catalog/disciplinePages';
import { listedProducts } from '@/lib/catalog/gridItem';
import type { CatalogSnapshot } from '@/lib/catalog/snapshot';
import {
  disciplinePath,
  INDEXABLE_PAGES,
  isIndexablePage,
  PAGES,
  productPath,
  routeFor,
  SITE_ORIGIN,
} from '@/lib/routes';

/** Where the sitemap is published; robots.txt declares it. */
export const SITEMAP_URL = `${SITE_ORIGIN}/sitemap.xml`;

/**
 * Path prefixes robots.txt blocks: every private page in both languages, without the ones a
 * shorter prefix already covers (`/checkout/` covers `/checkout/exito/`).
 */
export function privatePathPrefixes(): string[] {
  const paths = PAGES.filter((page) => !isIndexablePage(page)).flatMap((page) =>
    locales.map((locale) => routeFor(page, locale))
  );
  const unique = [...new Set(paths)].sort((a, b) => a.localeCompare(b));
  return unique.filter(
    (path) => !unique.some((other) => other !== path && path.startsWith(other))
  );
}

/**
 * The rules of robots.txt: everything is open except the private pages, and the sitemap is
 * declared.
 */
export function robotsRules(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: privatePathPrefixes() },
    sitemap: SITEMAP_URL,
  };
}

/**
 * One sitemap entry per language of a page, each with the hreflang set of both. No `lastmod`:
 * the snapshot has no date per product, and search engines ignore a date that is not exact.
 */
function entriesOf(pathIn: (locale: Locale) => string): MetadataRoute.Sitemap {
  const languages = {
    'es-MX': `${SITE_ORIGIN}${pathIn('es-MX')}`,
    en: `${SITE_ORIGIN}${pathIn('en')}`,
    'x-default': `${SITE_ORIGIN}${pathIn(defaultLocale)}`,
  };
  return locales.map((locale) => ({
    url: `${SITE_ORIGIN}${pathIn(locale)}`,
    alternates: { languages },
  }));
}

/**
 * The sitemap: the indexable pages, the disciplines with products and every product of the
 * snapshot, a family once (FC 148), in both languages. Private and `noindex` pages never enter it, nor a discipline with
 * no products yet (FC 091 T2.4).
 *
 * @param snapshot - The catalog the build publishes.
 */
export function sitemapEntries(
  snapshot: CatalogSnapshot
): MetadataRoute.Sitemap {
  const pages = INDEXABLE_PAGES.flatMap((page) =>
    entriesOf((locale) => routeFor(page, locale))
  );
  const disciplineEntries = disciplinePages(snapshot, defaultLocale)
    .filter(isIndexableDiscipline)
    .flatMap(({ slug }) => entriesOf((locale) => disciplinePath(slug, locale)));
  const products = listedProducts(snapshot.products[defaultLocale]).flatMap(
    ({ slug }) => entriesOf((locale) => productPath(slug, locale))
  );
  return [...pages, ...disciplineEntries, ...products];
}
