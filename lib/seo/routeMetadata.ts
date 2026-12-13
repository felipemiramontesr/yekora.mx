/**
 * Page metadata of the static site (FC 003, FC 091): localized title, canonical and hreflang,
 * description and share cards. Server-only: it reads the dictionaries, so it lives apart from the
 * route map the browser imports (lib/routes.ts, FC 103 F2).
 *
 * @module
 */
import type { Metadata } from 'next';
import { getMessages, type Messages } from '@/app/i18n';
import { defaultLocale, type Locale } from '@/lib/i18n/localeSet';
import { API_URL } from '@/lib/api/http';
import {
  disciplineCopy,
  isIndexableDiscipline,
  type DisciplinePage,
} from '@/lib/catalog/disciplinePages';
import {
  disciplinePath,
  isIndexablePage,
  type Page,
  productPath,
  routeFor,
  SITE_ORIGIN,
} from '@/lib/routes';
import { productMetaDescription } from '@/lib/seo/metaDescription';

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
