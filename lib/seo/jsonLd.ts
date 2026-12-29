/**
 * Structured data of the storefront (FC 091 F1, T2.2): the schema.org blocks search engines read
 * to show the store, a product with its price, stock and return policy, and the trail of a page.
 *
 * Every fact comes from the same snapshot the page renders, so the JSON-LD states what the visitor
 * sees; T1.1 J checks it on `out/` and T1.3 keeps it within an hour of the live API. A rating or
 * a review is stated only while the product has published reviews the page shows (FC 094 T1.3).
 *
 * @module
 */
import { getMessages, type Locale } from '@/app/i18n';
import { RETURN_WINDOW_DAYS } from '@/lib/account/returnRules';
import type { Product } from '@/lib/api/catalogClient';
import { API_URL } from '@/lib/api/http';
import { shownPriceOf } from '@/lib/catalog/livePrice';
import type { Crumb } from '@/lib/ui/breadcrumbsGate';
import { productPath, routeFor, SITE_ORIGIN } from '@/lib/routes';
import { SOCIAL_PROFILES } from '@/lib/social';

/** A schema.org node, serialized as is. */
export type JsonLdNode = Record<string, unknown>;

const SCHEMA = 'https://schema.org';
const ORGANIZATION_ID = `${SITE_ORIGIN}/#organization`;

/**
 * The legal address of the store, published with GrayMan's authorization (chat, 2026-12-05),
 * the same one the legal pages state.
 */
const STORE_ADDRESS = {
  '@type': 'PostalAddress',
  streetAddress: 'Av. Barones 209, Las Américas',
  addressLocality: 'Guadalupe',
  addressRegion: 'Zacatecas',
  postalCode: '98612',
  addressCountry: 'MX',
} as const;

/**
 * Serializes nodes for a `<script type="application/ld+json">`. `<`, `>` and `&` become
 * `<`, `>` and `&`, so no catalog text can close the script or open markup
 * (OWASP A03); the JSON a parser reads is unchanged.
 *
 * @param data - One node or a list of nodes.
 */
export function serializeJsonLd(data: JsonLdNode | JsonLdNode[]): string {
  return JSON.stringify(data)
    .replaceAll('<', String.raw`\u003c`)
    .replaceAll('>', String.raw`\u003e`)
    .replaceAll('&', String.raw`\u0026`);
}

/**
 * The trail of a page as the visitor sees it: «Inicio» first, then the steps of the page.
 *
 * @param locale - Language of the page.
 * @param steps - The steps after «Inicio».
 */
export function trailFrom(locale: Locale, steps: readonly Crumb[]): Crumb[] {
  const { breadcrumbs } = getMessages(locale);
  return [
    { label: breadcrumbs.home, href: routeFor('home', locale) },
    ...steps,
  ];
}

/**
 * The store: an online store with its logo, e-mail, legal address and, in `sameAs`, the same social
 * profiles the footer links (FC 112 T0.3).
 */
export function organizationLd(): JsonLdNode {
  return {
    '@context': SCHEMA,
    '@type': 'OnlineStore',
    '@id': ORGANIZATION_ID,
    name: 'YĒKORA',
    url: `${SITE_ORIGIN}/`,
    logo: `${SITE_ORIGIN}/icons/icon-512.png`,
    email: 'contacto@yekora.mx',
    address: STORE_ADDRESS,
    sameAs: SOCIAL_PROFILES.map((profile) => profile.url),
  };
}

/**
 * The site in one language, published by the store. No `SearchAction`: search engines no longer
 * show a sitelinks search box.
 *
 * @param locale - Language of the home page.
 */
export function websiteLd(locale: Locale): JsonLdNode {
  return {
    '@context': SCHEMA,
    '@type': 'WebSite',
    name: 'YĒKORA',
    url: `${SITE_ORIGIN}${routeFor('home', locale)}`,
    inLanguage: locale,
    publisher: { '@id': ORGANIZATION_ID },
  };
}

/**
 * The trail of a page as a `BreadcrumbList`; the last step, the page itself, has no link.
 *
 * @param locale - Language of the page.
 * @param steps - The steps after «Inicio», as the page shows them.
 */
export function breadcrumbLd(
  locale: Locale,
  steps: readonly Crumb[]
): JsonLdNode {
  return {
    '@context': SCHEMA,
    '@type': 'BreadcrumbList',
    itemListElement: trailFrom(locale, steps).map((step, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: step.label,
      ...(step.href ? { item: `${SITE_ORIGIN}${step.href}` } : {}),
    })),
  };
}

/**
 * A page that lists products (the catalog, a discipline): its name, address and the products in
 * the order shown.
 *
 * @param page - Name and path of the page.
 * @param products - The products it lists.
 * @param locale - Language of the page.
 */
export function collectionLd(
  page: { name: string; path: string },
  products: readonly Pick<Product, 'slug' | 'name'>[],
  locale: Locale
): JsonLdNode {
  return {
    '@context': SCHEMA,
    '@type': 'CollectionPage',
    name: page.name,
    url: `${SITE_ORIGIN}${page.path}`,
    inLanguage: locale,
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: products.length,
      itemListElement: products.map((product, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: product.name,
        url: `${SITE_ORIGIN}${productPath(product.slug, locale)}`,
      })),
    },
  };
}

/**
 * Pesos with two decimals from cents, as schema.org expects a price.
 *
 * @param cents - An amount in cents.
 */
function pesos(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * Last day an offer is in force, in Mexico City: the day of the instant before it ends.
 *
 * @param endsAt - UTC instant the offer ends (FC 085).
 */
function lastOfferDay(endsAt: string): string {
  return new Date(Date.parse(endsAt) - 1).toLocaleDateString('en-CA', {
    timeZone: 'America/Mexico_City',
  });
}

/**
 * The return policy of a product as FC 082 states it: 30 days in Mexico by mail, the buyer pays
 * the shipping of a voluntary return, a defect returns free. A final sale depends on where it is
 * bought and, online, on five business days, which no fixed number of days can state (FC 142): it
 * points to the page that explains it.
 *
 * @param allowsReturn - Whether the product may be returned after delivery.
 * @param locale - Language of the page, for the link.
 */
function returnPolicy(allowsReturn: boolean, locale: Locale): JsonLdNode {
  if (!allowsReturn) {
    return {
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'MX',
      returnPolicyCategory: `${SCHEMA}/MerchantReturnUnspecified`,
      merchantReturnLink: `${SITE_ORIGIN}${routeFor('shipping', locale)}`,
    };
  }
  return {
    '@type': 'MerchantReturnPolicy',
    applicableCountry: 'MX',
    returnPolicyCategory: `${SCHEMA}/MerchantReturnFiniteReturnWindow`,
    merchantReturnDays: RETURN_WINDOW_DAYS,
    returnMethod: `${SCHEMA}/ReturnByMail`,
    customerRemorseReturnFees: `${SCHEMA}/ReturnFeesCustomerResponsibility`,
    itemDefectReturnFees: `${SCHEMA}/FreeReturn`,
  };
}

/**
 * The rating and the reviews of a product (T1.3): only while it has published reviews, and exactly
 * the ones the page shows. Authors are the first name and initial the buyer agreed to show.
 *
 * @param product - The product of the page.
 * @param locale - Language of the page.
 */
function reviewNodes(product: Product, locale: Locale): JsonLdNode {
  const summary = product.reviewSummary;
  if (summary === undefined) return {};
  return {
    aggregateRating: {
      '@type': 'AggregateRating',
      ratingValue: Math.round(summary.averageRating * 10) / 10,
      reviewCount: summary.reviewCount,
      bestRating: 5,
      worstRating: 1,
    },
    review: summary.recentReviews.map((review) => ({
      '@type': 'Review',
      author: { '@type': 'Person', name: review.displayName },
      datePublished: review.createdAt.slice(0, 10),
      name: review.title,
      reviewBody: review.body,
      inLanguage: locale === 'en' ? 'en' : 'es-MX',
      reviewRating: {
        '@type': 'Rating',
        ratingValue: review.rating,
        bestRating: 5,
        worstRating: 1,
      },
    })),
  };
}

/**
 * A product with the offer the page shows: the price with VAT (the offer price while one is in
 * force, until its last day), stock, condition, return policy and Mexico as the only destination,
 * with no shipping rate until the carrier's rates exist (K-85).
 *
 * @param product - The product of the page.
 * @param locale - Language of the page.
 */
export function productLd(product: Product, locale: Locale): JsonLdNode {
  const shown = shownPriceOf(product);
  const url = `${SITE_ORIGIN}${productPath(product.slug, locale)}`;
  const onOffer = shown.regularPriceMxnCents !== null && product.promoEndsAt;
  return {
    '@context': SCHEMA,
    '@type': 'Product',
    name: product.name,
    description: product.description,
    sku: product.sku,
    category: product.disciplineName,
    url,
    ...(product.images.length > 0
      ? { image: product.images.map(({ path }) => `${API_URL}${path}`) }
      : {}),
    ...(product.brandName
      ? { brand: { '@type': 'Brand', name: product.brandName } }
      : {}),
    ...reviewNodes(product, locale),
    offers: {
      '@type': 'Offer',
      url,
      price: pesos(shown.priceMxnCents),
      priceCurrency: 'MXN',
      availability: `${SCHEMA}/${product.inStock ? 'InStock' : 'OutOfStock'}`,
      itemCondition: `${SCHEMA}/NewCondition`,
      ...(onOffer ? { priceValidUntil: lastOfferDay(onOffer) } : {}),
      hasMerchantReturnPolicy: returnPolicy(product.allowsReturn, locale),
      shippingDetails: {
        '@type': 'OfferShippingDetails',
        shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'MX' },
      },
      seller: { '@id': ORGANIZATION_ID },
    },
  };
}
